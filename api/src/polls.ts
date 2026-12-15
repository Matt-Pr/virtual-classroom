import type { FastifyInstance, FastifyRequest } from "fastify";
import type { SessionClaims } from "./session-token.js";
import { pool } from "./db.js";

type Auth = (request: FastifyRequest) => Promise<SessionClaims | null>;
type Poll = { id: string; question: string; options: string[]; correct_option: number | null; closed_at: Date | null;
  selected: number | null; totals: Record<string, number> | null };
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const route = "/api/v1/sessions/:sid/polls";

export function registerPolls(app: FastifyInstance, authenticate: Auth, canModerate: (claims: SessionClaims) => boolean, announce: (claims: SessionClaims, staffOnly?: boolean) => Promise<unknown>) {
  app.get(route, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims) return reply.code(403).send({ error: "not_allowed" });
    const { rows } = await pool.query<Poll>(
      `with recent as (
         select p.* from classroom_polls p join class_sessions s on s.id = p.session_id
          where s.external_session_id = $1 and s.external_class_id = $3 order by p.created_at desc, p.id limit 50
       )
       select p.id, p.question, p.options, p.correct_option, p.closed_at, mine.answer as selected,
         case when p.closed_at is not null or $4::boolean then coalesce((
           select jsonb_object_agg(t.answer, t.votes) from (
             select answer, count(*)::int as votes from classroom_poll_votes where poll_id = p.id group by answer
           ) t
         ), '{}'::jsonb) end as totals
       from recent p left join classroom_poll_votes mine on mine.poll_id = p.id and mine.user_id = $2
       order by p.created_at desc, p.id`, [claims.sid, claims.userId, claims.cid, canModerate(claims)],
    );
    return reply.header("Cache-Control", "private, no-store").send({ polls: rows.map((poll) => ({
      id: poll.id, question: poll.question, options: poll.options, selected: poll.selected,
      kind: poll.correct_option === null ? "poll" : "quiz", open: !poll.closed_at,
      ...(poll.totals ? {
        ...(poll.correct_option === null ? {} : { correct: poll.correct_option }),
        counts: poll.options.map((_, index) => poll.totals?.[index] ?? 0),
      } : {}),
    })) });
  });

  app.post(route, async (req, reply) => {
    const claims = await authenticate(req);
    if (!claims || !canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });
    const { question, options, correct, kind } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof question !== "string" || !question.trim() || question.trim().length > 300 ||
        !Array.isArray(options) || options.length < 2 || options.length > 6 ||
        options.some((value) => typeof value !== "string" || !value.trim() || value.trim().length > 120) ||
        new Set(options.map((value: string) => value.trim())).size !== options.length ||
        (kind === "poll" ? correct != null : kind !== "quiz" || typeof correct !== "number" || !Number.isInteger(correct) || correct < 0 || correct >= options.length)) {
      return reply.code(400).send({ error: "invalid_question" });
    }
    const saved = await pool.query(
      `insert into classroom_polls (session_id, question, options, correct_option)
       select id, $2, $3, $4 from class_sessions where external_session_id = $1 and status = 'live'
       on conflict do nothing returning id`, [claims.sid, question.trim(), options.map((value: string) => value.trim()), kind === "quiz" ? correct : null],
    );
    if (!saved.rowCount) return reply.code(409).send({ error: "poll_already_open" });
    await announce(claims).catch(() => undefined);
    return reply.code(201).send({ id: saved.rows[0].id });
  });

  app.post(`${route}/:id/vote`, async (req, reply) => {
    const claims = await authenticate(req);
    const { id } = req.params as { id: string };
    const { answer } = (req.body ?? {}) as Record<string, unknown>;
    if (!claims || claims.role === "observer") return reply.code(403).send({ error: "not_allowed" });
    if (!uuid.test(id) || typeof answer !== "number" || !Number.isInteger(answer) || answer < 0 || answer > 5) return reply.code(400).send({ error: "invalid_vote" });
    const saved = await pool.query(
      `with open_poll as (
         select p.id from classroom_polls p join class_sessions s on s.id = p.session_id
         where p.id = $1 and s.external_session_id = $2 and s.status = 'live'
           and p.closed_at is null and $3 < cardinality(p.options) for update of p
       )
       insert into classroom_poll_votes(poll_id,user_id,voter_name,answer)
       select id, $4, $5, $3 from open_poll on conflict do nothing returning poll_id`, [id, claims.sid, answer, claims.userId, claims.name],
    );
    if (!saved.rowCount) return reply.code(409).send({ error: "vote_unavailable" });
    void announce(claims, true).catch(() => undefined);
    return reply.send({ saved: true });
  });

  app.delete(`${route}/:id`, async (req, reply) => {
    const claims = await authenticate(req);
    const { id } = req.params as { id: string };
    if (!claims || !canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });
    if (!uuid.test(id)) return reply.code(400).send({ error: "invalid_question" });
    await pool.query(
      `delete from classroom_polls p using class_sessions s
       where p.session_id = s.id and p.id = $1 and s.external_session_id = $2 and s.external_class_id = $3 and s.status = 'live'`,
      [id, claims.sid, claims.cid],
    );
    await announce(claims).catch(() => undefined);
    return reply.send({ deleted: true });
  });

  app.post(`${route}/:id/close`, async (req, reply) => {
    const claims = await authenticate(req);
    const { id } = req.params as { id: string };
    if (!claims || !canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });
    if (!uuid.test(id)) return reply.code(400).send({ error: "invalid_question" });
    const saved = await pool.query(
      `update classroom_polls p set closed_at = clock_timestamp() from class_sessions s
       where p.session_id = s.id and s.external_session_id = $1 and p.id = $2 and p.closed_at is null returning p.id`, [claims.sid, id],
    );
    if (!saved.rowCount) return reply.code(409).send({ error: "vote_unavailable" });
    await announce(claims).catch(() => undefined);
    return reply.send({ saved: true });
  });

  app.get(`${route}/:id/names`, async (req, reply) => {
    const claims = await authenticate(req);
    const { id } = req.params as { id: string };
    if (!claims || !canModerate(claims)) return reply.code(403).send({ error: "not_allowed" });
    if (!uuid.test(id)) return reply.code(400).send({ error: "invalid_question" });
    const { rows: [poll] } = await pool.query(
      `select coalesce((
        select jsonb_agg(jsonb_build_object('id', v.user_id, 'name', v.voter_name, 'answer', v.answer)
          order by v.voter_name, v.user_id)
        from classroom_poll_votes v where v.poll_id = p.id
      ), '[]'::jsonb) as voters
      from classroom_polls p join class_sessions s on s.id = p.session_id
      where s.external_session_id = $1 and p.id = $2 and s.external_class_id = $3`, [claims.sid, id, claims.cid],
    );
    if (!poll) return reply.code(404).send({ error: "poll_missing" });
    return reply.header("Cache-Control", "private, no-store").send({ voters: poll.voters });
  });
}
