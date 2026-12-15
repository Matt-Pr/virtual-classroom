begin;

create table if not exists classroom_recording_video (
    id uuid primary key,
    recording_id uuid not null references classroom_recordings(id) on delete cascade,
    kind text not null check (kind in ('camera', 'screen')),
    start_ms integer not null check (start_ms between 0 and 14400000),
    end_ms integer check (end_ms > start_ms and end_ms <= start_ms + 192000 and end_ms <= 14400000),
    mime text not null check (mime in ('video/mp4', 'video/webm')),
    next_seq integer not null default 0,
    source_bytes integer not null default 0,
    duration_ms integer,
    content bytea
);
create index if not exists classroom_recording_video_order
    on classroom_recording_video(recording_id, kind, start_ms);

create table if not exists classroom_recording_video_chunks (
    clip_id uuid not null references classroom_recording_video(id) on delete cascade,
    seq integer not null,
    data bytea not null,
    primary key (clip_id, seq)
);

commit;
