alter table classroom_recordings
  add column if not exists video_incomplete boolean not null default false;
