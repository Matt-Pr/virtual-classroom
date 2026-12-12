create table if not exists class_bans (
    external_class_id text not null,
    user_id           text not null,
    banned_by         text not null,
    reason            text,
    created_at        timestamptz not null default now(),
    primary key (external_class_id, user_id)
);
