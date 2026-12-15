import { useState, type CSSProperties } from "react";
import { boardObjectNode, type BoardText } from "../boardObjects";
import { Icon } from "./Icon";

export function BoardTextEditor({ item, scale, position, onClose, onSave }: {
  item: BoardText; scale: number; position: CSSProperties; onClose: () => void; onSave: (item: BoardText) => void;
}) {
  const [text, setText] = useState(item.text);
  const [saving, setSaving] = useState(false);
  const draft = { ...item, text };
  const typeface = draft.font === "sans" ? '"Board Sans", Vazir, sans-serif'
    : draft.font === "serif" ? '"Board Serif", Vazir, serif' : "Vazir, sans-serif";

  async function save() {
    if (!text.trim() || saving) return;
    setSaving(true);
    const measure = boardObjectNode(draft).firstElementChild as HTMLDivElement;
    await document.fonts.load(`${draft.font === "vazir-bold" ? 700 : 400} ${draft.size}px ${typeface}`, text).catch(() => undefined);
    Object.assign(measure.style, { position: "absolute", left: "0", top: "0", visibility: "hidden", width: `${draft.w}px` });
    document.body.append(measure);
    const h = Math.min(4096, Math.max(draft.h, measure.scrollHeight + 3));
    measure.remove();
    onSave({ ...draft, h });
  }

  return <form className="board-text-inline" style={position} onSubmit={(event) => { event.preventDefault(); void save(); }}
    onKeyDown={(event) => {
      if (event.key === "Escape") { event.stopPropagation(); event.preventDefault(); if (!saving) onClose(); }
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void save(); }
    }}>
    <textarea autoFocus rows={2} maxLength={1600} aria-label="متن تخته" placeholder="بنویسید…" dir={draft.dir} value={text}
      style={{ color: draft.color, textAlign: draft.align, fontFamily: typeface, fontSize: Math.max(16, draft.size * scale), fontWeight: draft.font === "vazir-bold" ? 700 : 400 }}
      onChange={(event) => setText(event.target.value)} />
    <div className="board-text-inline-actions">
      <button type="submit" className="quiet-action" disabled={saving || !text.trim()} title="ثبت متن" aria-label="ثبت متن"><Icon name="check" size={18} /></button>
      <button type="button" className="quiet-action" disabled={saving} title="انصراف" aria-label="انصراف از متن" onClick={onClose}><Icon name="close" size={18} /></button>
    </div>
  </form>;
}
