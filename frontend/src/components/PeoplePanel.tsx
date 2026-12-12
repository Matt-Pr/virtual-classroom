import type { Participant } from "livekit-client";
import { Icon } from "./Icon";
import { roleName, roleOf } from "../roles";
import type { ClassBan, ModerationEvent, StudentPermissions } from "../api";

export function PeoplePanel({
  participants,
  canModerate,
  studentsCanPublish,
  onAllowAll,
  defaults,
  permissions,
  onPermissionChange,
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
  onAllowAll: (next: boolean) => void;
  defaults: StudentPermissions;
  permissions: Record<string, StudentPermissions>;
  onPermissionChange: (identity: string, key: keyof StudentPermissions) => void;
  bans: ClassBan[];
  events: ModerationEvent[];
  onRemove: (identity: string) => void;
  onBan: (identity: string) => void;
  onUnban: (userId: string) => void;
  onClose: () => void;
}) {
  const students = participants.filter((participant) => roleOf(participant) === "student");
  const handsUp = students.filter((participant) => participant.attributes.hand === "1");
  const permissionsFor = (identity: string) => {
    const split = identity.lastIndexOf(":");
    const userId = split > 0 ? identity.slice(0, split) : identity;
    return permissions[userId] ?? defaults;
  };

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
        <button type="button" className={`allow-all ${studentsCanPublish ? "is-on" : ""}`} aria-pressed={studentsCanPublish} onClick={() => onAllowAll(!studentsCanPublish)}>
          {studentsCanPublish ? "بستن دسترسی پایهٔ صدا و تصویر" : "دادن دسترسی پایهٔ صدا و تصویر"}
        </button>
      )}

      <ul className="people-list">
        {participants.map((participant) => {
          const role = roleOf(participant);
          const isStudent = role === "student";
          const access = permissionsFor(participant.identity);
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
                    <button type="button" className={`chip permission-chip ${access.audio ? "is-on" : ""}`} aria-pressed={access.audio} onClick={() => onPermissionChange(participant.identity, "audio")}>میکروفن {access.audio ? "روشن" : "بسته"}</button>
                    <button type="button" className={`chip permission-chip ${access.video ? "is-on" : ""}`} aria-pressed={access.video} onClick={() => onPermissionChange(participant.identity, "video")}>دوربین {access.video ? "مجاز" : "بسته"}</button>
                    <button type="button" className={`chip permission-chip ${access.screen ? "is-on" : ""}`} aria-pressed={access.screen} onClick={() => onPermissionChange(participant.identity, "screen")}>اشتراک صفحه {access.screen ? "مجاز" : "بسته"}</button>
                    <button type="button" className={`chip permission-chip ${access.chat ? "is-on" : ""}`} aria-pressed={access.chat} onClick={() => onPermissionChange(participant.identity, "chat")}>گفتگو {access.chat ? "مجاز" : "بسته"}</button>
                    <button type="button" className="chip" onClick={() => onRemove(participant.identity)}>اخراج از جلسه</button>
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
                  <span className="person-name">{event.actorName} · {event.action === "removed" ? "اخراج کرد" : event.action === "banned" ? "مسدود کرد" : event.action === "unbanned" ? "رفع مسدودی کرد" : event.action === "permissions" ? "مجوزها را تغییر داد" : "کلاس را بست"} · {event.targetName}</span>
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
