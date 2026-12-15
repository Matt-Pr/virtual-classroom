import type { Participant } from "livekit-client";
import { useState } from "react";
import { Icon } from "./Icon";
import { roleName, roleOf } from "../roles";
import type { ClassBan, ModerationEvent, StudentPermissions } from "../api";
import { RoomDialog } from "./RoomDialog";
import { groupColors, memberUserId, type Group } from "../classGroups";

export function PeoplePanel({
  participants,
  raisedHands,
  personalBlocks,
  onTogglePersonalBlock,
  canModerate,
  defaults,
  permissions,
  onPermissionChange,
  bans,
  events,
  onRemove,
  onBan,
  onUnban,
  groupByUser,
  onGroups,
}: {
  participants: Participant[];
  raisedHands: string[];
  personalBlocks: Record<string, { audio?: boolean; video?: boolean }>;
  onTogglePersonalBlock: (identity: string, kind: "audio" | "video") => void;
  canModerate: boolean;
  defaults: StudentPermissions;
  permissions: Record<string, StudentPermissions>;
  onPermissionChange: (identity: string, key: keyof StudentPermissions) => void;
  bans: ClassBan[];
  events: ModerationEvent[];
  onRemove: (identity: string) => void;
  onBan: (identity: string) => void;
  onUnban: (userId: string) => void;
  groupByUser?: Map<string, Group>;
  onGroups?: () => void;
}) {
  const [person, setPerson] = useState<string | null>(null);
  const [management, setManagement] = useState<"menu" | "bans" | "events" | null>(null);
  const handOrder = new Map(raisedHands.map((identity, index) => [identity, index]));
  const ordered = [...participants].sort((a, b) =>
    (handOrder.get(a.identity) ?? Infinity) - (handOrder.get(b.identity) ?? Infinity) || 0,
  );
  const permissionsFor = (identity: string) => {
    const split = identity.lastIndexOf(":");
    const userId = split > 0 ? identity.slice(0, split) : identity;
    return permissions[userId] ?? defaults;
  };

  return (
    <aside className="panel" aria-label="شرکت‌کنندگان کلاس">
      <header className="panel-head">
        <h2>
          <Icon name="people" size={18} /> شرکت‌کنندگان <span className="people-total">{participants.length.toLocaleString("fa-IR")}</span>
        </h2>
        {canModerate && <div className="people-tools">
          {onGroups && <button type="button" className="quiet-action people-group-trigger" aria-label="گروه‌ها" title="گروه‌ها"
            aria-haspopup="dialog" onClick={onGroups}><Icon name="groups" size={18} /><span>گروه‌ها</span></button>}
          <button type="button" className="quiet-action" aria-haspopup="dialog" aria-label="مدیریت شرکت‌کنندگان" onClick={() => setManagement("menu")}><Icon name="more" size={20} /></button>
        </div>}
      </header>

      {raisedHands.length > 0 && <div className="panel-summary">
          <span className="hand-count">
            <Icon name="hand" size={14} /> {raisedHands.length} دست بلند
          </span>
      </div>}

      <div className="people-scroll">
      <ul className="people-list">
        {ordered.map((participant) => {
          const role = roleOf(participant);
          const canManagePerson = canModerate && role === "student" && !participant.isLocal;
          const access = permissionsFor(participant.identity);
          const blocks = personalBlocks[participant.identity];
          const group = groupByUser?.get(memberUserId(participant.identity));
          const color = group ? groupColors[group.color] : undefined;
          return (
            <li key={participant.identity} data-hand={handOrder.has(participant.identity) || undefined} className="person person-with-options">
              <span className="person-avatar" aria-hidden="true">
                {(participant.name || "؟").slice(0, 1)}
              </span>
              <span className="person-name-line">
              <span className="person-name" style={{ color }} title={group?.name}>
                {participant.name || participant.identity}
                {participant.isLocal && <span className="tile-you"> (شما)</span>}
                {participant.attributes.hand === "1" && <Icon name="hand" size={14} />}
              </span>
              {canManagePerson && participant.attributes.classTab === "away" && (
                <span className="person-tab-away" tabIndex={0} role="img" aria-label="این فرد در تب کلاس نیست" title="این فرد در تب کلاس نیست">
                  <Icon name="tab-away" size={15} />
                  <span aria-hidden="true" className="person-tab-hint">این فرد در تب کلاس نیست</span>
                </span>
              )}
              </span>
              <span className="person-role" style={{ color }}>{group?.name ?? (roleName[role] ?? "دانش‌آموز")}</span>
              <span className="person-controls">
                {!participant.isMicrophoneEnabled && <span aria-label="میکروفن خاموش" title="میکروفن خاموش"><Icon name="mic-off" size={15} /></span>}
              </span>
              {!participant.isLocal && (
                <>
                  <button type="button" className="icon-btn person-options-trigger" aria-haspopup="dialog" aria-label={`گزینه‌های ${participant.name || participant.identity}`} onClick={() => setPerson(participant.identity)}>
                    <Icon name="more" size={20} />
                  </button>
                  {person === participant.identity && <RoomDialog title={participant.name || participant.identity} sheet onClose={() => setPerson(null)}>
                  <div className="person-options-body">
                    <div className="person-option-group" role="group" aria-label="پخش برای من">
                      <button type="button" aria-pressed={Boolean(blocks?.audio)} onClick={() => onTogglePersonalBlock(participant.identity, "audio")}>
                        <Icon name={blocks?.audio ? "mic-off" : "mic"} size={16} />
                        {blocks?.audio ? "وصل صدا برای من" : "قطع صدا برای من"}
                      </button>
                      <button type="button" aria-pressed={Boolean(blocks?.video)} onClick={() => onTogglePersonalBlock(participant.identity, "video")}>
                        <Icon name={blocks?.video ? "video-off" : "video"} size={16} />
                        {blocks?.video ? "وصل تصویر برای من" : "قطع تصویر برای من"}
                      </button>
                    </div>
                    {canManagePerson && (
                      <>
                        <div className="person-option-group" role="group" aria-label="مجوزهای دانش‌آموز">
                          <p>مجوزهای دانش‌آموز</p>
                          {([
                            ["audio", "میکروفن"], ["video", "دوربین"],
                            ["screen", "اشتراک صفحه"], ["chat", "گفت‌وگو"],
                          ] as const).map(([key, label]) => (
                            <button key={key} type="button" aria-pressed={access[key]} onClick={() => onPermissionChange(participant.identity, key)}>
                              <span>{label}</span>
                              <span className="person-option-state">{access[key] ? "مجاز" : "بسته"}</span>
                            </button>
                          ))}
                        </div>
                        <div className="person-option-group person-option-danger" role="group" aria-label="خروج و مسدودسازی">
                          <button type="button" onClick={() => onRemove(participant.identity)}>اخراج از جلسه</button>
                          <button type="button" onClick={() => onBan(participant.identity)}>مسدود از کلاس</button>
                        </div>
                      </>
                    )}
                  </div>
                  </RoomDialog>}
                </>
              )}
            </li>
          );
        })}
      </ul>

      {canModerate && management === "menu" && <RoomDialog title="مدیریت شرکت‌کنندگان" sheet onClose={() => setManagement(null)}>
        <div className="class-action-list">
          <button type="button" onClick={() => setManagement("bans")}>مسدودی‌ها</button>
          <button type="button" onClick={() => setManagement("events")}>سوابق</button>
        </div>
      </RoomDialog>}
      {canModerate && management === "bans" && (
        <RoomDialog title={`مسدودشده‌ها (${bans.length.toLocaleString("fa-IR")})`} sheet onClose={() => setManagement(null)}>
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
        </RoomDialog>
      )}

      {canModerate && management === "events" && (
        <RoomDialog title="گزارش مدیریت" sheet onClose={() => setManagement(null)}>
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
        </RoomDialog>
      )}
      </div>
    </aside>
  );
}
