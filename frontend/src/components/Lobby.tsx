import { useState } from "react";
import type { JoinPayload } from "../api";
import { ACADEMY_URL } from "../api";
import { Icon } from "./Icon";

const roleLabel: Record<JoinPayload["me"]["role"], string> = {
  teacher: "مدرس",
  assistant: "دستیار مدرس",
  student: "دانش‌آموز",
  observer: "ناظر",
};

export interface Prefs {
  camera: boolean;
  mic: boolean;
}

export function Lobby({
  join,
  onEnter,
  onCancel,
}: {
  join: JoinPayload;
  onEnter: (prefs: Prefs) => void;
  onCancel: () => void;
}) {
  const staff = join.permissions.canPublish;
  const [camera, setCamera] = useState(staff);
  const [mic, setMic] = useState(staff);

  return (
    <main className="lobby">
      <div className="lobby-card">
        <header className="lobby-head">
          <span className="brand">
            <span className="star-motif" aria-hidden="true" />
            کلاس مجازی آکادمی
          </span>
          <h1>{join.session.title || "جلسهٔ کلاس"}</h1>
          <p className="lobby-sub">
            {join.me.name} — {roleLabel[join.me.role]}
          </p>
        </header>

        <div className="lobby-state">
          <div className="lobby-state-row">
            <span className={`status-dot ${staff ? "is-on" : "is-idle"}`} aria-hidden="true" />
            {staff
              ? "میکروفن و دوربین شما آمادهٔ ورود است."
              : join.state.studentsCanPublish
                ? "مدرس اجازهٔ صحبت داده است؛ می‌توانید میکروفن را روشن کنید."
                : "با میکروفن بسته وارد می‌شوید. برای صحبت، دست بلند کنید تا مدرس اجازه دهد."}
          </div>
          {(camera || mic) && (
            <div className="lobby-checks">
              <button
                type="button"
                className="toggle-row"
                aria-pressed={mic}
                onClick={() => setMic((v) => !v)}
              >
                <Icon name={mic ? "mic" : "mic-off"} />
                <span>{mic ? "میکروفن روشن" : "میکروفن بسته"}</span>
              </button>
              <button
                type="button"
                className="toggle-row"
                aria-pressed={camera}
                onClick={() => setCamera((v) => !v)}
              >
                <Icon name={camera ? "video" : "video-off"} />
                <span>{camera ? "دوربین روشن" : "دوربین بسته"}</span>
              </button>
            </div>
          )}
        </div>

        <div className="lobby-actions">
          <button type="button" className="btn-primary" onClick={() => onEnter({ camera, mic })}>
            ورود به کلاس
          </button>
          <a className="btn-quiet" href={ACADEMY_URL}>
            بازگشت به آکادمی
          </a>
        </div>

        <p className="lobby-note">
          ظرفیت هر جلسه محدود است. اگر صدا نداشتید، از دکمهٔ «فعال‌سازی صدا» بالای صفحه استفاده کنید.
        </p>

        <button type="button" className="lobby-dismiss" onClick={onCancel} aria-label="انصراف">
          <Icon name="close" size={18} />
        </button>
      </div>
    </main>
  );
}
