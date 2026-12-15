begin;
create table if not exists classroom_polls (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references class_sessions(id) on delete cascade,
  question text not null,
  options text[] not null check (cardinality(options) between 2 and 6),
  correct_option integer,
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  check (correct_option is null or correct_option between 0 and cardinality(options) - 1)
);
create unique index if not exists classroom_polls_one_open
  on classroom_polls(session_id) where closed_at is null;
create index if not exists classroom_polls_history
  on classroom_polls(session_id, created_at desc);
create table if not exists classroom_poll_votes (
  poll_id uuid not null references classroom_polls(id) on delete cascade,
  user_id text not null,
  voter_name text not null,
  answer integer not null check (answer between 0 and 5),
  primary key (poll_id, user_id)
);
commit;
