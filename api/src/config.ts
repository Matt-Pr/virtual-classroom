function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`متغیر محیطی ${name} تنظیم نشده است`);
  return value;
}

function numeric(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`متغیر محیطی ${name} عدد نیست`);
  return parsed;
}

export const config = {
  host: process.env.HOST ?? "0.0.0.0",
  port: numeric("PORT", 3002),
  livekit: {
    apiUrl: required("LIVEKIT_API_URL"),
    wsUrl: required("LIVEKIT_WS_URL"),
    apiKey: required("LIVEKIT_API_KEY"),
    apiSecret: required("LIVEKIT_API_SECRET"),
    maxParticipants: numeric("ROOM_MAX_PARTICIPANTS", 15),
    emptyTimeout: numeric("ROOM_EMPTY_TIMEOUT", 300),
  },
  ticket: {
    secret: required("CLASSROOM_TICKET_SECRET"),
    issuer: process.env.CLASSROOM_TICKET_ISSUER ?? "academy",
    audience: process.env.CLASSROOM_TICKET_AUDIENCE ?? "classroom",
    ttlSeconds: numeric("CLASSROOM_TICKET_TTL_SECONDS", 60),
  },
} as const;

export const ticketSecret = new TextEncoder().encode(config.ticket.secret);
