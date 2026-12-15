import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  ACADEMY_URL,
  ApiError,
  exchangeTicket,
  messageForError,
  type JoinPayload,
} from "./api";
import { Icon } from "./components/Icon";
import { Lobby, type Prefs } from "./components/Lobby";
import { RoomView } from "./components/RoomView";
const Replay = lazy(() => import("./components/Replay"));

type Phase =
  | { kind: "boot" }
  | { kind: "lobby"; join: JoinPayload }
  | { kind: "room"; join: JoinPayload; prefs: Prefs }
  | { kind: "closed"; message: string };

export default function App() {
  if (window.location.pathname.replace(/\/$/, "") === "/replay") {
    return <Suspense fallback={<main className="gate">در حال باز کردن بازپخش…</main>}><Replay /></Suspense>;
  }
  return <LiveClass />;
}

function LiveClass() {
  const [phase, setPhase] = useState<Phase>({ kind: "boot" });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const ticket = new URLSearchParams(window.location.search).get("t");
    if (!ticket) {
      setPhase({
        kind: "closed",
        message: "لینک ورود ناقص است. از آکادمی دکمهٔ ورود به کلاس را بزنید.",
      });
      return;
    }

    exchangeTicket(ticket)
      .then((join) => setPhase({ kind: "lobby", join }))
      .catch((error: unknown) => {
        const code = error instanceof ApiError ? error.code : "unknown";
        setPhase({ kind: "closed", message: messageForError(code) });
      });
  }, []);

  if (phase.kind === "boot") {
    return (
      <main className="gate">
        <div className="gate-card">
          <div className="spinner" aria-hidden="true" />
          <h1>در حال بررسی لینک ورود…</h1>
          <p>این چند ثانیه بیشتر طول نمی‌کشد.</p>
        </div>
      </main>
    );
  }

  if (phase.kind === "closed") {
    return (
      <main className="gate">
        <div className="gate-card" role="alert">
          <div className="gate-icon" aria-hidden="true">
            <Icon name="alert" size={26} />
          </div>
          <h1>ورود به کلاس انجام نشد</h1>
          <p>{phase.message}</p>
          <div className="gate-actions">
            <a className="btn-primary" href={ACADEMY_URL} style={{ textAlign: "center" }}>
              بازگشت به آکادمی
            </a>
          </div>
          <p style={{ marginBlockStart: 18, fontSize: 11.5 }}>
            اگر مشکل ادامه داشت، به پشتیبانی آکادمی اطلاع دهید.
          </p>
        </div>
      </main>
    );
  }

  if (phase.kind === "lobby") {
    return (
      <Lobby
        join={phase.join}
        onEnter={(prefs) => setPhase({ kind: "room", join: phase.join, prefs })}
        onCancel={() => window.location.assign(ACADEMY_URL)}
      />
    );
  }

  return (
    <RoomView
      join={phase.join}
      prefs={phase.prefs}
      onExit={(message) => setPhase({ kind: "closed", message })}
    />
  );
}
