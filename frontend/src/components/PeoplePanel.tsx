import type { Participant } from "livekit-client";
import { Icon } from "./Icon";
import { roleName, roleOf } from "../roles";
import type { ClassBan, ModerationEvent } from "../api";

export function PeoplePanel({
  participants,
  canModerate,
  studentsCanPublish,
  isAllowed,
  onAllowAll,
  onAllowOne,
  bans,
  events,
  onRemove,
  onBan,
  onUnban,
  onClose,
}: {
  participants: Participant[];
  canModerate: boolean;
  studentsCanPublish: boolean;
  isAllowed: (identity: string) => boolean;
  onAllowAll: (next: boolean) => void;
  onAllowOne: (identity: string, next: boolean) => void;
  bans: ClassBan[];
  events: ModerationEvent[];
  onRemove: (identity: string) => void;
  onBan: (identity: string) => void;
  onUnban: (userId: string) => void;
  onClose: () => void;
}) {
  const students = participants.filter((participant) => roleOf(participant) === "student");
  const handsUp = students.filter((participant) => participant.attributes.hand === "1");

  return (
    <aside className="panel" aria-label="شرکت‌کنندگان کلاس">
      <header className="panel-head">
        <h2>
          <Icon name="people" size={18} /> شرکت‌کنندگان
        </h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="بستن فهرست">
          <Icon name="close" size={18} />
        </button>
      </header>

      <div className="panel-summary">
        <span>{participants.length} نفر در کلاس</span>
        {handsUp.length > 0 && (
          <span className="hand-count">
            <Icon name="hand" size={14} /> {handsUp.length} دست بلند
          </span>
        )}
      </div>

      {canModerate && (
        <button
          type="button"
          className={`allow-all ${studentsCanPublish ? "is-on" : ""}`}
          aria-pressed={studentsCanPublish}
          onClick={() => onAllowAll(!studentsCanPublish)}
        >
          <Icon name={studentsCanPublish ? "mic-off" : "mic"} size={18} />
          {studentsCanPublish ? "قطع صدای همهٔ دانش‌آموزان" : "اجازهٔ صحبت به همه"}
        </button>
      )}

      <ul className="people-list">
        {participants.map((participant) => {
          const role = roleOf(participant);
          const isStudent = role === "student";
          const allowed = isAllowed(participant.identity);
          return (
            <li key={participant.identity} className={`person ${canModerate && isStudent && !participant.isLocal ? "person-moderated" : ""}`}>
              <span className="person-avatar" aria-hidden="true">
                {(participant.name || "؟").slice(0, 1)}
              </span>
              <span className="person-name">
                {participant.name || participant.identity}
                {participant.isLocal && <span className="tile-you"> (شما)</span>}
                {participant.attributes.hand === "1" && <Icon name="hand" size={14} />}
              </span>
              <span className="person-role">{roleName[role] ?? "دانش‌آموز"}</span>
              <span className="person-controls">
                {!participant.isMicrophoneEnabled && <Icon name="mic-off" size={15} />}
                {canModerate && isStudent && !participant.isLocal && (
                  <>
                    <button
                      type="button"
                      className={`chip ${allowed ? "is-on" : ""}`}
                      aria-pressed={allowed}
                      onClick={() => onAllowOne(participant.identity, !allowed)}
                    >
                      {allowed ? "قطع صدا" : "اجازهٔ صحبت"}
                    </button>
                    <button type="button" className="chip" onClick={() => onRemove(participant.identity)}>خروج از جلسه</button>
                    <button type="button" className="chip" onClick={() => onBan(participant.identity)}>مسدود از کلاس</button>
                  </>
                )}
              </span>
            </li>
          );
        })}
      </ul>

      {canModerate && (
        <section className="people-bans" aria-label="دانش‌آموزان مسدودشده">
          <h3>مسدودشده‌های این کلاس ({bans.length})</h3>
          {bans.length === 0 ? <p>کسی مسدود نشده است.</p> : (
            <ul className="people-list">
              {bans.map((ban) => (
                <li key={ban.userId} className="person">
                  <span className="person-name">{ban.name}</span>
                  <button type="button" className="chip" onClick={() => onUnban(ban.userId)}>رفع مسدودی</button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {canModerate && (
        <section className="people-bans" aria-label="گزارش اقدامات مدیریتی">
          <h3>گزارش مدیریت</h3>
          {events.length === 0 ? <p>هنوز اقدامی ثبت نشده است.</p> : (
            <ul className="people-list">
              {events.slice(0, 20).map((event, index) => (
                <li key={`${event.createdAt}-${index}`} className="person">
                  <span className="person-name">{event.actorName} · {event.action === "removed" ? "خارج کرد" : event.action === "banned" ? "مسدود کرد" : "رفع مسدودی کرد"} · {event.targetName}</span>
                  <time className="person-role" dateTime={event.createdAt}>{new Date(event.createdAt).toLocaleString("fa-IR")}</time>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </aside>
  );
}
