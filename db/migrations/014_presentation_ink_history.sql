create table if not exists presentation_ink_history (
    session_id uuid not null references class_sessions(id) on delete cascade,
    scope text not null,
    revision integer not null,
    gesture uuid,
    undone_at integer,
    adds_ink boolean not null,
    strokes jsonb not null,
    primary key (session_id, scope, revision)
);
