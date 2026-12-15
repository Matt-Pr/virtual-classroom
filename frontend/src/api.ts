export type Role = "teacher" | "assistant" | "student" | "observer";

export interface JoinPayload {
  livekit: { url: string; token: string };
  token: string;
  room: string;
  me: { userId: string; identity: string; name: string; role: Role };
  session: { id: string; externalClassId: string; room: string; title: string };
  permissions: {
    canPublish: boolean;
    canPublishAudio: boolean;
    canPublishVideo: boolean;
    canModerate: boolean;
    canShareScreen: boolean;
    canChat: boolean;
    canEndClass?: boolean;
  };
  state: { studentsCanPublish: boolean };
}

export interface ChatMessage {
  staff?: boolean;
  id: string;
  userId: string;
  name: string;
  body: string;
  createdAt: string;
}

export interface AttendanceRow {
  userId: string;
  name: string;
  role: Role;
  seconds: number;
  firstJoin: string | null;
  lastLeave: string | null;
  lateBySeconds: number | null;
  suggested: "present" | "late" | "partial" | "absent";
}

export interface ClassBan {
  userId: string;
  name: string;
  reason: string | null;
  createdAt: string;
}

export interface ModerationEvent {
  actorName: string;
  targetName: string;
  action: "removed" | "banned" | "unbanned" | "permissions" | "ended";
  createdAt: string;
}

export interface StudentPermissions {
  audio: boolean;
  video: boolean;
  screen: boolean;
  chat: boolean;
}

const API_BASE = import.meta.env.VITE_API_BASE ?? "/api";
export const ACADEMY_URL = import.meta.env.VITE_ACADEMY_URL ?? "https://dejgaurd.ir";

export class ApiError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

async function request<T>(
  path: string,
  init: RequestInit & { token?: string } = {},
): Promise<T> {
  const { token, headers, ...rest } = init;
  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers: {
      ...(rest.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) {
    const code = data?.error ?? `http_${res.status}`;
    throw new ApiError(code, code);
  }
  return data as T;
}

async function deviceId(): Promise<string> {
  const key = "vc.device";
  const valid = (id: string | null): id is string => !!id && /^[a-zA-Z0-9_-]{1,32}$/.test(id);
  const save = () => {
    const existing = localStorage.getItem(key);
    if (valid(existing)) return existing;
    const previous = sessionStorage.getItem(key);
    const id = valid(previous) ? previous : crypto.randomUUID().replace(/-/g, "");
    localStorage.setItem(key, id);
    return id;
  };
  try {
    const existing = localStorage.getItem(key);
    if (valid(existing)) return existing;
    return navigator.locks ? await navigator.locks.request(key, save) : save();
  } catch {
    throw new ApiError("invalid_device", "Device storage unavailable");
  }
}

export async function exchangeTicket(ticket: string): Promise<JoinPayload> {
  const id = await deviceId();
  return request<JoinPayload>("/v1/launch/exchange", {
    method: "POST",
    body: JSON.stringify({ ticket, deviceId: id }),
  });
}

export async function fetchMessages(token: string, sid: string): Promise<ChatMessage[]> {
  const data = await request<{ messages: ChatMessage[] }>(
    `/v1/sessions/${encodeURIComponent(sid)}/messages`,
    { token },
  );
  return data.messages;
}

export async function sendMessage(
  token: string,
  sid: string,
  body: string,
): Promise<ChatMessage> {
  const data = await request<{ message: ChatMessage }>(
    `/v1/sessions/${encodeURIComponent(sid)}/messages`,
    { method: "POST", body: JSON.stringify({ body }), token },
  );
  return data.message;
}

export async function setRoomState(
  token: string,
  sid: string,
  studentsCanPublish: boolean,
): Promise<boolean> {
  const data = await request<{ studentsCanPublish: boolean }>(
    `/v1/sessions/${encodeURIComponent(sid)}/state`,
    { method: "PATCH", body: JSON.stringify({ studentsCanPublish }), token },
  );
  return data.studentsCanPublish;
}

export async function endClass(token: string, sid: string): Promise<void> {
  await request(`/v1/sessions/${encodeURIComponent(sid)}/end`, { method: "POST", token });
}

export async function setParticipantPublish(
  token: string,
  sid: string,
  identity: string,
  allowed: boolean,
): Promise<void> {
  await request(
    `/v1/sessions/${encodeURIComponent(sid)}/participants/${encodeURIComponent(identity)}/publish`,
    { method: "POST", body: JSON.stringify({ allowed }), token },
  );
}

export async function fetchClassBans(token: string, sid: string): Promise<ClassBan[]> {
  const data = await request<{ bans: ClassBan[] }>(`/v1/sessions/${encodeURIComponent(sid)}/bans`, { token });
  return data.bans;
}

export async function fetchModerationEvents(token: string, sid: string): Promise<ModerationEvent[]> {
  const data = await request<{ events: ModerationEvent[] }>(`/v1/sessions/${encodeURIComponent(sid)}/events`, { token });
  return data.events;
}

export async function fetchStudentPermissions(token: string, sid: string): Promise<Record<string, StudentPermissions>> {
  const data = await request<{ permissions: Array<{ userId: string } & StudentPermissions> }>(
    `/v1/sessions/${encodeURIComponent(sid)}/permissions`, { token },
  );
  return Object.fromEntries(data.permissions.map(({ userId, ...permissions }) => [userId, permissions]));
}

export async function updateStudentPermissions(
  token: string,
  sid: string,
  identity: string,
  permissions: StudentPermissions,
): Promise<void> {
  await request(
    `/v1/sessions/${encodeURIComponent(sid)}/participants/${encodeURIComponent(identity)}/permissions`,
    { method: "PUT", body: JSON.stringify(permissions), token },
  );
}

export async function removeParticipant(token: string, sid: string, identity: string): Promise<void> {
  await request(`/v1/sessions/${encodeURIComponent(sid)}/participants/${encodeURIComponent(identity)}/remove`, {
    method: "POST", token,
  });
}

export async function banParticipant(token: string, sid: string, identity: string): Promise<void> {
  await request(`/v1/sessions/${encodeURIComponent(sid)}/participants/${encodeURIComponent(identity)}/ban`, {
    method: "POST", token, body: JSON.stringify({}),
  });
}

export async function unbanParticipant(token: string, sid: string, userId: string): Promise<void> {
  await request(`/v1/sessions/${encodeURIComponent(sid)}/bans/${encodeURIComponent(userId)}`, {
    method: "DELETE", token,
  });
}

export async function fetchAttendance(
  token: string,
  sid: string,
): Promise<{ session: { startedAt: string | null; endedAt: string | null; seconds: number }; participants: AttendanceRow[] }> {
  return request(`/v1/sessions/${encodeURIComponent(sid)}/attendance`, { token });
}

/** کد خطای سرور → جملهٔ فارسی که کاربر بتواند بر اساسش تصمیم بگیرد. */
export function messageForError(code: string): string {
  switch (code) {
    case "invalid_ticket":
    case "incomplete_ticket":
      return "این لینک ورود معتبر نیست یا منقضی شده است. از آکادمی دوباره وارد شوید.";
    case "ticket_already_used":
      return "این لینک ورود قبلاً استفاده شده است. از آکادمی دوباره دکمهٔ ورود به کلاس را بزنید.";
    case "device_limit_reached":
      return "این حساب برای این جلسه به سقف ۴ دستگاه رسیده است. با یکی از دستگاه‌های قبلی وارد شوید.";
    case "invalid_device":
      return "شناسهٔ دستگاه در مرورگر در دسترس نیست. ذخیره‌سازی سایت را فعال کنید و دوباره از آکادمی وارد شوید.";
    case "class_ended":
      return "این جلسه پایان یافته است. از آکادمی دوباره وارد شوید تا مدرس آن را باز کند.";
    case "media_unavailable":
      return "سرور صدا و تصویر در دسترس نیست. یک دقیقه دیگر دوباره تلاش کنید.";
    case "unauthorized":
      return "نشست شما منقضی شده است. از آکادمی دوباره وارد شوید.";
    case "not_allowed":
      return "این کار برای نقش شما مجاز نیست.";
    case "class_banned":
      return "دسترسی شما به کلاس مجازی مسدود شده است. با مدیر کلاس تماس بگیرید.";
    case "class_not_started":
      return "این جلسه هنوز شروع نشده است.";
    default:
      return "ورود به کلاس ممکن نشد. اتصال اینترنت را بررسی و دوباره تلاش کنید.";
  }
}
