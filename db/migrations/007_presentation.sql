begin;

create table if not exists presentation_assets (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references class_sessions(id) on delete cascade,
    name text not null,
    mime text not null check (mime in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')),
    content bytea not null,
    created_at timestamptz not null default now(),
    unique (session_id, id)
);
create index if not exists presentation_assets_session_idx on presentation_assets(session_id, created_at);

create table if not exists presentation_state (
    session_id uuid primary key references class_sessions(id) on delete cascade,
    mode text not null default 'hidden' check (mode in ('hidden', 'board', 'document')),
    asset_id uuid,
    page integer not null default 1 check (page between 1 and 250),
    revision integer not null default 0,
    foreign key (session_id, asset_id) references presentation_assets(session_id, id)
);

create table if not exists presentation_strokes (
    session_id uuid not null references class_sessions(id) on delete cascade,
    surface text not null,
    id uuid not null,
    points jsonb not null,
    color text not null,
    width smallint not null,
    seq bigint generated always as identity,
    primary key (session_id, surface, id)
);
create index if not exists presentation_strokes_surface_idx on presentation_strokes(session_id, surface, seq);

commit;
