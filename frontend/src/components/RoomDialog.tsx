import { useEffect, useId, useRef, type ReactNode } from "react";
import { Icon } from "./Icon";

export function RoomDialog({ title, children, onClose, wide = false, sheet = false, className = "" }: {
  title: string; children: ReactNode; onClose: () => void; wide?: boolean; sheet?: boolean; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, []);
  return (
    <dialog ref={ref} className={["room-dialog", wide && "room-dialog-wide", sheet && "room-dialog-sheet", className].filter(Boolean).join(" ")} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="room-dialog-shell">
        <header className="panel-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="بستن پنجره" onClick={onClose}><Icon name="close" size={18} /></button>
        </header>
        <div className="room-dialog-body">{children}</div>
      </div>
    </dialog>
  );
}
