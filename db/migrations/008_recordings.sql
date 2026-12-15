begin;
create table if not exists classroom_recordings (
    id uuid primary key default gen_random_uuid(),
    session_id uuid not null references class_sessions(id) on delete cascade,
    class_id text not null,
    owner_id text not null,
    owner_identity text not null,
    title text,
    status text not null default 'recording'
        check (status in ('recording','queued','processing','ready','failed')),
    source_mime text not null,
    started_at timestamptz not null default clock_timestamp(),
    received_at timestamptz not null default clock_timestamp(),
    stopped_at timestamptz,
    process_after timestamptz,
    audio bytea
);
create unique index if not exists classroom_recordings_one_live
    on classroom_recordings(session_id) where status = 'recording';
create index if not exists classroom_recordings_class
    on classroom_recordings(class_id, started_at desc);
create index if not exists classroom_recordings_queue
    on classroom_recordings(process_after) where status in ('queued','processing');

create table if not exists classroom_recording_chunks (
    recording_id uuid not null references classroom_recordings(id) on delete cascade,
    seq integer not null check (seq between 0 and 4000),
    data bytea not null,
    primary key (recording_id, seq)
);
create table if not exists classroom_recording_assets (
    recording_id uuid not null references classroom_recordings(id) on delete cascade,
    asset_id uuid not null,
    mime text not null,
    content bytea not null,
    primary key (recording_id, asset_id)
);
create table if not exists classroom_recording_events (
    seq bigint generated always as identity primary key,
    recording_id uuid not null references classroom_recordings(id) on delete cascade,
    at_ms integer not null,
    payload jsonb not null
);
create index if not exists classroom_recording_events_timeline
    on classroom_recording_events(recording_id, at_ms, seq);
commit;
