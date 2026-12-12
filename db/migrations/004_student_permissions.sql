create table if not exists student_permissions (
    session_id   uuid not null references class_sessions(id) on delete cascade,
    user_id      text not null,
    allow_audio  boolean not null,
    allow_video  boolean not null,
    allow_screen boolean not null,
    allow_chat   boolean not null,
    updated_by   text not null,
    updated_at   timestamptz not null default now(),
    primary key (session_id, user_id)
);

alter table classroom_moderation_events
  drop constraint if exists classroom_moderation_events_action_check;
alter table classroom_moderation_events
  add constraint classroom_moderation_events_action_check
  check (action in ('removed', 'banned', 'unbanned', 'permissions', 'ended'));
