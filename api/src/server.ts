import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { randomUUID } from "node:crypto";
import { jwtVerify } from "jose";
import {
  AccessToken,
  DataPacket_Kind,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
} from "livekit-server-sdk";
import { config, ticketSecret } from "./config.js";
import { pool, pingDatabase } from "./db.js";
import { registerPresentation } from "./presentation.js";
import { registerPolls } from "./polls.js";
import { registerGroups } from "./groups.js";
import { appendRecordingFrame, processRecordings, queueRunRecording, registerRecordings } from "./recordings.js";
import {
  buildIdentity,
  isRole,
  signSessionToken,
  verifyServiceToken,
  verifySessionToken,
  userIdFromIdentity,
  type Role,
  type SessionClaims,
} from "./session-token.js";

interface ExchangeBody {
  ticket?: string;
  deviceId?: string;
}

interface MessageBody {
  body?: string;
}

const rooms = new RoomServiceClient(
  config.livekit.apiUrl,
  config.livekit.apiKey,
  config.livekit.apiSecret,
);

const webhooks = new WebhookReceiver(config.livekit.apiKey, config.livekit.apiSecret);

const app = Fastify({ logger: { level: "info" }, bodyLimit: 64 * 1024 });
const MAX_DEVICES_PER_SESSION = 4;

// LiveKit webhooks arrive as application/webhook+json. The signature covers the
// raw bytes, so this parser must keep the body as a string.
app.addContentTypeParser(
  "application/webhook+json",
  { parseAs: "string" },
  (_req, body, done) => done(null, body),
);

function roomNameFor(externalSessionId: string): string {
  const safe = externalSessionId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 64);
  return `s_${safe}`;
}

function bearerToken(req: FastifyRequest): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  const value = header.slice(7).trim();
  return value === "" ? null : value;
}

/** احراز درخواست‌های API کلاس با توکن خودِ API (نه توکن LiveKit) و
 *  تطبیق جلسهٔ داخل توکن با جلسهٔ مسیر درخواست. */
async function sessionFor(req: FastifyRequest, allowEnded = false): Promise<SessionClaims | null> {
  const token = bearerToken(req);
  if (!token) return null;
  const claims = await verifySessionToken(token);
  if (!claims) return null;
  const { sid } = req.params as { sid?: string };
  if (sid && claims.sid !== sid) return null;
  const live = await pool.query(
    `select 1 from class_sessions where external_session_id = $1 and external_class_id = $2 and ($4 or status = 'live')
       and not exists (select 1 from classroom_global_bans where user_id = $3)
       and not exists (select 1 from class_bans where external_class_id = $2 and user_id = $3)`,
    [claims.sid, claims.cid, claims.userId, allowEnded],
  );
  return live.rowCount ? claims : null;
}

async function internalSessionId(externalSessionId: string): Promise<string | null> {
  const { rows } = await pool.query<{ id: string }>(
    "select id from class_sessions where external_session_id = $1",
    [externalSessionId],
  );
  return rows[0]?.id ?? null;
}

async function sessionState(sessionId: string): Promise<{ studentsCanPublish: boolean }> {
  const { rows } = await pool.query<{ students_can_publish: boolean }>(
    "select students_can_publish from room_state where session_id = $1",
    [sessionId],
  );
  return { studentsCanPublish: rows[0]?.students_can_publish ?? false };
}

interface StudentPermissions {
  audio: boolean;
  video: boolean;
  screen: boolean;
  chat: boolean;
}

async function studentPermissions(sessionId: string, userId: string, defaultPublish: boolean): Promise<StudentPermissions> {
  const { rows } = await pool.query<{
    allow_audio: boolean; allow_video: boolean; allow_screen: boolean; allow_chat: boolean;
  }>(
    "select allow_audio, allow_video, allow_screen, allow_chat from student_permissions where session_id = $1 and user_id = $2",
    [sessionId, userId],
  );
  const saved = rows[0];
  return saved
    ? { audio: saved.allow_audio, video: saved.allow_video, screen: saved.allow_screen, chat: saved.allow_chat }
    : { audio: defaultPublish, video: defaultPublish, screen: false, chat: true };
}

function publishSources(permissions: StudentPermissions): TrackSource[] {
  const sources: TrackSource[] = [];
  if (permissions.audio) sources.push(TrackSource.MICROPHONE);
  if (permissions.video) sources.push(TrackSource.CAMERA);
  if (permissions.screen) sources.push(TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
  return sources;
}

app.get("/api/healthz", async (_req, reply) => {
  const db = await pingDatabase();
  return reply.code(db ? 200 : 503).send({ ok: db, db });
});

/* ── ورود: تبدیل بلیت آکادمی به توکن LiveKit ─────────────────────────── */

app.post("/api/v1/launch/exchange", async (req, reply) => {
  const body = (req.body ?? {}) as ExchangeBody;
  if (!body.ticket) return reply.code(400).send({ error: "missing_ticket" });

  let claims: Record<string, unknown>;
  try {
    const { payload } = await jwtVerify(body.ticket, ticketSecret, {
      issuer: config.ticket.issuer,
      audience: config.ticket.audience,
      clockTolerance: 10,
    });
    claims = payload as Record<string, unknown>;
  } catch {
    return reply.code(401).send({ error: "invalid_ticket" });
  }

  const jti = typeof claims.jti === "string" ? claims.jti : "";
  const sub = typeof claims.sub === "string" ? claims.sub : "";
  const sid = typeof claims.sid === "string" ? claims.sid : "";
  const cid = typeof claims.cid === "string" ? claims.cid : "";
  const name = typeof claims.name === "string" ? claims.name : "کاربر";
  const title = typeof claims.title === "string" ? claims.title : "";
  const role: Role = isRole(claims.role) ? claims.role : "student";

  if (!jti || !sub || !sid || !cid) {
    return reply.code(401).send({ error: "incomplete_ticket" });
  }

  if (typeof body.deviceId !== "string" || !/^[a-zA-Z0-9_-]{1,32}$/.test(body.deviceId)) {
    return reply.code(400).send({ error: "invalid_device" });
  }
  const identity = buildIdentity(sub, body.deviceId);
  let runId = sid;
  let room = roomNameFor(runId);
  const expiresAt = new Date(Date.now() + config.ticket.ttlSeconds * 1000);

  let internalId: string;
  try {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("select pg_advisory_xact_lock(hashtext($1))", [`classroom-session:${sid}`]);
      const banned = await client.query(
        `select 1 from classroom_global_bans where user_id = $1
          union all select 1 from class_bans where user_id = $1 and external_class_id = $2 limit 1`,
        [sub, cid],
      );
      if (banned.rowCount) {
        await client.query("rollback");
        return reply.code(403).send({ error: "class_banned" });
      }

      const burned = await client.query(
        `insert into tickets (jti, external_user_id, external_session_id, expires_at)
         values ($1, $2, $3, $4)
         on conflict (jti) do nothing
         returning jti`,
        [jti, sub, sid, expiresAt],
      );
      if (burned.rowCount === 0) {
        await client.query("rollback");
        return reply.code(409).send({ error: "ticket_already_used" });
      }

      await client.query(
        `insert into external_users (id, display_name, last_seen_at)
         values ($1, $2, now())
         on conflict (id) do update
           set display_name = excluded.display_name, last_seen_at = now()`,
        [sub, name],
      );

      const latest = await client.query<{ external_session_id: string; status: string }>(
        `select external_session_id, status from class_sessions
          where coalesce(logical_session_id, external_session_id) = $1 and external_class_id = $2
          order by created_at desc limit 1 for update`,
        [sid, cid],
      );
      const previous = latest.rows[0];
      const reopened = previous?.status === "ended";
      if (reopened && role !== "teacher") {
        await client.query("rollback");
        return reply.code(409).send({ error: "class_ended" });
      }
      if (!previous && cid.startsWith("independent:") && role !== "teacher") {
        await client.query("rollback");
        return reply.code(409).send({ error: "class_not_started" });
      }
      runId = reopened ? `run-${randomUUID()}` : previous?.external_session_id ?? sid;
      room = roomNameFor(runId);

      const session = await client.query<{ id: string }>(
        `insert into class_sessions
           (external_session_id, external_class_id, title, scheduled_start, scheduled_end, livekit_room, logical_session_id)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (external_session_id) do update
           set title = coalesce(excluded.title, class_sessions.title),
               scheduled_start = coalesce(excluded.scheduled_start, class_sessions.scheduled_start),
               scheduled_end = coalesce(excluded.scheduled_end, class_sessions.scheduled_end)
         returning id`,
        [
          runId,
          cid,
          typeof claims.title === "string" ? claims.title : null,
          typeof claims.start === "string" ? claims.start : null,
          typeof claims.end === "string" ? claims.end : null,
          room,
          sid,
        ],
      );
      internalId = session.rows[0].id;
      // Keep reservations for the entire run. The session lock also serializes
      // exchanges whose LiveKit connections have not started yet.
      const { rows: [devices] } = await client.query<{ total: number; known: boolean }>(
        "select count(*)::int as total, coalesce(bool_or(identity = $3), false) as known from session_participants where session_id = $1 and user_id = $2",
        [internalId, sub, identity],
      );
      if (!devices.known && devices.total >= MAX_DEVICES_PER_SESSION) {
        await client.query("rollback");
        return reply.code(409).send({ error: "device_limit_reached" });
      }

      try {
        const existing = await rooms.listRooms([room]);
        if (existing.length === 0) {
          await rooms.createRoom({
            name: room,
            emptyTimeout: config.livekit.emptyTimeout,
            maxParticipants: config.livekit.maxParticipants,
          });
        }
      } catch (error) {
        await client.query("rollback");
        req.log.error({ error }, "livekit room setup failed");
        return reply.code(503).send({ error: "media_unavailable" });
      }

      if (reopened) {
        await client.query(
          `insert into classroom_moderation_events (external_class_id, session_id, actor_id, target_id, action)
           values ($1, $2, $3, $3, 'reopened')`,
          [cid, internalId, sub],
        );
      }

      await client.query(
        `insert into session_participants (session_id, user_id, identity, role, first_joined_at)
         values ($1, $2, $3, $4, now())
         on conflict (session_id, identity) do update
           set role = excluded.role,
               user_id = excluded.user_id`,
        [internalId, sub, identity, role],
      );

      await client.query(
        `insert into room_state (session_id) values ($1)
         on conflict (session_id) do nothing`,
        [internalId],
      );

      await client.query(
        `update class_sessions
            set status = 'live',
                started_at = coalesce(started_at, now())
          where id = $1`,
        [internalId],
      );

      await client.query("commit");

      // نگهداری سبک: بلیت‌های کهنه ارزش نگه‌داشتن ندارند.
      if (Math.random() < 0.01) void pool
        .query("delete from tickets where expires_at < now() - interval '1 day'")
        .catch(() => undefined);
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    req.log.error({ error }, "exchange failed");
    return reply.code(500).send({ error: "exchange_failed" });
  }

  const state = await sessionState(internalId);

  const isStaff = role === "teacher" || role === "assistant";
  const studentAccess = role === "student"
    ? await studentPermissions(internalId, sub, state.studentsCanPublish)
    : { audio: true, video: true, screen: true, chat: true };
  const allowedSources = publishSources(studentAccess);
  const canPublish = isStaff || allowedSources.length > 0;

  const token = new AccessToken(config.livekit.apiKey, config.livekit.apiSecret, {
    identity,
    name,
    ttl: 60 * 60 * 3,
    metadata: JSON.stringify({ role, sid, cid }),
    attributes: { role },
  });
  token.addGrant({
    roomJoin: true,
    room,
    canSubscribe: true,
    canPublish,
    canPublishSources: isStaff
      ? [TrackSource.MICROPHONE, TrackSource.CAMERA, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
      : allowedSources,
    canPublishData: true,
    canUpdateOwnMetadata: true,
    roomAdmin: role === "teacher",
  });

  const sessionToken = await signSessionToken({
    userId: sub,
    sid: runId,
    cid,
    name,
    role,
    identity,
  });

  return reply.send({
    livekit: {
      url: config.livekit.wsUrl,
      token: await token.toJwt(),
    },
    token: sessionToken,
    room,
    me: { userId: sub, identity, name, role },
    session: { id: runId, externalClassId: cid, room, title },
    permissions: {
      canPublish,
      canPublishAudio: isStaff || studentAccess.audio,
      canPublishVideo: isStaff || studentAccess.video,
      canModerate: isStaff,
      canShareScreen: isStaff || studentAccess.screen,
      canChat: isStaff || studentAccess.chat,
    },
    state,
  });
});

/* ── چت ──────────────────────────────────────────────────────────────── */

interface ChatMessage {
  id: string;
  userId: string;
  name: string;
  body: string;
  createdAt: string;
}

app.get("/api/v1/sessions/:sid/messages", async (req, reply) => {
  const claims = await sessionFor(req);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });

  const sessionId = await internalSessionId(claims.sid);
  if (!sessionId) return reply.code(404).send({ error: "unknown_session" });

  const { rows } = await pool.query<{
    id: string;
    user_id: string;
    display_name: string;
    body: string;
    created_at: Date;
  }>(
    `select m.id, m.user_id, u.display_name, m.body, m.created_at
       from class_messages m
       join external_users u on u.id = m.user_id
      where m.session_id = $1 and m.deleted_at is null
      order by m.created_at desc
      limit 100`,
    [sessionId],
  );

  const messages: ChatMessage[] = rows.reverse().map((row) => ({
    id: row.id,
    userId: row.user_id,
    name: row.display_name,
    body: row.body,
    createdAt: row.created_at.toISOString(),
  }));

  return reply.send({ messages });
});

app.post("/api/v1/sessions/:sid/messages", async (req, reply) => {
  const claims = await sessionFor(req);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });

  const text = typeof (req.body as MessageBody)?.body === "string"
    ? (req.body as MessageBody).body!.trim()
    : "";
  if (text.length === 0) return reply.code(400).send({ error: "empty_message" });
  if (text.length > 2000) return reply.code(400).send({ error: "message_too_long" });

  const sessionId = await internalSessionId(claims.sid);
  if (!sessionId) return reply.code(404).send({ error: "unknown_session" });

  if (claims.role === "student") {
    const state = await sessionState(sessionId);
    const access = await studentPermissions(sessionId, claims.userId, state.studentsCanPublish);
    if (!access.chat) return reply.code(403).send({ error: "chat_not_allowed" });
  }

  const client = await pool.connect();
  let message: ChatMessage;
  try {
    await client.query("begin");
    const { rows: [saved] } = await client.query<{ id: string; created_at: Date }>(
      `insert into class_messages (session_id, user_id, body)
       select id, $2, $3 from class_sessions where id = $1 and status = 'live' for share
       returning id, created_at`,
      [sessionId, claims.userId, text],
    );
    if (!saved) {
      await client.query("rollback");
      return reply.code(409).send({ error: "class_ended" });
    }
    message = { id: saved.id, userId: claims.userId, name: claims.name, body: text, createdAt: saved.created_at.toISOString() };
    await appendRecordingFrame(client, sessionId, { type: "chat", id: saved.id, name: claims.name, body: text });
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally { client.release(); }

  // پخش از سمت سرور تا پیام برای همه یکسان باشد و به سالم‌بودن فرستنده وابسته نماند.
  try {
    await rooms.sendData(
      roomNameFor(claims.sid),
      new TextEncoder().encode(JSON.stringify({ type: "chat", message })),
      DataPacket_Kind.RELIABLE,
      { topic: "vc" },
    );
  } catch (error) {
    req.log.warn({ error }, "chat broadcast failed; message is still stored");
  }

  return reply.code(201).send({ message });
});

/* ── مدیریت اتاق ─────────────────────────────────────────────────────── */

function canModerate(claims: SessionClaims): boolean {
  return claims.role === "teacher" || claims.role === "assistant";
}

async function muteDisallowedPublished(room: string, identity: string, allowed: TrackSource[]): Promise<void> {
  const participant = await rooms.getParticipant(room, identity);
  for (const track of participant.tracks) {
    const source = track.source as TrackSource | undefined;
    if (source !== undefined && allowed.includes(source)) continue;
    if (track.muted === false) await rooms.mutePublishedTrack(room, identity, track.sid, true);
  }
}

app.get("/api/v1/sessions/:sid/permissions", async (req, reply) => {
  const claims = await sessionFor(req);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });
  if (!canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });
  const sessionId = await internalSessionId(claims.sid);
  if (!sessionId) return reply.code(404).send({ error: "unknown_session" });
  const { rows } = await pool.query<{
    user_id: string; allow_audio: boolean; allow_video: boolean; allow_screen: boolean; allow_chat: boolean;
  }>(
    "select user_id, allow_audio, allow_video, allow_screen, allow_chat from student_permissions where session_id = $1",
    [sessionId],
  );
  return reply.send({ permissions: rows.map((row) => ({
    userId: row.user_id, audio: row.allow_audio, video: row.allow_video, screen: row.allow_screen, chat: row.allow_chat,
  })) });
});

app.put("/api/v1/sessions/:sid/participants/:identity/permissions", async (req, reply) => {
  const claims = await sessionFor(req);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });
  if (!canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });
  const { identity } = req.params as { identity: string };
  const userId = userIdFromIdentity(identity);
  if (!userId || userId === claims.userId) return reply.code(400).send({ error: "invalid_participant" });
  const body = (req.body ?? {}) as Partial<StudentPermissions>;
  if ([body.audio, body.video, body.screen, body.chat].some((value) => typeof value !== "boolean")) {
    return reply.code(400).send({ error: "invalid_permissions" });
  }
  const sessionId = await internalSessionId(claims.sid);
  if (!sessionId) return reply.code(404).send({ error: "unknown_session" });
  const target = await pool.query<{ role: string }>(
    "select role from session_participants where session_id = $1 and identity = $2",
    [sessionId, identity],
  );
  if (target.rows[0]?.role !== "student") return reply.code(403).send({ error: "student_only" });
  const permissions = body as StudentPermissions;
  await pool.query(
    `insert into student_permissions (session_id, user_id, allow_audio, allow_video, allow_screen, allow_chat, updated_by, updated_at)
     values ($1, $2, $3, $4, $5, $6, $7, now())
     on conflict (session_id, user_id) do update set
       allow_audio = excluded.allow_audio, allow_video = excluded.allow_video,
       allow_screen = excluded.allow_screen, allow_chat = excluded.allow_chat,
       updated_by = excluded.updated_by, updated_at = now()`,
    [sessionId, userId, permissions.audio, permissions.video, permissions.screen, permissions.chat, claims.userId],
  );
  await pool.query("insert into classroom_moderation_events (external_class_id, session_id, actor_id, target_id, action) values ($1, $2, $3, $4, 'permissions')", [claims.cid, sessionId, claims.userId, userId]);
  const allowed = publishSources(permissions);
  const room = roomNameFor(claims.sid);
  const current = await rooms.listParticipants(room);
  const identities = current.filter((participant) => userIdFromIdentity(participant.identity) === userId);
  try {
    await Promise.all(identities.map(async (participant) => {
      await rooms.updateParticipant(room, participant.identity, {
        permission: {
          canPublish: allowed.length > 0,
          canPublishSources: allowed,
          canSubscribe: true,
          canPublishData: true,
          canUpdateMetadata: true,
        },
      });
      await muteDisallowedPublished(room, participant.identity, allowed);
    }));
    if (identities.length) {
      await rooms.sendData(
        room,
        new TextEncoder().encode(JSON.stringify({ type: "permissions", userId, permissions })),
        DataPacket_Kind.RELIABLE,
        { topic: "vc", destinationIdentities: identities.map((participant) => participant.identity) },
      );
    }
  } catch (error) {
    req.log.error({ error, userId }, "student permissions update failed");
    return reply.code(503).send({ error: "permission_update_failed" });
  }
  return reply.send({ userId, permissions });
});

app.get("/api/v1/sessions/:sid/bans", async (req, reply) => {
  const claims = await sessionFor(req);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });
  if (!canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });
  const { rows } = await pool.query<{ user_id: string; display_name: string; reason: string | null; created_at: Date }>(
    `select b.user_id, coalesce(u.display_name, b.user_id) as display_name, b.reason, b.created_at
       from class_bans b left join external_users u on u.id = b.user_id
      where b.external_class_id = $1 order by b.created_at desc`,
    [claims.cid],
  );
  return reply.send({ bans: rows.map((row) => ({ userId: row.user_id, name: row.display_name, reason: row.reason, createdAt: row.created_at.toISOString() })) });
});

async function finalizeRun(sessionId: string, actor?: SessionClaims): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const ended = await client.query(
      `update class_sessions set status = 'ended', ended_at = now(),
         logical_session_id = coalesce(logical_session_id, external_session_id) where id = $1 and ended_at is null`,
      [sessionId],
    );
    if (ended.rowCount) {
      await client.query(
        `update attendance_intervals i set left_at = cs.ended_at
           from session_participants p join class_sessions cs on cs.id = p.session_id
          where p.id = i.participant_id and p.session_id = $1 and i.left_at is null`,
        [sessionId],
      );
      await client.query("delete from class_messages where session_id = $1", [sessionId]);
      await queueRunRecording(client, sessionId);
      if (actor) await client.query(
        "insert into classroom_moderation_events (external_class_id, session_id, actor_id, target_id, action) values ($1, $2, $3, $3, 'ended')",
        [actor.cid, sessionId, actor.userId],
      );
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

app.post("/api/v1/sessions/:sid/end", async (req, reply) => {
  const claims = await sessionFor(req, true);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });
  if (claims.role !== "teacher") return reply.code(403).send({ error: "not_allowed" });
  const sessionId = await internalSessionId(claims.sid);
  if (!sessionId) return reply.code(404).send({ error: "session_not_found" });
  const { rows } = await pool.query<{ livekit_room: string }>("select livekit_room from class_sessions where id = $1", [sessionId]);
  if (!rows[0]) return reply.code(404).send({ error: "session_not_found" });
  await finalizeRun(sessionId, claims);
  const room = rows[0].livekit_room;
  try {
    await rooms.deleteRoom(room);
  } catch (error) {
    const remaining = await rooms.listRooms([room]).catch(() => null);
    if (remaining === null || remaining.length) {
      req.log.warn({ error, room }, "room media close failed");
      return reply.code(503).send({ error: "media_unavailable" });
    }
  }
  return reply.send({ ended: true });
});

app.get("/api/v1/sessions/:sid/events", async (req, reply) => {
  const claims = await sessionFor(req);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });
  if (!canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });
  const { rows } = await pool.query<{ actor_id: string; actor_name: string; target_id: string; target_name: string; action: string; created_at: Date }>(
    `select e.actor_id, coalesce(a.display_name, e.actor_id) as actor_name,
            e.target_id, coalesce(t.display_name, e.target_id) as target_name,
            e.action, e.created_at
       from classroom_moderation_events e
       left join external_users a on a.id = e.actor_id
       left join external_users t on t.id = e.target_id
      where e.external_class_id = $1
      order by e.created_at desc limit 100`,
    [claims.cid],
  );
  return reply.send({ events: rows.map((row) => ({ actorId: row.actor_id, actorName: row.actor_name, targetId: row.target_id, targetName: row.target_name, action: row.action, createdAt: row.created_at.toISOString() })) });
});

app.delete("/api/v1/sessions/:sid/bans/:userId", async (req, reply) => {
  const claims = await sessionFor(req);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });
  if (!canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });
  const { userId } = req.params as { userId: string };
  const deleted = await pool.query<{ user_id: string }>(
    "delete from class_bans where external_class_id = $1 and user_id = $2 returning user_id",
    [claims.cid, userId],
  );
  if (deleted.rowCount) {
    const sessionId = await internalSessionId(claims.sid);
    await pool.query(
      "insert into classroom_moderation_events (external_class_id, session_id, actor_id, target_id, action) values ($1, $2, $3, $4, 'unbanned')",
      [claims.cid, sessionId, claims.userId, userId],
    );
  }
  return reply.send({ userId, unbanned: true });
});

app.post("/api/v1/sessions/:sid/participants/:identity/remove", async (req, reply) => {
  const claims = await sessionFor(req);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });
  if (!canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });
  const { identity } = req.params as { identity: string };
  const sessionId = await internalSessionId(claims.sid);
  const target = sessionId ? await pool.query<{ role: string }>(
    "select role from session_participants where session_id = $1 and identity = $2",
    [sessionId, identity],
  ) : null;
  if (target?.rows[0]?.role !== "student") return reply.code(403).send({ error: "student_only" });
  try { await rooms.removeParticipant(roomNameFor(claims.sid), identity); }
  catch { return reply.code(409).send({ error: "participant_not_present" }); }
  await pool.query(
    "insert into classroom_moderation_events (external_class_id, session_id, actor_id, target_id, action) values ($1, $2, $3, $4, 'removed')",
    [claims.cid, sessionId, claims.userId, userIdFromIdentity(identity)],
  );
  return reply.send({ identity, removed: true });
});

app.post("/api/v1/sessions/:sid/participants/:identity/ban", async (req, reply) => {
  const claims = await sessionFor(req);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });
  if (!canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });
  const { identity } = req.params as { identity: string };
  const userId = userIdFromIdentity(identity);
  if (!userId || userId === claims.userId) return reply.code(400).send({ error: "invalid_participant" });
  const sessionId = await internalSessionId(claims.sid);
  const target = sessionId ? await pool.query<{ role: string }>(
    "select role from session_participants where session_id = $1 and identity = $2",
    [sessionId, identity],
  ) : null;
  if (target?.rows[0]?.role !== "student") return reply.code(403).send({ error: "student_only" });
  const body = (req.body ?? {}) as { reason?: unknown };
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : null;
  await pool.query(
    `insert into class_bans (external_class_id, user_id, banned_by, reason)
     values ($1, $2, $3, $4)
     on conflict (external_class_id, user_id) do update set banned_by = excluded.banned_by, reason = excluded.reason, created_at = now()`,
    [claims.cid, userId, claims.userId, reason],
  );
  await pool.query(
    "insert into classroom_moderation_events (external_class_id, session_id, actor_id, target_id, action) values ($1, $2, $3, $4, 'banned')",
    [claims.cid, sessionId, claims.userId, userId],
  );
  const activeSessions = await pool.query<{ livekit_room: string }>(
    "select livekit_room from class_sessions where external_class_id = $1 and status = 'live'",
    [claims.cid],
  );
  await Promise.all(activeSessions.rows.map(async ({ livekit_room: room }) => {
    const current = await rooms.listParticipants(room).catch(() => []);
    await Promise.all(current
      .filter((participant) => userIdFromIdentity(participant.identity) === userId)
      .map((participant) => rooms.removeParticipant(room, participant.identity).catch(() => undefined)));
  }));
  return reply.send({ identity, userId, banned: true });
});

app.patch("/api/v1/sessions/:sid/state", async (req, reply) => {
  const claims = await sessionFor(req);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });
  if (!canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });

  const body = (req.body ?? {}) as { studentsCanPublish?: unknown };
  if (typeof body.studentsCanPublish !== "boolean") {
    return reply.code(400).send({ error: "invalid_state" });
  }
  const allowed = body.studentsCanPublish;

  const sessionId = await internalSessionId(claims.sid);
  if (!sessionId) return reply.code(404).send({ error: "unknown_session" });

  await pool.query(
    `insert into room_state (session_id, students_can_publish, updated_at)
     values ($1, $2, now())
     on conflict (session_id) do update
       set students_can_publish = excluded.students_can_publish, updated_at = now()`,
    [sessionId, allowed],
  );

  const room = roomNameFor(claims.sid);

  // مجوز واقعی در LiveKit تغییر می‌کند؛ UI فقط آینهٔ آن است.
  try {
    const participants = await rooms.listParticipants(room);
    await Promise.all(
      participants.map(async (participant) => {
        const role = participant.metadata ? JSON.parse(participant.metadata).role : null;
        if (role !== "student") return;
        const access = await studentPermissions(sessionId, userIdFromIdentity(participant.identity), allowed);
        const sources = publishSources(access);
        await rooms.updateParticipant(room, participant.identity, {
          permission: {
            canPublish: sources.length > 0,
            canPublishSources: sources,
            canSubscribe: true,
            canPublishData: true,
            canUpdateMetadata: true,
          },
        });
        await muteDisallowedPublished(room, participant.identity, sources);
      }),
    );
    await rooms.sendData(
      room,
      new TextEncoder().encode(JSON.stringify({ type: "room", studentsCanPublish: allowed })),
      DataPacket_Kind.RELIABLE,
      { topic: "vc" },
    );
  } catch (error) {
    req.log.warn({ error }, "room state applied to database but not to live room");
  }

  return reply.send({ studentsCanPublish: allowed });
});

app.post("/api/v1/sessions/:sid/participants/:identity/publish", async (req, reply) => {
  const claims = await sessionFor(req);
  if (!claims) return reply.code(401).send({ error: "unauthorized" });
  if (!canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });

  const body = (req.body ?? {}) as { allowed?: unknown };
  if (typeof body.allowed !== "boolean") {
    return reply.code(400).send({ error: "invalid_body" });
  }

  const { identity } = req.params as { identity: string };
  const room = roomNameFor(claims.sid);

  try {
    await rooms.updateParticipant(room, identity, {
      permission: {
        canPublish: body.allowed,
        canSubscribe: true,
        canPublishData: true,
        canUpdateMetadata: true,
      },
    });
    if (!body.allowed) await mutePublished(room, identity);
    await rooms.sendData(
      room,
      new TextEncoder().encode(
        JSON.stringify({ type: "moderation", identity, allowed: body.allowed }),
      ),
      DataPacket_Kind.RELIABLE,
      { topic: "vc" },
    );
  } catch (error) {
    req.log.error({ error }, "publish permission change failed");
    return reply.code(503).send({ error: "media_unavailable" });
  }

  return reply.send({ identity, allowed: body.allowed });
});

/** سلب مجوز، میکروفن و دوربینِ روشن را خاموش نمی‌کند؛ باید صریح بسته شود. */
async function mutePublished(room: string, identity: string): Promise<void> {
  const participant = await rooms.getParticipant(room, identity);
  for (const track of participant.tracks) {
    if (track.type === 0 && track.muted === false) {
      await rooms.mutePublishedTrack(room, identity, track.sid, true);
    }
  }
}

/* ── حضور ────────────────────────────────────────────────────────────── */

app.get("/api/v1/sessions/:sid/attendance", async (req, reply) => {
  // دو مسیر مجاز: توکن نشست مدرس/دستیار، یا توکن کوتاه‌عمر سرویس که آکادمی
  // پس از بررسی دسترسی `attendance.view` صادر می‌کند (گزارش داخل پنل آکادمی).
  const token = bearerToken(req);
  const claims = await sessionFor(req);
  const service = claims || !token ? null : await verifyServiceToken(token);
  if (!claims && !service) return reply.code(401).send({ error: "unauthorized" });
  if (claims && !canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });

  const sid = claims?.sid ?? service!.sid;
  const { sid: pathSid } = req.params as { sid?: string };
  if (pathSid && pathSid !== sid) return reply.code(401).send({ error: "unauthorized" });
  if (service && service.scope !== "attendance" && service.scope !== "attendance-run") {
    return reply.code(403).send({ error: "not_allowed" });
  }

  const reportRun = await pool.query<{ id: string; status: string }>(
    `select id, status from class_sessions where external_class_id = $2
      and (case when $3 then coalesce(logical_session_id, external_session_id) else external_session_id end) = $1
      order by created_at desc limit 1`,
    [sid, claims?.cid ?? service!.cid, service?.scope === "attendance"],
  );
  const report = reportRun.rows[0];
  if (!report) return reply.code(404).send({ error: "unknown_session" });
  if (report.status !== "ended") return reply.code(409).send({ error: "attendance_pending" });
  const sessionId = report.id;

  const { rows } = await pool.query<{
    user_id: string;
    display_name: string;
    role: string;
    seconds: string;
    first_join: Date | null;
    last_leave: Date | null;
  }>(
    `select p.user_id,
            u.display_name,
            max(p.role) as role,
            coalesce(sum(extract(epoch from (coalesce(i.left_at, cs.ended_at, now()) - i.joined_at))), 0)::text as seconds,
            min(i.joined_at) as first_join,
            max(i.left_at) as last_leave
       from session_participants p
       join external_users u on u.id = p.user_id
       join class_sessions cs on cs.id = p.session_id
       left join attendance_intervals i on i.participant_id = p.id
      where p.session_id = $1
      group by p.user_id, u.display_name
      order by min(i.joined_at) asc nulls last`,
    [sessionId],
  );

  const { rows: sessionRows } = await pool.query<{
    started_at: Date | null;
    ended_at: Date | null;
    scheduled_start: Date | null;
  }>(
    "select started_at, ended_at, scheduled_start from class_sessions where id = $1",
    [sessionId],
  );

  const startedAt =
    sessionRows[0]?.started_at ?? sessionRows[0]?.scheduled_start ?? null;
  const endedAt = sessionRows[0]?.ended_at ?? null;
  const sessionSeconds = startedAt
    ? Math.max(0, Math.round(((endedAt ?? new Date()).getTime() - startedAt.getTime()) / 1000))
    : 0;

  const participants = rows.map((row) => {
    const seconds = Number(row.seconds);
    const firstJoin = row.first_join;
    const lateBySeconds =
      startedAt && firstJoin
        ? Math.max(0, Math.round((firstJoin.getTime() - startedAt.getTime()) / 1000))
        : null;
    const suggested =
      sessionSeconds === 0 || seconds === 0
        ? "absent"
        : seconds >= sessionSeconds * 0.5
          ? lateBySeconds !== null && lateBySeconds > 600
            ? "late"
            : "present"
          : "partial";
    return {
      userId: row.user_id,
      name: row.display_name,
      role: row.role,
      seconds,
      firstJoin: firstJoin?.toISOString() ?? null,
      lastLeave: row.last_leave?.toISOString() ?? null,
      lateBySeconds,
      suggested,
    };
  });

  return reply.send({
    session: {
      startedAt: startedAt?.toISOString() ?? null,
      endedAt: endedAt?.toISOString() ?? null,
      seconds: sessionSeconds,
    },
    participants,
  });
});

app.get("/api/v1/classes/:cid/live", async (req, reply) => {
  const token = bearerToken(req);
  const service = token ? await verifyServiceToken(token) : null;
  const { cid } = req.params as { cid: string };
  if (!service || service.scope !== "live" || service.cid !== cid) {
    return reply.code(401).send({ error: "unauthorized" });
  }
  const { rows } = await pool.query<{ external_session_id: string; title: string | null; started_at: Date | null }>(
    `select coalesce(logical_session_id, external_session_id) as external_session_id, title, started_at from class_sessions
      where external_class_id = $1 and status = 'live' and ended_at is null
      order by started_at desc nulls last limit 1`,
    [cid],
  );
  const session = rows[0];
  return reply.send({
    live: Boolean(session),
    session: session ? { id: session.external_session_id, title: session.title, startedAt: session.started_at?.toISOString() ?? null } : null,
  });
});

app.post("/api/v1/live-overview", async (req, reply) => {
  const token = bearerToken(req);
  const service = token ? await verifyServiceToken(token) : null;
  if (!service || service.scope !== "live-overview") return reply.code(401).send({ error: "unauthorized" });
  const body = req.body as { classIds?: unknown; managedIds?: unknown } | null;
  if (!Array.isArray(body?.classIds) || !Array.isArray(body?.managedIds) ||
      body.classIds.length > 1000 || body.managedIds.length > 1000 ||
      [...body.classIds, ...body.managedIds].some((id) => typeof id !== "string" || id.length > 220)) {
    return reply.code(400).send({ error: "invalid_classes" });
  }
  const { rows } = await pool.query<{ class_id: string; id: string; title: string; status: string }>(
    `select distinct on (external_class_id) external_class_id as class_id,
            coalesce(logical_session_id, external_session_id) as id, title, status
       from class_sessions s
      where (s.external_class_id = any($1::text[]) and status = 'live' or s.external_class_id = any($3::text[]))
        and not exists (select 1 from classroom_global_bans where user_id = $2)
        and not exists (select 1 from class_bans b where b.user_id = $2 and b.external_class_id = s.external_class_id)
      order by external_class_id, (status = 'live') desc, started_at desc nulls last, created_at desc`,
    [body.classIds, service.viewerId, body.managedIds],
  );
  return reply.send({ sessions: rows.map((row) => ({ classId: row.class_id, id: row.id, title: row.title, status: row.status })) });
});

app.route({ method: ["GET", "POST", "DELETE"], url: "/api/v1/global-bans", handler: async (req, reply) => {
  const token = bearerToken(req);
  const service = token ? await verifyServiceToken(token) : null;
  if (!service || service.scope !== "global-bans") return reply.code(401).send({ error: "unauthorized" });
  if (req.method === "GET") {
    const { rows } = await pool.query(
      `select user_id as "userId", display_name as name, reason, created_at as "createdAt"
         from classroom_global_bans order by created_at desc`,
    );
    return reply.send({ bans: rows });
  }
  const body = req.body as { userId?: unknown; name?: unknown; reason?: unknown } | null;
  if (typeof body?.userId !== "string" || !body.userId || body.userId === service.viewerId) {
    return reply.code(400).send({ error: "invalid_user" });
  }
  if (req.method === "DELETE") {
    await pool.query("delete from classroom_global_bans where user_id = $1", [body.userId]);
    return reply.send({ unbanned: true });
  }
  if (typeof body.name !== "string" || !body.name.trim()) return reply.code(400).send({ error: "invalid_name" });
  await pool.query(
    `insert into classroom_global_bans (user_id, display_name, banned_by, reason)
     values ($1, $2, $3, $4) on conflict (user_id) do update set reason = excluded.reason`,
    [body.userId, body.name.slice(0, 191), service.viewerId, typeof body.reason === "string" ? body.reason.slice(0, 500) : null],
  );
  const { rows } = await pool.query<{ identity: string; livekit_room: string }>(
    `select p.identity, s.livekit_room from session_participants p join class_sessions s on s.id = p.session_id
      where p.user_id = $1 and s.status = 'live'`,
    [body.userId],
  );
  const removals = await Promise.allSettled(rows.map(({ identity, livekit_room }) => rooms.removeParticipant(livekit_room, identity)));
  const pending = removals.flatMap((result, index) => result.status === "rejected" ? [rows[index].livekit_room] : []);
  if (pending.length) req.log.warn({ rooms: [...new Set(pending)] }, "some global ban removals were not acknowledged");
  return reply.send({ banned: true, removalPending: pending.length > 0 });
} });

app.get("/api/v1/classes/:cid/moderation", async (req, reply) => {
  const token = bearerToken(req);
  const service = token ? await verifyServiceToken(token) : null;
  const { cid } = req.params as { cid: string };
  if (!service || service.scope !== "moderation" || service.cid !== cid) {
    return reply.code(401).send({ error: "unauthorized" });
  }
  const { rows: sessions } = await pool.query<{
    external_session_id: string; title: string | null; status: string;
    started_at: Date | null; ended_at: Date | null; scheduled_start: Date | null;
  }>(
    `select external_session_id, title, status, started_at, ended_at, scheduled_start
       from class_sessions where external_class_id = $1
      order by coalesce(ended_at, started_at, scheduled_start) desc nulls last`,
    [cid],
  );
  const { rows: events } = await pool.query<{
    external_session_id: string | null; session_title: string | null;
    actor_name: string; target_name: string; action: string; created_at: Date;
  }>(
    `select cs.external_session_id, cs.title as session_title,
            coalesce(a.display_name, e.actor_id) as actor_name,
            coalesce(t.display_name, e.target_id) as target_name,
            e.action, e.created_at
       from classroom_moderation_events e
       left join class_sessions cs on cs.id = e.session_id
       left join external_users a on a.id = e.actor_id
       left join external_users t on t.id = e.target_id
      where e.external_class_id = $1
      order by e.created_at desc`,
    [cid],
  );
  const { rows: bans } = await pool.query<{ user_id: string; display_name: string; reason: string | null; created_at: Date }>(
    `select b.user_id, coalesce(u.display_name, b.user_id) as display_name, b.reason, b.created_at
       from class_bans b left join external_users u on u.id = b.user_id
      where b.external_class_id = $1 order by b.created_at desc`,
    [cid],
  );
  return reply.send({
    sessions: sessions.map((session) => ({
      id: session.external_session_id, title: session.title, status: session.status,
      startedAt: session.started_at?.toISOString() ?? null,
      endedAt: session.ended_at?.toISOString() ?? null,
      scheduledStart: session.scheduled_start?.toISOString() ?? null,
    })),
    events: events.map((event) => ({
      sessionId: event.external_session_id, sessionTitle: event.session_title,
      actorName: event.actor_name, targetName: event.target_name,
      action: event.action, createdAt: event.created_at.toISOString(),
    })),
    bans: bans.map((ban) => ({ userId: ban.user_id, name: ban.display_name, reason: ban.reason, createdAt: ban.created_at.toISOString() })),
  });
});

/* ── WebhookLiveKit: حضور و چرخهٔ عمر اتاق ───────────────────────────── */

app.post("/api/webhooks/livekit", async (req, reply) => {
  let event;
  try {
    // LiveKit امضای خام JWT را در هدر Authorization می‌فرستد؛ اگر جایی
    // پیشوند Bearer اضافه شد، همان امضا پس از حذف پیشوند معتبر می‌ماند.
    const authorization = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    event = await webhooks.receive(
      typeof req.body === "string" ? req.body : "",
      authorization,
    );
  } catch {
    return reply.code(401).send({ error: "invalid_signature" });
  }

  const eventId = event.id;
  if (eventId) {
    const { rowCount } = await pool.query(
      `insert into webhook_events (event_id) values ($1)
       on conflict (event_id) do nothing`,
      [eventId],
    );
    if (rowCount === 0) return reply.send({ ok: true, duplicate: true });
  }

  const room = event.room?.name;
  const identity = event.participant?.identity;
  const connectionKey = event.participant?.sid ? `livekit:${event.participant.sid}` : null;

  if (!room) return reply.send({ ok: true, ignored: true });

  const { rows } = await pool.query<{ id: string; external_class_id: string; status: string }>(
    "select id, external_class_id, status from class_sessions where livekit_room = $1",
    [room],
  );
  const sessionId = rows[0]?.id;
  if (!sessionId) return reply.send({ ok: true, ignored: true });

  if (event.event === "participant_joined" && identity) {
    const userId = userIdFromIdentity(identity);
    const blocked = await pool.query(
      `select 1 from class_bans where external_class_id = $1 and user_id = $2
        union all select 1 from classroom_global_bans where user_id = $2 limit 1`,
      [rows[0].external_class_id, userId],
    );
    if (blocked.rowCount || rows[0].status === "ended") {
      await rooms.removeParticipant(room, identity).catch((error) => {
        req.log.warn({ error, identity }, "banned participant removal failed");
      });
      return reply.send({ ok: true, banned: true });
    }
  }

  try {
    if (event.event === "room_started") {
      await pool.query(
        `update class_sessions
            set status = case when status = 'ended' then status else 'live' end,
                started_at = coalesce(started_at, now())
          where id = $1`,
        [sessionId],
      );
    } else if (event.event === "room_finished") {
      await finalizeRun(sessionId);
    } else if (event.event === "participant_joined" && identity) {
      const { rows: participantRows } = await pool.query<{ id: string }>(
        `insert into session_participants (session_id, user_id, identity, role, first_joined_at)
         values ($1, $2, $3, 'student', now())
         on conflict (session_id, identity) do update
           set first_joined_at = coalesce(session_participants.first_joined_at, now())
         returning id`,
        [sessionId, identity.split(":").slice(0, -1).join(":") || identity, identity],
      );
      const participantId = participantRows[0]?.id;
      if (participantId) {
        await pool.query(
          `insert into attendance_intervals (participant_id, joined_at, source, event_id)
           select $1, now(), 'livekit', $3 from class_sessions where id = $2 and status = 'live' for share
           on conflict (event_id) do nothing`,
          [participantId, sessionId, connectionKey],
        );
      }
    } else if (event.event === "participant_left" && identity) {
      const { rows: participantRows } = await pool.query<{ id: string }>(
        "select id from session_participants where session_id = $1 and identity = $2",
        [sessionId, identity],
      );
      const participantId = participantRows[0]?.id;
      if (participantId) {
        await pool.query(
          `update attendance_intervals set left_at = now()
            where id = (
              select id from attendance_intervals
               where participant_id = $1 and left_at is null and (event_id = $2 or event_id is null)
               order by event_id is not null desc, joined_at desc limit 1
            )`,
          [participantId, connectionKey],
        );
        await pool.query(
          "update session_participants set last_left_at = now() where id = $1",
          [participantId],
        );
      }
    }
  } catch (error) {
    req.log.error({ error, event: event.event }, "webhook handling failed");
    if (eventId) await pool.query("delete from webhook_events where event_id = $1", [eventId]).catch(() => undefined);
    return reply.code(500).send({ error: "webhook_failed" });
  }

  return reply.send({ ok: true });
});

registerGroups(app, sessionFor, canModerate, async (claims, groupId) => {
  let destinationIdentities: string[] | undefined;
  if (groupId) {
    const { rows } = await pool.query<{ identity: string }>(
      `select p.identity from session_participants p join class_sessions s on s.id = p.session_id
       where s.external_session_id = $1 and (p.role in ('teacher', 'assistant') or exists (
         select 1 from classroom_group_members m where m.session_id = s.id and m.group_id = $2 and m.user_id = p.user_id
       ))`, [claims.sid, groupId],
    );
    if (!rows.length) return;
    destinationIdentities = rows.map((row) => row.identity);
  }
  await rooms.sendData(roomNameFor(claims.sid), new TextEncoder().encode(groupId ?? ""), DataPacket_Kind.RELIABLE, {
    topic: "class-groups", destinationIdentities,
  });
});

registerPolls(app, sessionFor, canModerate, async (claims, staffOnly) => {
  let destinationIdentities: string[] | undefined;
  if (staffOnly) {
    const { rows } = await pool.query<{ identity: string }>(
      `select p.identity from session_participants p join class_sessions s on s.id = p.session_id
       where s.external_session_id = $1 and s.external_class_id = $2 and p.role in ('teacher', 'assistant')`,
      [claims.sid, claims.cid],
    );
    if (!rows.length) return;
    destinationIdentities = rows.map((row) => row.identity);
  }
  await rooms.sendData(roomNameFor(claims.sid), new Uint8Array([1]), DataPacket_Kind.RELIABLE, { topic: "polls", destinationIdentities });
});

registerPresentation(app, sessionFor, (claims, change) => rooms.sendData(
  roomNameFor(claims.sid),
  new TextEncoder().encode(JSON.stringify({ type: "presentation", change })),
  DataPacket_Kind.RELIABLE,
  { topic: "presentation" },
), canModerate);
registerRecordings(app, sessionFor, bearerToken, (claims) => rooms.sendData(
  roomNameFor(claims.sid), new Uint8Array([1]), DataPacket_Kind.RELIABLE, { topic: "recording" },
));

app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "not_found" }));

app.setErrorHandler((error, req, reply) => {
  req.log.error({ error }, "unhandled error");
  reply.code(500).send({ error: "internal" });
});

const shutdown = async (signal: string) => {
  app.log.info({ signal }, "shutting down");
  await app.close();
  await pool.end();
  process.exit(0);
};

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

await app.listen({ host: config.host, port: config.port });
const recordingsTimer = setInterval(() => void processRecordings(app), 12000);
recordingsTimer.unref();
