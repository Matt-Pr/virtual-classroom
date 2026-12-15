begin;
create table if not exists classroom_groups (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references class_sessions(id) on delete cascade,
  name text not null,
  color integer not null check (color between 0 and 7),
  unique (session_id, id),
  unique (session_id, name)
);
create table if not exists classroom_group_members (
  session_id uuid not null,
  group_id uuid not null,
  user_id text not null references external_users(id),
  primary key (session_id, user_id),
  foreign key (session_id, group_id) references classroom_groups(session_id, id) on delete cascade
);
create table if not exists classroom_group_messages (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references classroom_groups(id) on delete cascade,
  user_id text not null,
  name text not null,
  staff boolean not null,
  body text not null,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists classroom_group_messages_history
  on classroom_group_messages(group_id, created_at desc, id);
commit;
