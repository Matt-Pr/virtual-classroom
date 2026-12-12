create table if not exists classroom_moderation_events (
    id                uuid primary key default gen_random_uuid(),
    external_class_id text not null,
    session_id        uuid references class_sessions(id) on delete set null,
    actor_id          text not null,
    target_id         text not null,
    action            text not null check (action in ('removed', 'banned', 'unbanned')),
    created_at        timestamptz not null default now()
);
create index if not exists classroom_moderation_class_idx
    on classroom_moderation_events (external_class_id, created_at desc);
