-- ساختار پایگاه دادهٔ کلاس مجازی
-- هیچ ارتباطی با پایگاه دادهٔ آکادمی ندارد.

create extension if not exists pgcrypto;

-- کاربران خارجی: فقط شناسه و نام نمایشی، بدون ایمیل/تلفن/کد ملی
create table if not exists external_users (
    id            text primary key,
    display_name  text not null,
    created_at    timestamptz not null default now(),
    last_seen_at  timestamptz
);

-- هر ردیف، یک جلسهٔ واقعی از تقویم آکادمی است
create table if not exists class_sessions (
    id                   uuid primary key default gen_random_uuid(),
    external_session_id  text not null unique,
    logical_session_id   text,
    external_class_id    text not null,
    title                text,
    scheduled_start      timestamptz,
    scheduled_end        timestamptz,
    status               text not null default 'scheduled'
                         check (status in ('scheduled', 'live', 'ended')),
    livekit_room         text not null unique,
    started_at           timestamptz,
    ended_at             timestamptz,
    attendance_synced_at timestamptz,
    attendance_retry_at  timestamptz,
    created_at           timestamptz not null default now()
);

create index if not exists class_sessions_class_idx
    on class_sessions (external_class_id, scheduled_start desc);
create index if not exists class_sessions_logical_idx
    on class_sessions ((coalesce(logical_session_id, external_session_id)), created_at desc);
create index if not exists class_sessions_live_idx
    on class_sessions (external_class_id, started_at desc) where status = 'live';
create index if not exists class_sessions_attendance_queue_idx
    on class_sessions (ended_at)
    where status = 'ended' and attendance_synced_at is null and logical_session_id is not null;

create table if not exists classroom_global_bans (
    user_id text primary key,
    display_name text not null,
    banned_by text not null,
    reason text,
    created_at timestamptz not null default now()
);

-- Ban records are scoped to an academy class and survive across sessions.
create table if not exists class_bans (
    external_class_id text not null,
    user_id           text not null,
    banned_by         text not null,
    reason            text,
    created_at        timestamptz not null default now(),
    primary key (external_class_id, user_id)
);

create table if not exists classroom_moderation_events (
    id                uuid primary key default gen_random_uuid(),
    external_class_id text not null,
    session_id        uuid references class_sessions(id) on delete set null,
    actor_id          text not null,
    target_id         text not null,
    action            text not null check (action in ('removed', 'banned', 'unbanned', 'permissions', 'ended', 'reopened')),
    created_at        timestamptz not null default now()
);

create index if not exists classroom_moderation_class_idx
    on classroom_moderation_events (external_class_id, created_at desc);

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

-- یک ردیف برای هر دستگاه در هر جلسه.
-- هویت LiveKit به شکل `<userId>:<deviceId>` است، پس چند دستگاه هم‌زمان
-- ردیف‌های جدا دارند و حضورشان با هم جمع می‌شود، نه اینکه همدیگر را بازنویسی کنند.
create table if not exists session_participants (
    id               uuid primary key default gen_random_uuid(),
    session_id       uuid not null references class_sessions(id) on delete cascade,
    user_id          text not null references external_users(id) on delete cascade,
    identity         text not null,
    role             text not null
                     check (role in ('teacher', 'assistant', 'student', 'observer')),
    first_joined_at  timestamptz,
    last_left_at     timestamptz,
    unique (session_id, identity)
);

create index if not exists session_participants_user_idx
    on session_participants (user_id);

-- بازه‌های حضور؛ قطعی شبکه ردیف تازه نمی‌سازد، بازه را می‌بندد
create table if not exists attendance_intervals (
    id              uuid primary key default gen_random_uuid(),
    participant_id  uuid not null references session_participants(id) on delete cascade,
    joined_at       timestamptz not null,
    left_at         timestamptz,
    source          text not null default 'livekit'
                    check (source in ('livekit', 'app')),
    event_id        text unique
);

create index if not exists attendance_intervals_participant_idx
    on attendance_intervals (participant_id, joined_at);

create table if not exists class_messages (
    id          uuid primary key default gen_random_uuid(),
    session_id  uuid not null references class_sessions(id) on delete cascade,
    user_id     text not null references external_users(id) on delete cascade,
    body        text not null,
    created_at  timestamptz not null default now(),
    deleted_at  timestamptz,
    deleted_by  text
);

create index if not exists class_messages_session_idx
    on class_messages (session_id, created_at);

-- بلیت‌های یک‌بارمصرف؛ جلوگیری از replay
create table if not exists tickets (
    jti                  text primary key,
    external_user_id     text not null,
    external_session_id  text not null,
    expires_at           timestamptz not null,
    used_at              timestamptz not null default now()
);

create index if not exists tickets_expiry_idx on tickets (expires_at);

-- idempotency برای Webhookهای LiveKit
create table if not exists webhook_events (
    event_id     text primary key,
    received_at  timestamptz not null default now()
);

-- وضعیت مدیریتی اتاق
create table if not exists room_state (
    session_id             uuid primary key references class_sessions(id) on delete cascade,
    students_can_publish   boolean not null default false,
    whiteboard_locked      boolean not null default true,
    updated_at             timestamptz not null default now()
);

-- مواد آموزشی (نسخهٔ اول: PDF)
create table if not exists classroom_materials (
    id           uuid primary key default gen_random_uuid(),
    session_id   uuid not null references class_sessions(id) on delete cascade,
    kind         text not null default 'pdf' check (kind in ('pdf')),
    filename     text not null,
    storage_key  text not null,
    page_count   integer,
    created_at   timestamptz not null default now()
);
