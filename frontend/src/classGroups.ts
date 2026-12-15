import { useCallback, useEffect, useRef, useState } from "react";
import { RoomEvent, type Room } from "livekit-client";
import type { ChatMessage } from "./api";

export type Group = { id: string; name: string; color: number };
export type Member = { userId: string; groupId: string; name: string };
export type Groups = { groups: Group[]; members: Member[]; canCopy: boolean };
export const groupColors = ["#8fe4cb", "#ffbc8c", "#c3b3ff", "#8ddcff", "#f3d878", "#ffaecf", "#b9e78c", "#b7d4ff"];
const empty: Groups = { groups: [], members: [], canCopy: false };
const errors: Record<string, string> = {
  name_taken: "این نام برای گروه دیگری استفاده شده است.",
  group_limit: "سقف تعداد گروه‌ها پر شده است.",
  groups_exist: "کپی گروه‌ها پیش از ایجاد گروه جدید امکان‌پذیر است.",
  no_previous_groups: "از جلسه‌های پیشین این کلاس گروهی پیدا نشد.",
  invalid_members: "فهرست اعضا تغییر کرده است. گروه را دوباره باز کنید.",
  not_allowed: "برای این گروه دسترسی ندارید یا اجازهٔ ارسال پیام بسته است.",
};

export function memberUserId(identity: string) {
  const split = identity.lastIndexOf(":");
  return split > 0 ? identity.slice(0, split) : identity;
}

export function useClassGroups({ room, token, sid, userId, staff, chatVisible }: {
  room: Room | null; token: string; sid: string; userId: string; staff: boolean; chatVisible: boolean;
}) {
  const [data, setData] = useState<Groups>(empty);
  const [chosen, choose] = useState<string | null>(null);
  const [chat, setChat] = useState<{ id: string; messages: ChatMessage[] } | null>(null);
  const [unread, setUnread] = useState<ReadonlySet<string>>(new Set());
  const stateRequest = useRef(0);
  const chatRequest = useRef(0);
  const route = `/api/v1/sessions/${encodeURIComponent(sid)}/groups`;
  const own = data.members.find((member) => member.userId === userId)?.groupId;
  const available = staff ? data.groups : data.groups.filter((group) => group.id === own);
  const active = available.find((group) => group.id === chosen);
  useEffect(() => {
    if (chosen && !active) {
      choose(null);
      setChat(null);
      setUnread((current) => new Set([...current].filter((id) => id !== chosen)));
    }
  }, [active, chosen]);

  const request = useCallback(async (path = "", body?: object) => {
    const response = await fetch(route + path, {
      method: body ? "POST" : "GET", cache: "no-store",
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(errors[result.error] ?? "ارتباط با بخش گروه‌ها برقرار نشد.");
    return result;
  }, [route, token]);

  const refresh = useCallback(async () => {
    const version = ++stateRequest.current;
    const next = await request() as Groups;
    if (stateRequest.current === version) setData(next);
  }, [request]);

  const refreshChat = useCallback(async (id: string) => {
    const version = ++chatRequest.current;
    const result = await request(`/${id}/messages`) as { messages: ChatMessage[] };
    if (chatRequest.current === version) setChat({ id, messages: result.messages });
  }, [request]);

  const activeId = active?.id;
  const open = useRef<string | undefined>(undefined);
  open.current = chatVisible ? activeId : undefined;
  useEffect(() => {
    if (activeId && chatVisible) {
      setUnread((old) => new Set([...old].filter((id) => id !== activeId)));
      void refreshChat(activeId).catch(() => undefined);
    }
    return () => { chatRequest.current++; };
  }, [activeId, chatVisible, refreshChat]);

  useEffect(() => {
    if (!room) return;
    const sync = () => {
      void refresh().catch(() => undefined);
      if (open.current) void refreshChat(open.current).catch(() => undefined);
    };
    const notify = (payload: Uint8Array, participant: unknown, _kind: unknown, topic?: string) => {
      if (participant || topic !== "class-groups") return;
      const id = new TextDecoder().decode(payload);
      if (!id) { void refresh().catch(() => undefined); return; }
      if (open.current === id) void refreshChat(id).catch(() => undefined);
      else setUnread((old) => new Set([...old, id]));
    };
    room.on(RoomEvent.DataReceived, notify);
    room.on(RoomEvent.Reconnected, sync);
    const timer = window.setInterval(sync, 12000);
    sync();
    return () => {
      stateRequest.current++;
      window.clearInterval(timer);
      room.off(RoomEvent.DataReceived, notify);
      room.off(RoomEvent.Reconnected, sync);
    };
  }, [room, refresh, refreshChat]);

  async function manage(body: object) {
    await request("", body);
    await refresh();
  }

  async function send(id: string, body: string) {
    const { message } = await request(`/${id}/messages`, { body }) as { message: ChatMessage };
    setChat((old) => old?.id === id && !old.messages.some((item) => item.id === message.id)
      ? { id, messages: [...old.messages, message] } : old);
    if (open.current === id) void refreshChat(id).catch(() => undefined);
  }

  return { data, available, active, choose, unread, manage, send, messages: chat?.id === activeId ? chat?.messages ?? [] : [] };
}
