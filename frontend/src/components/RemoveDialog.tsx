import { RoomDialog } from "./RoomDialog";

export function RemoveDialog({ title, name, description, onClose, onRemove, busy, error }: {
  title: string; name: string; description: string; onClose: () => void; onRemove: () => void; busy: boolean; error: string;
}) {
  return <RoomDialog title={title} sheet className="remove-dialog" onClose={() => { if (!busy) onClose(); }}>
    <div className="remove-dialog-content" aria-busy={busy}>
      <strong>{name}</strong>
      <p>{description}</p>
      {error && <p className="poll-error" role="alert">{error}</p>}
      <div className="remove-dialog-actions">
        <button className="quiet-action" type="button" disabled={busy} onClick={onClose}>انصراف</button>
        <button className="remove-confirm" type="button" disabled={busy} onClick={onRemove}>{busy ? "در حال حذف…" : title}</button>
      </div>
    </div>
  </RoomDialog>;
}
