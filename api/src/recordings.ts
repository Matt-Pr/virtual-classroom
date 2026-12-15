import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
import { pool } from "./db.js";
import { sendPdfPage } from "./pdf-renderer.js";
import { processRecordingVideo, registerVideoUpload } from "./recording-video.js";
import { verifyServiceToken, type SessionClaims } from "./session-token.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const runProcess = promisify(execFile);
const second = 1000;
const maxBytes = 72 * 1024 * 1024;

interface SnapshotState { mode: string; asset_id: string | null; page: number }

export async function appendRecordingFrame(client: PoolClient, session: string, delta?: object, initial = false) {
  const { rows: [active] } = await client.query<{ id: string }>(
    "select id from classroom_recordings where session_id = $1 and status = 'recording' and stopped_at is null for update", [session],
  );
  if (!active) return;
  let payload = delta;
  if (!payload) {
    const { rows: [state] } = await client.query<SnapshotState>(
      "select mode, asset_id, page from presentation_state where session_id = $1", [session],
    );
    const assetId = state?.mode === "document" ? state.asset_id : null;
    const page = state?.page ?? 1;
    const surface = assetId ? `${assetId}/${page}` : state?.mode === "board" ? "board" : null;
    if (assetId) {
      await client.query(
        `insert into classroom_recording_assets (recording_id, asset_id, mime, content)
         select $1, id, mime, content from presentation_assets where id = $2 and session_id = $3
         on conflict do nothing`, [active.id, assetId, session],
      );
    }
    const strokes = surface
      ? (await client.query(
        `select id, points, color, width, element, case when $2 = 'board' then surface end as tile
           from presentation_strokes where session_id = $1 and (surface = $2 or ($2 = 'board' and surface like 'board:%')) order by seq`,
        [session, surface],
      )).rows
      : [];
    payload = { type: "page", mode: state?.mode ?? "hidden", assetId, page, strokes };
  }
  await client.query(
    `insert into classroom_recording_events (recording_id, at_ms, payload)
     select id, case when $3 then 0 else greatest(0, floor(extract(epoch from clock_timestamp() - started_at) * 1000)::int) end, $2
       from classroom_recordings where id = $1`, [active.id, JSON.stringify(payload), initial],
  );
}

export async function queueRunRecording(client: PoolClient, session: string) {
  await client.query(
    `update classroom_recordings set status = 'queued', stopped_at = coalesce(stopped_at, clock_timestamp()),
       process_after = clock_timestamp() + interval '2 minutes' where session_id = $1 and status = 'recording'`,
    [session],
  );
}

let workerBusy = false;
export async function processRecordings(app: FastifyInstance) {
  if (workerBusy) return;
  workerBusy = true;
  let id: string | undefined;
  let dir: string | undefined;
  try {
    await pool.query(
      `update classroom_recordings set status = 'queued', stopped_at = coalesce(stopped_at, received_at), process_after = now()
        where status = 'recording' and received_at < now() - interval '2 minutes'`,
    );
    const { rows } = await pool.query<{ id: string; source_mime: string }>(
      `with candidate as (
          select id from classroom_recordings
           where status in ('queued','processing') and process_after <= now()
           order by process_after limit 1 for update skip locked
       )
       update classroom_recordings r set status = 'processing', process_after = now() + interval '5 minutes'
       from candidate where r.id = candidate.id returning r.id, r.source_mime`,
    );
    id = rows[0]?.id;
    if (!id) return;
    const audio = await pool.query<{ bytes: Buffer | null }>(
      "select string_agg(data, ''::bytea order by seq) as bytes from classroom_recording_chunks where recording_id = $1",
      [id],
    );
    const bytes = audio.rows[0]?.bytes;
    if (!bytes?.length) throw new Error("no uploaded audio");
    dir = await mkdtemp(join(tmpdir(), "classroom-audio-"));
    const source = join(dir, "source");
    const target = join(dir, "audio.m4a");
    const format = rows[0].source_mime === "audio/mp4" ? "mov" : rows[0].source_mime === "audio/ogg" ? "ogg" : "matroska";
    await writeFile(source, bytes, { flag: "wx" });
    await runProcess("ffmpeg", [
      "-nostdin", "-v", "error", "-protocol_whitelist", "file", "-f", format, "-i", source, "-vn",
      "-map", "0:a:0", "-ac", "1", "-ar", "24000", "-c:a", "aac", "-b:a", "40k",
      "-t", "14400", "-movflags", "+faststart", target,
    ], { timeout: 120 * second, maxBuffer: 128 * 1024, env: { PATH: process.env.PATH } });
    const result = await readFile(target);
    if (!result.length) throw new Error("empty encoded audio");
    await processRecordingVideo(app, id, dir);
    const client = await pool.connect();
    try {
      await client.query("begin");
      const saved = await client.query(
        "update classroom_recordings set status = 'ready', audio = $2, process_after = null where id = $1 and status = 'processing'",
        [id, result],
      );
      if (saved.rowCount) await client.query("delete from classroom_recording_chunks where recording_id = $1", [id]);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally { client.release(); }
  } catch (error) {
    app.log.warn({ error, id }, "lightweight recording not ready");
    if (id) await pool.query("update classroom_recordings set status = 'failed' where id = $1 and status = 'processing'", [id]).catch(() => undefined);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    workerBusy = false;
  }
}

type Authenticate = (request: FastifyRequest, allowEnded?: boolean) => Promise<SessionClaims | null>;
type Announce = (claims: SessionClaims) => Promise<unknown>;
type ReadToken = (request: FastifyRequest) => string | null;

export function registerRecordings(app: FastifyInstance, authenticate: Authenticate, tokenFor: ReadToken, announce: Announce) {
  const base = "/api/v1/sessions/:sid/recording";
  registerVideoUpload(app, base, authenticate);
  app.get(base, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims) return reply.code(401).send({ error: "unauthorized" });
    const { rows: [row] } = await pool.query<{ owner_identity: string }>(
      `select r.owner_identity from classroom_recordings r join class_sessions s on s.id = r.session_id
        where s.external_session_id = $1 and r.status = 'recording' and r.stopped_at is null`, [claims.sid],
    );
    return reply.send({ active: Boolean(row), yours: row?.owner_identity === claims.identity });
  });
  app.post(base, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims || claims.role !== "teacher") return reply.code(403).send({ error: "not_allowed" });
    const mime = String((req.body as { mime?: string } | null)?.mime ?? "").split(";")[0];
    if (!["audio/webm", "audio/mp4", "audio/ogg"].includes(mime)) return reply.code(400).send({ error: "unsupported_recorder" });
    const client = await pool.connect();
    let id: string | undefined;
    try {
      await client.query("begin");
      const { rows: [session] } = await client.query<{ id: string }>(
        "select id from class_sessions where external_session_id = $1 and status = 'live' for share", [claims.sid],
      );
      if (!session) return reply.code(409).send({ error: "class_ended" });
      // Match the presentation mutation lock so the first frame and later edits stay ordered.
      await client.query("insert into presentation_state (session_id) values ($1) on conflict do nothing", [session.id]);
      await client.query("select 1 from presentation_state where session_id = $1 for update", [session.id]);
      const { rows } = await client.query<{ id: string }>(
        `insert into classroom_recordings (session_id, class_id, owner_id, owner_identity, source_mime)
         values ($1,$2,$3,$4,$5) on conflict (session_id) where status = 'recording' do nothing returning id`,
        [session.id, claims.cid, claims.userId, claims.identity, mime],
      );
      id = rows[0]?.id;
      if (!id) return reply.code(409).send({ error: "already_recording" });
      await appendRecordingFrame(client, session.id, undefined, true);
      await client.query("commit");
    } finally {
      await client.query("rollback").catch(() => undefined);
      client.release();
    }
    await announce(claims).catch(() => undefined);
    return reply.code(201).send({ id });
  });

  app.post(`${base}/:id/chunks/:seq`, { bodyLimit: 768 * 1024 }, async (req, reply) => {
    const claims = await authenticate(req, true);
    const { id, seq } = req.params as { id: string; seq: string };
    if (!claims || claims.role !== "teacher") return reply.code(403).send({ error: "not_allowed" });
    if (!uuid.test(id) || !/^\d{1,4}$/.test(seq) || Number(seq) > 4000 || !Buffer.isBuffer(req.body) || !req.body.length) {
      return reply.code(400).send({ error: "invalid_chunk" });
    }
    const client = await pool.connect();
    try {
      await client.query("begin");
      const active = await client.query(
        `select 1 from classroom_recordings r join class_sessions s on s.id = r.session_id
          where r.id = $1 and s.external_session_id = $2 and r.owner_id = $3 and r.owner_identity = $4
            and r.status in ('recording','queued') for update of r`, [id, claims.sid, claims.userId, claims.identity],
      );
      if (!active.rowCount) return reply.code(409).send({ error: "recording_closed" });
      const quota = await client.query<{ bytes: number; next: number }>(
        "select coalesce(sum(octet_length(data)),0)::int as bytes, coalesce(max(seq)+1,0)::int as next from classroom_recording_chunks where recording_id = $1", [id],
      );
      const expected = quota.rows[0].next;
      if (Number(seq) > expected) return reply.code(409).send({ error: "missing_audio_chunk" });
      if (Number(seq) === expected && quota.rows[0].bytes + req.body.length > maxBytes) return reply.code(413).send({ error: "recording_limit" });
      await client.query("insert into classroom_recording_chunks (recording_id,seq,data) values ($1,$2,$3) on conflict do nothing", [id, Number(seq), req.body]);
      await client.query("update classroom_recordings set received_at = clock_timestamp() where id = $1", [id]);
      await client.query("commit");
      return reply.code(204).send();
    } finally {
      await client.query("rollback").catch(() => undefined);
      client.release();
    }
  });

  app.post(`${base}/:id/cut`, async (req, reply) => {
    const claims = await authenticate(req, true);
    const { id } = req.params as { id: string };
    if (!claims || claims.role !== "teacher" || !uuid.test(id)) return reply.code(403).send({ error: "not_allowed" });
    const result = await pool.query(
      `update classroom_recordings r set stopped_at = clock_timestamp()
       from class_sessions s where r.session_id = s.id and s.external_session_id = $2
       and r.id = $1 and r.owner_id = $3 and r.owner_identity = $4 and r.status = 'recording' and r.stopped_at is null`,
      [id, claims.sid, claims.userId, claims.identity],
    );
    if (result.rowCount) await announce(claims).catch(() => undefined);
    return reply.code(204).send();
  });

  app.post(`${base}/:id/stop`, async (req, reply) => {
    const claims = await authenticate(req, true);
    const { id } = req.params as { id: string };
    if (!claims || claims.role !== "teacher" || !uuid.test(id)) return reply.code(403).send({ error: "not_allowed" });
    const videoIncomplete = (req.body as { videoIncomplete?: unknown } | null)?.videoIncomplete === true;
    const result = await pool.query(
      `update classroom_recordings r set status = 'queued', stopped_at = coalesce(stopped_at, clock_timestamp()),
       video_incomplete = r.video_incomplete or $5, process_after = now()
       from class_sessions s where r.session_id = s.id and s.external_session_id = $2
       and r.id = $1 and r.owner_id = $3 and r.owner_identity = $4 and r.status in ('recording','queued')`,
      [id, claims.sid, claims.userId, claims.identity, videoIncomplete],
    );
    if (result.rowCount) {
      await announce(claims).catch(() => undefined);
      void processRecordings(app);
    }
    return reply.send({ stopped: true });
  });

  const service = async (req: FastifyRequest) => {
    const token = tokenFor(req);
    return token ? verifyServiceToken(token) : null;
  };
  app.post("/api/v1/recordings/list", async (req, reply) => {
    const claims = await service(req);
    if (!claims || !["recordings-list", "recordings-manage"].includes(claims.scope)) return reply.code(403).send({ error: "not_allowed" });
    const classes = (req.body as { classIds?: string[] } | null)?.classIds;
    if (!Array.isArray(classes) || classes.length > 1000 || !classes.every((id) => typeof id === "string" && id.length <= 191)) {
      return reply.code(400).send({ error: "invalid_classes" });
    }
    const { rows } = await pool.query(
      `select id, class_id as "classId", title, status, started_at as "startedAt", stopped_at as "stoppedAt",
           case when stopped_at is not null then greatest(0, round(extract(epoch from stopped_at - started_at)))::int end as "durationSeconds"
         from classroom_recordings where class_id = any($1::text[]) and (status = 'ready' or $2 and status <> 'recording')
         order by started_at desc limit 150`, [classes, claims.scope === "recordings-manage"],
    );
    return reply.send({ recordings: rows });
  });

  app.route({ method: ["PATCH", "DELETE"], url: "/api/v1/recordings/:id", handler: async (req, reply) => {
    const claims = await service(req);
    const { id } = req.params as { id: string };
    if (!claims || claims.scope !== "recordings-manage" || !uuid.test(id) || claims.sid !== id) return reply.code(403).send({ error: "not_allowed" });
    const title = String((req.body as { title?: string } | null)?.title ?? "").trim();
    if (req.method === "PATCH" && (!title || title.length > 150)) return reply.code(400).send({ error: "invalid_title" });
    const result = req.method === "DELETE"
      ? await pool.query("delete from classroom_recordings where id = $1 and class_id = $2 and status <> 'recording'", [id, claims.cid])
      : await pool.query("update classroom_recordings set title = $3 where id = $1 and class_id = $2 and status <> 'recording'", [id, claims.cid, title]);
    return result.rowCount ? reply.send({ ok: true }) : reply.code(404).send({ error: "recording_not_found" });
  } });

  app.get("/api/v1/recordings/:id/:asset/pages/:page", async (req, reply) => {
    const claims = await service(req);
    const { id, asset, page } = req.params as { id: string; asset: string; page: string };
    if (!claims || claims.scope !== "recording-play" || !uuid.test(id) || claims.sid !== id) return reply.code(403).send({ error: "not_allowed" });
    if (!uuid.test(asset)) return reply.code(404).send({ error: "file_not_found" });
    const params = [id, claims.cid, asset];
    const source = `from classroom_recording_assets a join classroom_recordings r on r.id = a.recording_id
      where r.id = $1 and r.class_id = $2 and r.status = 'ready' and a.asset_id = $3 and a.mime = 'application/pdf'`;
    const allowed = await pool.query(`select 1 ${source}`, params);
    if (!allowed.rowCount) return reply.code(404).send({ error: "file_not_found" });
    return sendPdfPage(reply, `recording:${id}:${asset}`, page, async () =>
      (await pool.query<{ content: Buffer }>(`select a.content ${source}`, params)).rows[0]?.content,
    );
  });

  app.get("/api/v1/recordings/:id/:part", async (req, reply) => {
    const claims = await service(req);
    const { id, part } = req.params as { id: string; part: string };
    if (!claims || claims.scope !== "recording-play" || !uuid.test(id) || claims.sid !== id) return reply.code(403).send({ error: "not_allowed" });
    const { rows: [row] } = await pool.query<{ title: string | null; started_at: Date; owner_id: string; video_incomplete: boolean }>(
      "select title, started_at, owner_id, video_incomplete from classroom_recordings where id = $1 and class_id = $2 and status = 'ready'", [id, claims.cid],
    );
    if (!row) return reply.code(404).send({ error: "recording_not_found" });
    reply.header("Cache-Control", "private, no-store").header("X-Content-Type-Options", "nosniff");
    if (part === "audio") {
      const { rows } = await pool.query<{ audio: Buffer }>("select audio from classroom_recordings where id = $1", [id]);
      return rows[0] ? reply.type("audio/mp4").send(rows[0].audio) : reply.code(404).send();
    }
    if (part.startsWith("video-") && uuid.test(part.slice(6))) {
      const { rows: [video] } = await pool.query<{ mime: string; content: Buffer }>(
        "select mime, content from classroom_recording_video where recording_id = $1 and id = $2 and duration_ms is not null",
        [id, part.slice(6)],
      );
      return video ? reply.type(video.mime).send(video.content) : reply.code(404).send();
    }
    if (part === "manifest") {
      const [timeline, assets, videos, participants] = await Promise.all([
        pool.query('select at_ms as "at", payload from classroom_recording_events where recording_id = $1 order by at_ms, seq', [id]),
        pool.query('select asset_id as id, mime from classroom_recording_assets where recording_id = $1', [id]),
        pool.query(`select v.id, kind, mime, start_ms as "start",
          case when duration_ms is not null then least(duration_ms, coalesce(end_ms - start_ms, duration_ms)) end as "duration"
          , coalesce(v.participant_identity,r.owner_identity) as identity,
          coalesce(p.user_id,r.owner_id) as "userId", coalesce(p.role,'teacher') as role, u.display_name as name
          from classroom_recording_video v join classroom_recordings r on r.id = v.recording_id
          left join session_participants p on p.session_id = r.session_id and p.identity = coalesce(v.participant_identity,r.owner_identity)
          left join external_users u on u.id = coalesce(p.user_id,r.owner_id)
          where v.recording_id = $1 order by start_ms, v.id`, [id]),
        pool.query(
          `select p.user_id as id, u.display_name as name,
                 case when bool_or(p.role = 'teacher') then 'teacher'
                      when bool_or(p.role = 'assistant') then 'assistant'
                      when bool_or(p.role = 'student') then 'student' else 'observer' end as role,
                 jsonb_agg(jsonb_build_array(
                   floor(extract(epoch from greatest(i.joined_at, r.started_at) - r.started_at) * 1000)::int,
                   ceil(extract(epoch from least(coalesce(i.left_at, r.stopped_at, r.received_at),
                     coalesce(r.stopped_at, r.received_at)) - r.started_at) * 1000)::int
                 ) order by i.joined_at) as intervals
            from classroom_recordings r
            join session_participants p on p.session_id = r.session_id
            join external_users u on u.id = p.user_id
            join attendance_intervals i on i.participant_id = p.id
           where r.id = $1 and i.joined_at < coalesce(r.stopped_at, r.received_at)
             and coalesce(i.left_at, r.stopped_at, r.received_at) > greatest(i.joined_at, r.started_at)
           group by p.user_id, u.display_name
           order by bool_or(p.role = 'teacher') desc, bool_or(p.role = 'assistant') desc, min(i.joined_at)`,
          [id],
        ),
      ]);
      return reply.send({
        title: row.title, startedAt: row.started_at, ownerId: row.owner_id, timeline: timeline.rows,
        assets: assets.rows, participants: participants.rows,
        videos: videos.rows.filter((video) => video.duration !== null),
        videoIncomplete: row.video_incomplete || videos.rows.some((video) => video.duration === null),
      });
    }
    if (!uuid.test(part)) return reply.code(404).send();
    const { rows: [asset] } = await pool.query<{ mime: string; content: Buffer }>(
      "select mime, content from classroom_recording_assets where recording_id = $1 and asset_id = $2", [id, part],
    );
    return asset ? reply.type(asset.mime).send(asset.content) : reply.code(404).send();
  });
}
