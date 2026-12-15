import { randomInt } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
import { pool } from "./db.js";
import type { SessionClaims } from "./session-token.js";

const route = "/api/v1/sessions/:sid/groups";
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const previousSession = `
  select prior.id from class_sessions prior join class_sessions current_run on current_run.id = $1
  where prior.external_class_id = current_run.external_class_id and prior.id <> current_run.id
    and prior.status = 'ended' and prior.created_at < current_run.created_at
    and exists (select 1 from classroom_groups g where g.session_id = prior.id)
  order by prior.created_at desc, prior.id desc limit 1`;

type Auth = (request: FastifyRequest) => Promise<SessionClaims | null>;
type Staff = (claims: SessionClaims) => boolean;
type Announce = (claims: SessionClaims, groupId?: string) => Promise<unknown>;
type Group = { id: string; name: string; color: number };

async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally { client.release(); }
}

function validMembers(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 200 && value.every((id) => typeof id === "string" && id.length > 0 && id.length <= 191);
}

export function registerGroups(app: FastifyInstance, authenticate: Auth, isStaff: Staff, announce: Announce) {
  app.get(route, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims) return reply.code(403).send({ error: "not_allowed" });
    const { rows: [session] } = await pool.query<{ id: string }>("select id from class_sessions where external_session_id = $1", [claims.sid]);
    if (!session) return reply.code(404).send({ error: "not_found" });
    const staff = isStaff(claims);
    const [groups, members, previous] = await Promise.all([
      pool.query<Group>("select id, name, color from classroom_groups where session_id = $1 order by name, id", [session.id]),
      pool.query(`select m.user_id as "userId", m.group_id as "groupId", u.display_name as name
         from classroom_group_members m join external_users u on u.id = m.user_id
         where m.session_id = $1 and ($2 or exists (
           select 1 from session_participants p where p.session_id = m.session_id and p.user_id = m.user_id
         ))`, [session.id, staff]),
      staff ? pool.query(previousSession, [session.id]) : Promise.resolve({ rowCount: 0 }),
    ]);
    return reply.send({ groups: groups.rows, members: members.rows, canCopy: staff && !groups.rowCount && Boolean(previous.rowCount) });
  });

  app.post(route, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims || !isStaff(claims)) return reply.code(403).send({ error: "not_allowed" });
    const { action, id, name, color, members } = (req.body ?? {}) as Record<string, unknown>;
    if (action !== "copy" && action !== "balance" && action !== "save" && action !== "delete") return reply.code(400).send({ error: "invalid_group" });
    if (action === "delete" && (typeof id !== "string" || !uuid.test(id))) return reply.code(400).send({ error: "invalid_group" });
    if (action === "save" && (
      (id != null && (typeof id !== "string" || !uuid.test(id))) ||
      typeof name !== "string" || !name.trim() || name.trim().length > 55 ||
      typeof color !== "number" || !Number.isInteger(color) || color < 0 || color > 7
    )) return reply.code(400).send({ error: "invalid_group" });
    if ((action === "save" || action === "balance") && !validMembers(members)) return reply.code(400).send({ error: "invalid_group" });
    const ids = validMembers(members) ? [...new Set(members)] : [];
    const error = await transaction(async (client) => {
      const { rows: [run] } = await client.query<{ id: string }>(
        "select id from class_sessions where external_session_id = $1 and status = 'live' for update", [claims.sid],
      );
      if (!run) return "class_ended";
      if (action === "delete") {
        await client.query("delete from classroom_groups where session_id = $1 and id = $2", [run.id, id]);
        return null;
      }
      const { rows: groups } = await client.query<Group>(
        "select id, name, color from classroom_groups where session_id = $1 order by name, id", [run.id],
      );
      if (action === "copy") {
        if (groups.length) return "groups_exist";
        const { rows: [previous] } = await client.query<{ id: string }>(previousSession, [run.id]);
        if (!previous) return "no_previous_groups";
        await client.query(
          `with copied as (
             insert into classroom_groups (session_id, name, color)
             select $1, name, color from classroom_groups where session_id = $2 returning id, name
           )
           insert into classroom_group_members (session_id, group_id, user_id)
           select $1, copied.id, m.user_id from copied
           join classroom_groups old on old.session_id = $2 and old.name = copied.name
           join classroom_group_members m on m.group_id = old.id`, [run.id, previous.id],
        );
        return null;
      }

      const { rows: eligible } = await client.query<{ user_id: string }>(
        `select distinct user_id from session_participants where session_id = $1 and role = 'student' and user_id = any($2::text[])
         union select user_id from classroom_group_members where session_id = $1 and user_id = any($2::text[])`, [run.id, ids],
      );
      if (eligible.length !== ids.length) return "invalid_members";
      if (action === "balance") {
        if (!groups.length) return "invalid_group";
        const { rows: assigned } = await client.query<{ user_id: string; group_id: string }>(
          "select user_id, group_id from classroom_group_members where session_id = $1", [run.id],
        );
        const assignedIds = new Set(assigned.map((member) => member.user_id));
        const sizes = new Map(groups.map((group) => [group.id, 0]));
        for (const member of assigned) sizes.set(member.group_id, (sizes.get(member.group_id) ?? 0) + 1);
        const unassigned = ids.filter((userId) => !assignedIds.has(userId));
        const targets: string[] = [];
        for (let i = unassigned.length - 1; i > 0; i--) {
          const j = randomInt(i + 1);
          [unassigned[i], unassigned[j]] = [unassigned[j], unassigned[i]];
        }
        for (const _ of unassigned) {
          const group = groups.reduce((a, b) => sizes.get(a.id)! <= sizes.get(b.id)! ? a : b);
          targets.push(group.id);
          sizes.set(group.id, sizes.get(group.id)! + 1);
        }
        await client.query(
          "insert into classroom_group_members (session_id,user_id,group_id) select $1,user_id,group_id from unnest($2::text[], $3::uuid[]) as pair(user_id,group_id)",
          [run.id, unassigned, targets],
        );
        return null;
      }
      const label = (name as string).trim();
      if (groups.some((group) => group.name === label && group.id !== id)) return "name_taken";
      if (id && !groups.some((group) => group.id === id)) return "invalid_group";
      if (!id && groups.length >= 12) return "group_limit";
      const { rows: [group] } = id
        ? await client.query<{ id: string }>("update classroom_groups set name = $2, color = $3 where id = $1 returning id", [id, label, color])
        : await client.query<{ id: string }>("insert into classroom_groups(session_id,name,color) values ($1,$2,$3) returning id", [run.id, label, color]);
      await client.query("delete from classroom_group_members where session_id = $1 and group_id = $2 and not (user_id = any($3::text[]))", [run.id, group.id, ids]);
      await client.query(
        `insert into classroom_group_members(session_id,group_id,user_id) select $1,$2,unnest($3::text[])
         on conflict (session_id,user_id) do update set group_id = excluded.group_id`, [run.id, group.id, ids],
      );
      return null;
    });
    if (error) return reply.code(409).send({ error });
    await announce(claims).catch(() => undefined);
    return reply.send({ saved: true });
  });

  app.route({ method: ["GET", "POST"], url: `${route}/:id/messages`, handler: async (req, reply) => {
    const claims = await authenticate(req);
    const { id } = req.params as { id: string };
    if (!claims || !uuid.test(id)) return reply.code(403).send({ error: "not_allowed" });
    const staff = isStaff(claims);
    const sending = req.method === "POST";
    const raw = (req.body as { body?: unknown } | null)?.body;
    const body = typeof raw === "string" ? raw.trim() : "";
    if (sending && (!body || body.length > 2000)) return reply.code(400).send({ error: "invalid_message" });
    const result = await transaction(async (client) => {
      const { rows: [run] } = await client.query<{ id: string }>(
        "select id from class_sessions where external_session_id = $1 and status = 'live' for share", [claims.sid],
      );
      if (!run) return null;
      const allowed = await client.query(
        `select 1 from classroom_groups g where g.id = $1 and g.session_id = $2 and ($4 or exists (
          select 1 from classroom_group_members m where m.group_id = g.id and m.user_id = $3
        )) and ($4 or not $5 or coalesce((select allow_chat from student_permissions where session_id = $2 and user_id = $3), true))`,
        [id, run.id, claims.userId, staff, sending],
      );
      if (!allowed.rowCount) return null;
      if (sending) {
        const { rows: [message] } = await client.query(
          `insert into classroom_group_messages (group_id, user_id, name, staff, body) values ($1,$2,$3,$4,$5)
           returning id, user_id as "userId", name, staff, body, created_at as "createdAt"`, [id, claims.userId, claims.name, staff, body],
        );
        return { message };
      }
      const { rows } = await client.query(
        `select id, user_id as "userId", name, staff, body, created_at as "createdAt" from classroom_group_messages
         where group_id = $1 order by created_at desc, id desc limit 100`, [id],
      );
      return { messages: rows.reverse() };
    });
    if (!result) return reply.code(403).send({ error: "not_allowed" });
    if (sending) await announce(claims, id).catch(() => undefined);
    return reply.code(sending ? 201 : 200).send(result);
  } });
}
