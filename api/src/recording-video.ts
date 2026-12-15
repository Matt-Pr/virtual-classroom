import { execFile } from "node:child_process";
import { appendFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { pool } from "./db.js";
import type { SessionClaims } from "./session-token.js";

const runProcess = promisify(execFile);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const clipLimit = 24 * 1024 * 1024;
const recordingLimit = 1280 * 1024 * 1024;
const maxClips = 2048;
const mediaOptions = { timeout: 30000, maxBuffer: 64 * 1024 };

export function registerVideoUpload(
  app: FastifyInstance,
  base: string,
  authenticate: (request: FastifyRequest, allowEnded: boolean) => Promise<SessionClaims | null>,
) {
  app.post(`${base}/:id/video/:clip/:seq`, { bodyLimit: 512 * 1024 }, async (req, reply) => {
    const claims = await authenticate(req, true);
    if (!claims || claims.role !== "teacher") return reply.code(403).send({ error: "not_allowed" });
    const { id, clip, seq } = req.params as { id: string; clip: string; seq: string };
    const kind = req.headers["x-video-kind"];
    const mime = req.headers["x-video-mime"];
    const offset = req.headers["x-video-start-ms"];
    const end = req.headers["x-video-end-ms"];
    const encodedIdentity = req.headers["x-video-participant"];
    let identity: string;
    try {
      if (encodedIdentity !== undefined && typeof encodedIdentity !== "string") throw new Error();
      identity = encodedIdentity ? decodeURIComponent(encodedIdentity) : claims.identity;
      if (!identity.length || identity.length > 256) throw new Error();
    } catch {
      return reply.code(400).send({ error: "invalid_video_participant" });
    }
    if (!uuid.test(id) || !uuid.test(clip) || (seq !== "finish" && !/^\d{1,3}$/.test(seq)) ||
        (kind !== "camera" && kind !== "screen") || (mime !== "video/mp4" && mime !== "video/webm") ||
        typeof offset !== "string" || !/^\d{1,8}$/.test(offset) || Number(offset) > 14400000 ||
        !Buffer.isBuffer(req.body) || !req.body.length) {
      return reply.code(400).send({ error: "invalid_video_chunk" });
    }
    const client = await pool.connect();
    try {
      await client.query("begin");
      const recording = await client.query(
        `select 1 from classroom_recordings r join class_sessions s on s.id = r.session_id
          where r.id = $1 and s.external_session_id = $2 and r.owner_id = $3 and r.owner_identity = $4
            and r.status in ('recording', 'queued') for update of r`,
        [id, claims.sid, claims.userId, claims.identity],
      );
      if (!recording.rowCount) return reply.code(409).send({ error: "recording_closed" });
      const { rows: [segment] } = await client.query<{ next_seq: number; source_bytes: number; kind: string; mime: string; start_ms: number; participant_identity: string | null }>(
        "select next_seq, source_bytes, kind, mime, start_ms, participant_identity from classroom_recording_video where id = $1 and recording_id = $2", [clip, id],
      );
      const index = Number(seq);
      if (segment && (segment.kind !== kind || segment.mime !== mime || segment.start_ms !== Number(offset) || (segment.participant_identity ?? claims.identity) !== identity)) {
        return reply.code(409).send({ error: "changed_video_clip" });
      }
      if (seq === "finish") {
        if (!segment) return reply.code(204).send();
        if (typeof end !== "string" || !/^\d{1,8}$/.test(end) || Number(end) <= segment.start_ms ||
            Number(end) > Math.min(14400000, segment.start_ms + 192000)) {
          return reply.code(400).send({ error: "invalid_video_end" });
        }
        await client.query("update classroom_recording_video set end_ms = $2 where id = $1", [clip, Number(end)]);
        await client.query("commit");
        return reply.code(204).send();
      }
      const next = segment?.next_seq ?? 0;
      if (index < next) return reply.code(204).send();
      if (index > next) return reply.code(409).send({ error: "missing_video_chunk" });
      const { rows: [quota] } = await client.query<{ bytes: number; clips: number }>(
        "select coalesce(sum(source_bytes),0)::int as bytes, count(*)::int as clips from classroom_recording_video where recording_id = $1",
        [id],
      );
      if ((segment?.source_bytes ?? 0) + req.body.length > clipLimit || quota.bytes + req.body.length > recordingLimit ||
          (!segment && quota.clips >= maxClips)) return reply.code(413).send({ error: "video_limit" });
      if (!segment) {
        const saved = await client.query(
          `insert into classroom_recording_video (id, recording_id, kind, mime, start_ms, participant_identity)
           select $1, r.id, $3, $4, $5, $6 from classroom_recordings r
           where r.id = $2 and ($6 = r.owner_identity or exists (
             select 1 from session_participants p where p.session_id = r.session_id and p.identity = $6
           )) on conflict do nothing`,
          [clip, id, kind, mime, Number(offset), identity],
        );
        if (!saved.rowCount) return reply.code(409).send({ error: "video_participant_pending" });
      }
      await client.query("insert into classroom_recording_video_chunks (clip_id, seq, data) values ($1,$2,$3)", [clip, index, req.body]);
      await client.query("update classroom_recording_video set next_seq = next_seq + 1, source_bytes = source_bytes + $2 where id = $1", [clip, req.body.length]);
      await client.query("commit");
      return reply.code(204).send();
    } finally {
      await client.query("rollback").catch(() => undefined);
      client.release();
    }
  });
}

export async function processRecordingVideo(app: FastifyInstance, recording: string, dir: string) {
  const { rows: clips } = await pool.query<{ id: string; mime: string; next_seq: number }>(
    `select id, mime, next_seq from classroom_recording_video v where recording_id = $1 and content is null
       and exists (select 1 from classroom_recording_video_chunks where clip_id = v.id) order by start_ms`, [recording],
  );
  for (const clip of clips) {
    await pool.query("update classroom_recordings set process_after = now() + interval '5 minutes' where id = $1 and status = 'processing'", [recording]);
    const input = join(dir, "video-source");
    const mp4 = clip.mime === "video/mp4";
    const output = join(dir, mp4 ? "video.mp4" : "video.webm");
    try {
      for (let next = 0; next < clip.next_seq; next += 16) {
        const { rows } = await pool.query<{ data: Buffer }>(
          "select data from classroom_recording_video_chunks where clip_id = $1 and seq >= $2 and seq < $2 + 16 order by seq",
          [clip.id, next],
        );
        for (const { data } of rows) await appendFile(input, data);
      }
      await runProcess("ffmpeg", [
        "-nostdin", "-v", "error", "-protocol_whitelist", "file", "-f", mp4 ? "mov" : "matroska", "-i", input,
        "-map", "0:v:0", "-an", "-sn", "-dn", "-c:v", "copy", "-map_metadata", "-1",
        "-t", "192", ...(mp4 ? ["-movflags", "+faststart"] : []), output,
      ], mediaOptions);
      const { stdout } = await runProcess("ffprobe", [
        "-v", "error", "-protocol_whitelist", "file", "-show_entries", "format=duration", "-of", "csv=p=0", output,
      ], mediaOptions);
      const duration = Math.round(Number(stdout.trim()) * 1000);
      if (!Number.isFinite(duration) || duration <= 0 || duration > 193000) throw new Error("invalid video duration");
      await pool.query("update classroom_recording_video set content = $2, duration_ms = $3 where id = $1", [clip.id, await readFile(output), duration]);
    } catch (error) {
      app.log.warn({ error, recording, clip: clip.id }, "recording video clip could not be processed");
    } finally {
      await rm(input, { force: true });
      await rm(output, { force: true });
    }
    await pool.query("delete from classroom_recording_video_chunks where clip_id = $1", [clip.id]);
  }
}
