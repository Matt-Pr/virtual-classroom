import { useState, type FormEvent } from "react";
import type { Participant } from "livekit-client";
import { groupColors, memberUserId, type Group, type Groups } from "../classGroups";
import { roleOf } from "../roles";
import { RoomDialog } from "./RoomDialog";
import { RemoveDialog } from "./RemoveDialog";
import { Icon } from "./Icon";

export function GroupEditor({ data, participants, onSave, onClose }: {
  data: Groups; participants: Participant[]; onSave: (body: object) => Promise<void>; onClose: () => void;
}) {
  const [editing, setEditing] = useState<Group | "new" | null>(null);
  const [removing, setRemoving] = useState<Group | null>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState(0);
  const [selection, setSelection] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const connected = new Map(participants.filter((person) => roleOf(person) === "student")
    .map((person) => [memberUserId(person.identity), person.name || person.identity]));
  const people = new Map([...data.members.map((member) => [member.userId, member.name] as const), ...connected]);
  const unassigned = [...connected.keys()].filter((id) => !data.members.some((member) => member.userId === id));

  function open(group: Group | "new") {
    setError("");
    setEditing(group);
    setName(group === "new" ? "" : group.name);
    setColor(group === "new" ? groupColors.findIndex((_, index) => !data.groups.some((item) => item.color === index)) : group.color);
    setSelection(group === "new" ? [] : data.members.filter((member) => member.groupId === group.id).map((member) => member.userId));
  }

  async function save(body: object) {
    if (busy) return;
    setBusy(true); setError("");
    try { await onSave(body); setEditing(null); setRemoving(null); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "تغییر ذخیره نشد."); }
    finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim()) return;
    void save({
      action: "save", ...(editing && editing !== "new" ? { id: editing.id } : {}),
      name, color: Math.max(0, color), members: selection,
    });
  }

  return <><RoomDialog title={editing ? (editing === "new" ? "گروه جدید" : "ویرایش گروه") : "گروه‌های فعالیت"}
    sheet className="groups-dialog" onClose={onClose}>
    <div className="groups-panel">
      {error && !removing && <p className="poll-error" role="alert">{error}</p>}
      {editing ? <form className="groups-panel" onSubmit={submit}>
        <label className="group-field">نام گروه<input required maxLength={55} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <fieldset className="group-color-picker"><legend>رنگ گروه</legend>
          <div>{groupColors.map((value, index) => <button key={value} type="button" aria-label={["سبزآبی", "نارنجی", "بنفش", "آبی روشن", "زرد", "صورتی", "سبز", "آبی"][index]}
            aria-pressed={Math.max(0, color) === index} onClick={() => setColor(index)}><i style={{ backgroundColor: value }} /></button>)}</div>
        </fieldset>
        <fieldset className="group-members"><legend>اعضا</legend>
          {people.size === 0 && <p className="panel-empty">دانش‌آموزی برای انتخاب در فهرست نیست.</p>}
          {[...people].map(([id, label]) => {
            const previous = data.groups.find((g) => g.id === data.members.find((member) => member.userId === id)?.groupId);
            return <label className="group-member" key={id}>
              <input type="checkbox" checked={selection.includes(id)} onChange={(event) => {
                setSelection(event.target.checked ? [...selection, id] : selection.filter((value) => value !== id));
              }} />
              <span>{label}</span>{previous && <small>{previous.name}</small>}
            </label>;
          })}
        </fieldset>
        <div className="group-actions">
          <button type="button" className="quiet-action" disabled={busy} onClick={() => { setEditing(null); setError(""); }}>بازگشت</button>
          <button className="presentation-button poll-primary" disabled={busy || !name.trim()}>ذخیرهٔ گروه</button>
        </div>
      </form> : <>
        <div className="group-actions">
          <button className="presentation-button poll-primary" type="button" disabled={busy || data.groups.length >= 12} onClick={() => open("new")}>گروه جدید</button>
          {data.canCopy && <button className="presentation-button" type="button" disabled={busy} onClick={() => void save({ action: "copy" })}>کپی جلسهٔ قبل</button>}
        </div>
        {data.groups.map((group) => {
          const roster = data.members.filter((member) => member.groupId === group.id);
          return <article className="group-card" key={group.id}>
            <div><h3 style={{ color: groupColors[group.color] }}>{group.name}</h3><p>{roster.length.toLocaleString("fa-IR")} نفر{roster.length ? ` · ${roster.map((m) => m.name).join("، ")}` : ""}</p></div>
            <div className="group-card-actions">
              <button className="quiet-action" type="button" aria-label={`ویرایش ${group.name}`} onClick={() => open(group)}><Icon name="pen" size={17} /></button>
              <button className="quiet-action remove-action" type="button" aria-label={`حذف گروه ${group.name}`} aria-haspopup="dialog"
                disabled={busy} onClick={() => { setError(""); setRemoving(group); }}><Icon name="trash" size={17} /></button>
            </div>
          </article>;
        })}
        {data.groups.length > 0 && unassigned.length > 0 && <button className="quiet-action" type="button" disabled={busy}
          onClick={() => void save({ action: "balance", members: unassigned })}>تقسیم متوازن {unassigned.length.toLocaleString("fa-IR")} نفر بدون گروه</button>}
        {data.groups.length === 0 && <p className="panel-empty">هنوز گروهی ساخته نشده است.</p>}
      </>}
    </div>
  </RoomDialog>
    {removing && <RemoveDialog title="حذف گروه" name={removing.name}
      description="چت گروه حذف می‌شود و اعضا به گفت‌وگوی عمومی برمی‌گردند." busy={busy} error={error}
      onClose={() => { setError(""); setRemoving(null); }} onRemove={() => void save({ action: "delete", id: removing.id })} />}
  </>;
}
