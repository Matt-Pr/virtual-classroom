import type { PoolClient } from "pg";
import { pool } from "./db.js";

export type InkStroke = { surface: string; id: string; points: [number, number][]; color: string; width: number; seq: string; element?: object | null };

export async function inkHistory(session: string, scope: string, db: PoolClient | typeof pool = pool) {
  const { rows: [state] } = await db.query<{ undo: boolean; redo: boolean }>(
    `select count(*) filter (where undone_at is null) > 0 as undo,
            count(*) filter (where undone_at is not null) > 0 as redo
       from presentation_ink_history where session_id = $1 and scope = $2`,
    [session, scope],
  );
  return state;
}

export async function rememberInk(client: PoolClient, session: string, scope: string, revision: number, adds: boolean,
  strokes: InkStroke[], gesture: string | null, previous?: InkStroke) {
  if (!strokes.length) return;
  await client.query("delete from presentation_ink_history where session_id = $1 and scope = $2 and undone_at is not null", [session, scope]);
  const payload = JSON.stringify(strokes);
  if (gesture) {
    const joined = await client.query(
      `update presentation_ink_history set strokes = strokes || $4::jsonb
       where session_id = $1 and scope = $2 and gesture = $3 and adds_ink = $5 and revision = (
         select max(revision) from presentation_ink_history where session_id = $1 and scope = $2
       )`, [session, scope, gesture, payload, adds],
    );
    if (joined.rowCount) return;
  }
  await client.query(
    "insert into presentation_ink_history(session_id,scope,revision,adds_ink,strokes,gesture,previous_strokes) values ($1,$2,$3,$4,$5,$6,$7)",
    [session, scope, revision, adds, payload, gesture, previous ? JSON.stringify([previous]) : null],
  );
  await client.query(
    `delete from presentation_ink_history where session_id = $1 and scope = $2 and revision in (
       select revision from presentation_ink_history where session_id = $1 and scope = $2 order by revision desc offset 50
     )`, [session, scope],
  );
}

export async function stepInk(client: PoolClient, session: string, scope: string, revision: number, undo: boolean) {
  const { rows: [change] } = await client.query<{ revision: number; adds_ink: boolean; strokes: InkStroke[]; previous_strokes: InkStroke[] | null }>(
    `select revision, adds_ink, strokes, previous_strokes from presentation_ink_history
     where session_id = $1 and scope = $2 and (undone_at is null) = $3
     order by undone_at desc nulls last, revision desc limit 1`, [session, scope, undo],
  );
  if (!change) return false;

  const records = "jsonb_to_recordset($2::jsonb) as s(surface text,id uuid,points jsonb,color text,width smallint,seq bigint,element jsonb)";
  const args = [session, JSON.stringify((undo && change.previous_strokes) || change.strokes)];
  if (change.previous_strokes || undo !== change.adds_ink) {
    await client.query(
      `insert into presentation_strokes(session_id,surface,id,points,color,width,seq,element) overriding system value
       select $1,s.surface,s.id,s.points,s.color,s.width,s.seq,s.element from ${records}
       on conflict (session_id,surface,id) do update set element = excluded.element, color = excluded.color, width = excluded.width`, args,
    );
  } else {
    await client.query(
      `delete from presentation_strokes p using ${records}
       where p.session_id = $1 and p.surface = s.surface and p.id = s.id`, args,
    );
  }
  await client.query(
    "update presentation_ink_history set undone_at = $4 where session_id = $1 and scope = $2 and revision = $3",
    [session, scope, change.revision, undo ? revision : null],
  );
  return true;
}
