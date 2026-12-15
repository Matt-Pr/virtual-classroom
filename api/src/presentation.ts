import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
import { pool } from "./db.js";
import { appendRecordingFrame } from "./recordings.js";
import { inkHistory, rememberInk, stepInk, type InkStroke } from "./presentation-history.js";
import { parseBoardObject } from "./presentation-object.js";
import { sendPdfPage, validatePdf } from "./pdf-renderer.js";
import type { SessionClaims } from "./session-token.js";

const execute = promisify(execFile);
const maxUpload = 8 * 1024 * 1024;
const maxStored = 32 * 1024 * 1024;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const colors = new Set(["#152238", "#b42342", "#137451", "#205aaa", "#d07c1c", "#6d3896", "#202124", "#9b4064"]);
let converting = false;

interface State {
  mode: "hidden" | "board" | "document";
  assetId: string | null;
  page: number;
  revision: number;
}
const initialState: State = { mode: "hidden", assetId: null, page: 1, revision: 0 };

const keyFor = (state: State) => state.mode === "board" ? "board" : state.mode === "document" ? `${state.assetId}/${state.page}` : null;
const isBoardTile = (key: string) => key === "board" || (key !== "board:0:0" && /^board:(?:0|-?[1-9]\d{0,4}):(?:0|-?[1-9]\d{0,4})$/.test(key));
const inkColumns = "surface, id, points, color, width, seq, element";

function detectFile(file: Buffer) {
  if (file.subarray(0, 5).toString("ascii") === "%PDF-") return "application/pdf";
  if (file.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (file[0] === 255 && file[1] === 216 && file[2] === 255) return "image/jpeg";
  if (file.subarray(0, 4).toString("ascii") === "RIFF" && file.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

async function convertSlides(file: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(join(tmpdir(), "classroom-slides-"));
  try {
    const profile = join(dir, "profile");
    const input = join(dir, "slides.pptx");
    await mkdir(join(profile, "user"), { recursive: true });
    await writeFile(join(profile, "user", "registrymodifications.xcu"),
      '<?xml version="1.0" encoding="UTF-8"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item></oor:items>',
    );
    await writeFile(input, file, { flag: "wx" });
    await execute("soffice", [
      `-env:UserInstallation=${pathToFileURL(profile).href}`, "--headless", "--norestore", "--nodefault",
      "--convert-to", "pdf:impress_pdf_Export", "--outdir", dir, input,
    ], {
      timeout: 40000, maxBuffer: 128 * 1024,
      env: { PATH: process.env.PATH, HOME: dir, XDG_CACHE_HOME: join(dir, "cache"), SAL_USE_VCLPLUGIN: "svp" },
    });
    const output = join(dir, "slides.pdf");
    if ((await stat(output)).size > maxUpload) throw new Error("converted_pdf_too_large");
    const bytes = await readFile(output);
    if (detectFile(bytes) !== "application/pdf") throw new Error("invalid_converted_pdf");
    return bytes;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function scopedRun(claims: SessionClaims) {
  const result = await pool.query<{ id: string }>(
    "select id from class_sessions where external_session_id = $1 and external_class_id = $2 and status = 'live'",
    [claims.sid, claims.cid],
  );
  return result.rows[0]?.id;
}

async function mutate(run: string, action: (client: PoolClient, state: State) => Promise<string | null>, recordingEvent?: () => object | false | undefined) {
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query("begin");
    const active = await client.query("select 1 from class_sessions where id = $1 and status = 'live' for share", [run]);
    if (!active.rowCount) return "class_ended";
    await client.query("insert into presentation_state (session_id) values ($1) on conflict do nothing", [run]);
    const state = await client.query<State>(
      'select mode, asset_id as "assetId", page, revision from presentation_state where session_id = $1 for update', [run],
    );
    const error = await action(client, state.rows[0]);
    if (error) return error;
    const event = recordingEvent?.();
    if (event !== false) await appendRecordingFrame(client, run, event);
    const { rows } = await client.query<{ revision: number }>(
      "update presentation_state set revision = revision + 1 where session_id = $1 returning revision", [run],
    );
    await client.query("commit");
    committed = true;
    return rows[0].revision;
  } finally {
    if (!committed) await client.query("rollback").catch(() => undefined);
    client.release();
  }
}

type Authenticate = (request: FastifyRequest) => Promise<SessionClaims | null>;
type Announce = (claims: SessionClaims, change?: object) => Promise<unknown>;
type AllowsEditing = (claims: SessionClaims) => boolean;

export function registerPresentation(app: FastifyInstance, authenticate: Authenticate, announce: Announce, canEdit: AllowsEditing) {
  const base = "/api/v1/sessions/:sid/presentation";
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_req, buffer, done) => done(null, buffer));

  app.get(base, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims) return reply.code(401).send({ error: "unauthorized" });
    const run = await scopedRun(claims);
    if (!run) return reply.code(404).send({ error: "unknown_session" });
    const { since, tiled } = req.query as { since?: string; tiled?: string };
    const { rows } = await pool.query<State>(
      'select mode, asset_id as "assetId", page, revision from presentation_state where session_id = $1', [run],
    );
    const state = rows[0] ?? initialState;
    if (since !== undefined && Number(since) === state.revision) return reply.code(204).send();
    const surface = keyFor(state);
    const [assets, strokes, history] = await Promise.all([
      canEdit(claims) || state.assetId
        ? pool.query("select id, name, mime from presentation_assets where session_id = $1 and ($2 or id = $3) order by created_at", [run, canEdit(claims), state.mode === "document" ? state.assetId : null])
        : Promise.resolve({ rows: [] }),
      surface && (state.mode !== "board" || tiled !== "1")
        ? pool.query("select id, color, width, points from presentation_strokes where session_id = $1 and surface = $2 order by seq", [run, surface])
        : Promise.resolve({ rows: [] }),
      surface && canEdit(claims) ? inkHistory(run, surface) : undefined,
    ]);
    return reply.header("Cache-Control", "private, no-store").send({ ...state, surface, assets: assets.rows, strokes: strokes.rows, history });
  });

  app.get(`${base}/board/tiles`, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims) return reply.code(401).send({ error: "unauthorized" });
    const run = await scopedRun(claims);
    if (!run) return reply.code(404).send({ error: "unknown_session" });
    const { keys } = req.query as { keys?: string };
    const tiles = typeof keys === "string" && keys.length <= 1800 ? [...new Set(keys.split(","))] : [];
    if (!tiles.length || tiles.length > 100 || !tiles.every(isBoardTile)) return reply.code(400).send({ error: "invalid_board_tiles" });
    const regions = tiles.map((tile) => {
      const [, column = "0", row = "0"] = tile.split(":");
      const x = Number(column) * 768, y = Number(row) * 576;
      return `((${x},${y}),(${x + 768},${y + 576}))`;
    });
    const { rows } = await pool.query(
      `with nearby as (
         select ${inkColumns} from presentation_strokes where session_id = $1 and surface = any($2::text[]) and element is null
         union all
         select distinct on (ink.id) ${inkColumns}
           from unnest($3::text[]) as view(region) join presentation_strokes ink
             on box(point((element->>'x')::float8,(element->>'y')::float8),
                    point((element->>'x')::float8 + (element->>'w')::float8,(element->>'y')::float8 + (element->>'h')::float8)) && view.region::box
          where ink.session_id = $1 and element is not null
       )
       select surface as tile, id, color, width, points, element from nearby
        where exists (select 1 from presentation_state where session_id = $1 and mode = 'board') order by seq`,
      [run, tiles, regions],
    );
    return reply.header("Cache-Control", "private, no-store").send(rows);
  });

  app.get(`${base}/files/:id`, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims) return reply.code(401).send({ error: "unauthorized" });
    const { id } = req.params as { id: string };
    if (!uuid.test(id)) return reply.code(404).send({ error: "file_not_found" });
    const run = await scopedRun(claims);
    const { rows } = await pool.query<{ mime: string; content: Buffer }>(
      `select a.mime, a.content from presentation_assets a join presentation_state s on s.session_id = a.session_id
        where a.session_id = $1 and a.id = $2 and ($3 or s.mode = 'document' and s.asset_id = a.id)`,
      [run, id, canEdit(claims)],
    );
    if (!rows[0]) return reply.code(404).send({ error: "file_not_found" });
    return reply.header("Cache-Control", "private, no-store").header("X-Content-Type-Options", "nosniff")
      .type(rows[0].mime).send(rows[0].content);
  });

  app.get(`${base}/export/:target`, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims) return reply.code(401).send({ error: "unauthorized" });
    const run = await scopedRun(claims);
    if (!run) return reply.code(404).send({ error: "unknown_session" });
    const { target } = req.params as { target: string };
    const board = target === "board";
    if (!board && !uuid.test(target)) return reply.code(404).send({ error: "file_not_found" });
    const { rows: [snapshot] } = await pool.query(
      `select coalesce(jsonb_agg(
               jsonb_build_object('id', ink.id, 'tile', ink.surface, 'points', ink.points,
                                  'color', ink.color, 'width', ink.width, 'element', ink.element)
               order by ink.seq) filter (where ink.id is not null), '[]'::jsonb) as strokes
         from presentation_state s
         left join presentation_strokes ink on ink.session_id = s.session_id
           and (case when $2 then ink.surface = 'board' or ink.surface like 'board:%'
                     else ink.surface like $3 || '/%' end)
        where s.session_id = $1 and (
          ($2 and ($4 or s.mode = 'board'))
          or (not $2 and ($4 or (s.mode = 'document' and s.asset_id::text = $3))
              and exists (select 1 from presentation_assets a where a.session_id = s.session_id and a.id::text = $3))
        ) group by s.session_id`, [run, board, target, canEdit(claims)],
    );
    if (!snapshot) return reply.code(404).send({ error: "file_not_found" });
    return reply.header("Cache-Control", "private, no-store").send(snapshot);
  });

  app.get(`${base}/files/:id/pages/:page`, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims) return reply.code(401).send({ error: "unauthorized" });
    const { id, page } = req.params as { id: string; page: string };
    if (!uuid.test(id)) return reply.code(404).send({ error: "file_not_found" });
    const run = await scopedRun(claims);
    if (!run) return reply.code(404).send({ error: "file_not_found" });
    const params = [run, id, canEdit(claims)];
    const source = `from presentation_assets a join presentation_state s on s.session_id = a.session_id
      where a.session_id = $1 and a.id = $2 and a.mime = 'application/pdf'
        and ($3 or s.mode = 'document' and s.asset_id = a.id)`;
    const allowed = await pool.query(`select 1 ${source}`, params);
    if (!allowed.rowCount) return reply.code(404).send({ error: "file_not_found" });
    return sendPdfPage(reply, `live:${run}:${id}`, page, async () =>
      (await pool.query<{ content: Buffer }>(`select a.content ${source}`, params)).rows[0]?.content,
    );
  });

  app.post(`${base}/files`, { bodyLimit: maxUpload }, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims || !canEdit(claims)) return reply.code(403).send({ error: "not_allowed" });
    const run = await scopedRun(claims);
    if (!run) return reply.code(404).send({ error: "unknown_session" });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return reply.code(400).send({ error: "unsupported_file" });
    let name: string;
    try {
      name = decodeURIComponent(String(req.headers["x-presentation-name"] ?? "")).trim().slice(0, 150);
    } catch {
      return reply.code(400).send({ error: "unsupported_file" });
    }
    let bytes = req.body;
    let mime = detectFile(bytes);
    if (!mime && /\.pptx$/i.test(name) && bytes.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4]))) {
      if (converting) return reply.code(429).send({ error: "conversion_busy" });
      converting = true;
      try {
        bytes = await convertSlides(bytes);
        mime = "application/pdf";
      } catch (error) {
        req.log.warn({ error }, "presentation conversion failed");
        return reply.code(422).send({ error: "conversion_failed" });
      } finally {
        converting = false;
      }
    }
    if (!mime || !name) return reply.code(400).send({ error: "unsupported_file" });
    if (mime === "application/pdf") {
      try {
        await validatePdf(bytes);
      } catch (error) {
        req.log.warn({ error }, "PDF upload validation failed");
        const busy = error instanceof Error && error.message === "pdf_busy";
        return reply.code(busy ? 503 : 422).send({ error: busy ? "pdf_busy" : "pdf_invalid" });
      }
    }
    const revision = await mutate(run, async (client) => {
      const { rows: [size] } = await client.query<{ count: number; bytes: number }>(
        "select count(*)::int as count, coalesce(sum(octet_length(content)), 0)::int as bytes from presentation_assets where session_id = $1", [run],
      );
      if (size.count >= 8 || size.bytes + bytes.length > maxStored) return "storage_limit";
      const { rows: [asset] } = await client.query<{ id: string }>(
        "insert into presentation_assets (session_id, name, mime, content) values ($1, $2, $3, $4) returning id", [run, name, mime, bytes],
      );
      await client.query("update presentation_state set mode = 'document', asset_id = $2, page = 1 where session_id = $1", [run, asset.id]);
      return null;
    });
    if (typeof revision === "string") return reply.code(409).send({ error: revision });
    await announce(claims).catch(() => undefined);
    return reply.code(201).send({ uploaded: true });
  });

  app.post(base, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims || !canEdit(claims)) return reply.code(403).send({ error: "not_allowed" });
    const run = await scopedRun(claims);
    if (!run) return reply.code(404).send({ error: "unknown_session" });
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { action } = body;
    const gesture = typeof body.gesture === "string" && uuid.test(body.gesture) ? body.gesture : null;
    let inkChanged = true;
    let history: Awaited<ReturnType<typeof inkHistory>> | undefined;
    let recordingEvent: object | undefined;
    const revision = await mutate(run, async (client, state) => {
      if (action === "board" || action === "hidden") {
        await client.query("update presentation_state set mode = $2 where session_id = $1", [run, action]);
        return null;
      }
      if (action === "document" || action === "delete") {
        if (typeof body.assetId !== "string" || !uuid.test(body.assetId)) return "invalid_asset";
        const asset = await client.query("select 1 from presentation_assets where session_id = $1 and id = $2", [run, body.assetId]);
        if (!asset.rowCount) return "invalid_asset";
        if (action === "document") {
          await client.query("update presentation_state set mode = 'document', asset_id = $2, page = 1 where session_id = $1", [run, body.assetId]);
        } else {
          await client.query("update presentation_state set mode = 'hidden', asset_id = null, page = 1 where session_id = $1 and asset_id = $2", [run, body.assetId]);
          await client.query("delete from presentation_strokes where session_id = $1 and surface like $2", [run, `${body.assetId}/%`]);
          await client.query("delete from presentation_ink_history where session_id = $1 and scope like $2", [run, `${body.assetId}/%`]);
          await client.query("delete from presentation_assets where session_id = $1 and id = $2", [run, body.assetId]);
        }
        return null;
      }
      const current = keyFor(state);
      const board = state.mode === "board";
      const boardInk = board && (action === "stroke" || action === "erase");
      const surface = body.surface;
      if (!current || typeof surface !== "string" || (boardInk ? !isBoardTile(surface) : surface !== current)) return "page_changed";
      const nextRevision = state.revision + 1;
      if (action === "undo" || action === "redo") {
        if (!await stepInk(client, run, current, nextRevision, action === "undo")) return "history_empty";
        return null;
      }
      if (action === "object") {
        if (!board || typeof body.id !== "string" || !uuid.test(body.id)) return "invalid_object";
        const element = parseBoardObject(body.element, nextRevision);
        if (!element) return "invalid_object";
        const { rows: [existing] } = await client.query<InkStroke & { element: { revision: number; type: string } }>(
          `select ${inkColumns} from presentation_strokes where session_id = $1 and id = $2 and element is not null`, [run, body.id],
        );
        if ((existing && (existing.element.revision !== body.expected || existing.element.type !== element.type)) ||
            (!existing && body.expected !== undefined)) return "object_changed";
        const styleWidth = "width" in element ? element.width : 3;
        let rows: InkStroke[];
        if (existing) {
          ({ rows } = await client.query<InkStroke>(
            `update presentation_strokes set element = $4, color = $5, width = $6
               where session_id = $1 and surface = $2 and id = $3 returning ${inkColumns}`,
            [run, existing.surface, body.id, element, element.color, styleWidth],
          ));
        } else {
          const { rows: [quota] } = await client.query<{ count: number }>(
            "select count(*)::int as count from presentation_strokes where session_id = $1 and element is not null", [run],
          );
          if (quota.count >= 600) return "object_limit";
          const col = Math.floor(element.x / 768), row = Math.floor(element.y / 576);
          const tile = col || row ? `board:${col}:${row}` : "board";
          ({ rows } = await client.query<InkStroke>(
            `insert into presentation_strokes(session_id,surface,id,points,color,width,element)
             values ($1,$2,$3,'[]',$4,$5,$6) on conflict do nothing returning ${inkColumns}`,
            [run, tile, body.id, element.color, styleWidth, element],
          ));
        }
        if (!rows.length) return "object_changed";
        await rememberInk(client, run, current, nextRevision, true, rows, null, existing);
        const { id, points, color, width, surface: tile } = rows[0];
        recordingEvent = { type: "stroke", surface: current, stroke: { id, points, color, width, tile, element } };
        return null;
      }
      const remember = async (adds: boolean, rows: InkStroke[]) => {
        inkChanged = rows.length > 0;
        await rememberInk(client, run, current, nextRevision, adds, rows, action === "clear" ? null : gesture);
        history = await inkHistory(run, current, client);
      };
      if (action === "page") {
        if (state.mode !== "document" || typeof body.page !== "number" || !Number.isInteger(body.page) || body.page < 1 || body.page > 250) return "invalid_page";
        await client.query("update presentation_state set page = $2 where session_id = $1", [run, body.page]);
        return null;
      }
      if (action === "clear") {
        const { rows } = await client.query<InkStroke>(
          `delete from presentation_strokes where session_id = $1 and (surface = $2 or ($2 = 'board' and surface like 'board:%')) returning ${inkColumns}`, [run, surface],
        );
        await remember(false, rows);
        recordingEvent = { type: "clear", surface: current };
        return null;
      }
      if ((action !== "erase" && action !== "stroke") || typeof body.id !== "string" || !uuid.test(body.id)) return "invalid_stroke";
      if (action === "erase") {
        const { rows } = await client.query<InkStroke>(
          `delete from presentation_strokes where session_id = $1 and surface = $2 and id = $3
             and (element is null or element->>'revision' = $4) returning ${inkColumns}`,
          [run, surface, body.id, Number.isInteger(body.expected) ? String(body.expected) : null],
        );
        if (Number.isInteger(body.expected) && !rows.length) return "object_changed";
        await remember(false, rows);
        recordingEvent = { type: "erase", surface: current, id: body.id };
        return null;
      }
      const { points, color, width, id } = body;
      if (
        typeof color !== "string" || !colors.has(color) || typeof width !== "number" || !Number.isInteger(width) || width < 1 || width > 24 ||
        !Array.isArray(points) || !points.length || points.length > 320 ||
        !points.every((point: unknown) => Array.isArray(point) && point.length === 2 &&
          point.every((value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= (board ? -1 : 0) && value <= (board ? 2 : 1)))
      ) return "invalid_stroke";
      const count = await client.query<{ count: number }>("select count(*)::int from presentation_strokes where session_id = $1 and surface = $2 and element is null", [run, surface]);
      if (count.rows[0].count >= 400) return "stroke_limit";
      const { rows } = await client.query<InkStroke>(
        "insert into presentation_strokes (session_id, surface, id, points, color, width) values ($1, $2, $3, $4, $5, $6) on conflict do nothing returning surface, id, points, color, width, seq",
        [run, surface, id, JSON.stringify(points), color, width],
      );
      await remember(true, rows);
      if (rows[0]) {
        const saved = rows[0];
        recordingEvent = { type: "stroke", surface: current, stroke: {
          id: saved.id, points: saved.points, color: saved.color, width: saved.width, ...(board ? { tile: saved.surface } : {}),
        } };
      }
      return null;
    }, () => inkChanged ? recordingEvent : false);
    if (typeof revision === "string") return reply.code(409).send({ error: revision });
    const change = !inkChanged ? undefined : action === "stroke" ? {
      revision, surface: body.surface, history,
      stroke: { id: body.id, color: body.color, points: body.points, width: body.width },
    } : action === "erase" ? { revision, surface: body.surface, erased: body.id, history } : undefined;
    await announce(claims, change).catch(() => undefined);
    return reply.send({ saved: true, change });
  });
}
