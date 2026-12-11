import { randomUUID } from "node:crypto";
import { SignJWT } from "jose";

const secretValue = process.env.CLASSROOM_TICKET_SECRET;
if (!secretValue) {
  console.error("CLASSROOM_TICKET_SECRET تنظیم نشده است. با --env-file=../.env اجرا کن.");
  process.exit(1);
}

const role = process.argv[2] ?? "teacher";
const sid = process.argv[3] ?? "dev-session-1";
const cid = process.argv[4] ?? "dev-class-1";
const ttl = Number(process.argv[5] ?? 60);

const names = {
  teacher: "مدرس آزمایشی",
  assistant: "دستیار آزمایشی",
  student: "دانش‌آموز آزمایشی",
  observer: "ناظر آزمایشی",
};

const ticket = await new SignJWT({
  name: names[role] ?? names.student,
  role,
  sid,
  cid,
  title: "جلسهٔ آزمایشی",
})
  .setProtectedHeader({ alg: "HS256" })
  .setIssuer(process.env.CLASSROOM_TICKET_ISSUER ?? "academy")
  .setAudience(process.env.CLASSROOM_TICKET_AUDIENCE ?? "classroom")
  .setSubject(role === "teacher" ? "dev-teacher" : `dev-${role}`)
  .setJti(randomUUID())
  .setExpirationTime(`${ttl}s`)
  .sign(new TextEncoder().encode(secretValue));

console.log(ticket);
console.error(`\ncurl -s -X POST http://127.0.0.1:3002/api/v1/launch/exchange \\`);
console.error(`  -H 'content-type: application/json' \\`);
console.error(`  -d '{"ticket":"${ticket}","deviceId":"cli"}'`);
