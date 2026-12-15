begin;

alter table class_sessions add column if not exists logical_session_id text;
alter table class_sessions add column if not exists attendance_synced_at timestamptz;
alter table class_sessions add column if not exists attendance_retry_at timestamptz;
create index if not exists class_sessions_logical_idx
    on class_sessions ((coalesce(logical_session_id, external_session_id)), created_at desc);
create index if not exists class_sessions_live_idx
    on class_sessions (external_class_id, started_at desc) where status = 'live';
create index if not exists class_sessions_attendance_queue_idx
    on class_sessions (ended_at)
    where status = 'ended' and attendance_synced_at is null and logical_session_id is not null;
create index if not exists session_participants_user_idx
    on session_participants (user_id, session_id);

create table if not exists classroom_global_bans (
    user_id text primary key,
    display_name text not null,
    banned_by text not null,
    reason text,
    created_at timestamptz not null default now()
);

commit;
