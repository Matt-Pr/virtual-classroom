import { SignJWT, jwtVerify } from "jose";
import { config, ticketSecret } from "./config.js";

export type Role = "teacher" | "assistant" | "student" | "observer";

export interface SessionClaims {
  userId: string;
  sid: string;
  cid: string;
  name: string;
  role: Role;
  identity: string;
}

const SESSION_TTL_SECONDS = 4 * 60 * 60;

/** توکن کوتاه‌عمر خودِ API کلاس؛ از توکن LiveKit جدا است تا محدودهٔ
 *  دسترسی‌ها قاطی نشود. مرورگر آن را به‌عنوان Bearer می‌فرستد. */
export async function signSessionToken(claims: SessionClaims): Promise<string> {
  return new SignJWT({
    sid: claims.sid,
    cid: claims.cid,
    name: claims.name,
    role: claims.role,
    identity: claims.identity,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(claims.userId)
    .setIssuer(config.ticket.issuer)
    .setAudience("classroom-session")
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(ticketSecret);
}

export async function verifySessionToken(token: string): Promise<SessionClaims | null> {
  try {
    const { payload } = await jwtVerify(token, ticketSecret, {
      issuer: config.ticket.issuer,
      audience: "classroom-session",
    });
    if (typeof payload.sub !== "string") return null;
    const { sid, cid, name, role, identity } = payload as Record<string, unknown>;
    if (typeof sid !== "string" || typeof cid !== "string") return null;
    if (typeof identity !== "string" || typeof name !== "string") return null;
    if (role !== "teacher" && role !== "assistant" && role !== "student" && role !== "observer") {
      return null;
    }
    return { userId: payload.sub, sid, cid, name, role, identity };
  } catch {
    return null;
  }
}

/** توکن سرور‌به‌سرور آکادمی برای خواندن گزارش حضور.
 *  مرورگر هرگز این توکن را نمی‌بیند: فقط PHP پس از بررسی دسترسی
 *  `attendance.view` برای همان کلاس آن را می‌سازد و در همان درخواست
 *  مصرف می‌کند. مخاطب جداست تا با توکن نشست کاربر قابل اشتباه نباشد. */
export interface ServiceClaims {
  viewerId: string;
  sid: string;
  cid: string;
  scope: string;
}

const SERVICE_AUDIENCE = "classroom-service";

export async function verifyServiceToken(token: string): Promise<ServiceClaims | null> {
  try {
    const { payload } = await jwtVerify(token, ticketSecret, {
      issuer: config.ticket.issuer,
      audience: SERVICE_AUDIENCE,
      // The academy may live on another host; a few seconds of clock skew
      // must not turn a freshly minted 60s token into an expired one.
      clockTolerance: 10,
    });
    if (typeof payload.sub !== "string") return null;
    const { sid, cid, scope } = payload as Record<string, unknown>;
    if (typeof sid !== "string" || typeof cid !== "string") return null;
    return { viewerId: payload.sub, sid, cid, scope: typeof scope === "string" ? scope : "" };
  } catch {
    return null;
  }
}

export function isRole(value: unknown): value is Role {
  return value === "teacher" || value === "assistant" || value === "student" || value === "observer";
}

/** هویت LiveKit از شناسهٔ کاربر و شناسهٔ دستگاه ساخته می‌شود تا خروج یک
 *  دستگاه، دستگاه دیگر همان کاربر را قطع نکند. */
export function buildIdentity(userId: string, deviceId: string | undefined): string {
  const clean = (deviceId ?? "web").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32) || "web";
  return `${userId}:${clean}`;
}

export function userIdFromIdentity(identity: string): string {
  const at = identity.lastIndexOf(":");
  return at === -1 ? identity : identity.slice(0, at);
}
