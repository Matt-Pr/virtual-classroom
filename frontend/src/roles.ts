import type { Participant } from "livekit-client";

export const roleName: Record<string, string> = {
  teacher: "مدرس",
  assistant: "دستیار مدرس",
  student: "دانش‌آموز",
  observer: "ناظر",
};

const roleOrder: Record<string, number> = {
  teacher: 0,
  assistant: 1,
  student: 2,
  observer: 3,
};

export function roleOf(participant: Participant): string {
  const role = participant.attributes.role;
  return role && roleName[role] ? role : "student";
}

export function sortByRole(participants: Participant[]): Participant[] {
  return [...participants].sort(
    (a, b) => (roleOrder[roleOf(a)] ?? 9) - (roleOrder[roleOf(b)] ?? 9),
  );
}
