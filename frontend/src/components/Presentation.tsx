import { lazy, memo, Suspense, useCallback, useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { RoomEvent, type Room } from "livekit-client";
import { Icon } from "./Icon";
import { RoomDialog } from "./RoomDialog";
import { GestureView, ImmersiveView } from "./GestureView";
import { boardHome, InfiniteBoard } from "./InfiniteBoard";
import { BoardTextTools } from "./BoardTextTools";
import { defaultBoardText, objectColors, shapes, type BoardTextStyle, type BoardTool } from "../boardObjects";

const Slide = lazy(() => import("./SlidePage"));

type Point = [number, number];
type Stroke = { id: string; color: string; width: number; points: Point[] };
type Asset = { id: string; name: string; mime: string };
type InkHistory = { undo: boolean; redo: boolean };
type Surface = {
  mode: "board" | "document" | "hidden";
  assetId: string | null;
  surface: string | null;
  page: number;
  revision: number;
  assets: Asset[];
  strokes: Stroke[];
  history?: InkHistory;
};
type Delta = { revision: number; surface: string; history?: InkHistory } & ({ stroke: Stroke } | { erased: string });

const errors: Record<string, string> = {
  pdf_invalid: "این PDF خوانده نشد. اگر رمز دارد، نسخهٔ بدون رمز آن را بارگذاری کنید.",
  pdf_busy: "نمایشگر مشغول آماده‌سازی فایل دیگری است. دوباره تلاش کنید.",
  unsupported_file: "از PDF، PPTX یا تصویر PNG، JPG و WebP استفاده کنید.",
  conversion_failed: "پاورپوینت باز نشد. همان فایل را به صورت PDF ذخیره و بارگذاری کنید.",
  conversion_busy: "سرور در حال آماده کردن اسلاید دیگری است. دوباره تلاش کنید.",
  storage_limit: "ظرفیت فایل‌های این جلسه پر شده است. یکی از فایل‌های جلسه را حذف کنید.",
  stroke_limit: "ظرفیت نوشته‌های این صفحه پر شده است. بخشی از نوشته‌ها را پاک کنید.",
  page_changed: "صفحه عوض شد. روی صفحه فعلی دوباره بنویسید.",
  history_empty: "تغییر دیگری برای واگرد یا انجام دوباره وجود ندارد.",
  object_changed: "این شیء تغییر کرده است. دوباره آن را انتخاب کنید.",
  object_limit: "ظرفیت اشیای این تخته پر شده است.",
  invalid_object: "اندازه یا محتوای شیء معتبر نیست.",
};

const StrokeMark = memo(function StrokeMark({ stroke }: { stroke: Stroke }) {
  const points = stroke.points;
  if (points.length === 0) return null;
  const coordinates = points.map(([x, y]) => `${x * 1000},${y * 1000}`);
  if (coordinates.length === 1) coordinates.push(`${points[0][0] * 1000 + .01},${points[0][1] * 1000}`);
  return <polyline points={coordinates.join(" ")} fill="none" stroke={stroke.color} strokeWidth={stroke.width}
    strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />;
});

function hitsStroke(stroke: Stroke, point: Point, rect: DOMRect) {
  const x = point[0] * rect.width;
  const y = point[1] * rect.height;
  return stroke.points.some(([sx, sy], index) => {
    const previous = stroke.points[Math.max(0, index - 1)];
    const ax = previous[0] * rect.width;
    const ay = previous[1] * rect.height;
    const dx = sx * rect.width - ax;
    const dy = sy * rect.height - ay;
    const length = dx * dx + dy * dy;
    const fraction = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
    return Math.hypot(x - (ax + fraction * dx), y - (ay + fraction * dy)) < 14;
  });
}

export function Presentation({ room, token, sid, active, canEdit, immersive, onImmersiveChange, onVisibility, onUpload }: {
  room: Room; token: string; sid: string; active: boolean; canEdit: boolean; onVisibility: (visible: boolean) => void;
  immersive: boolean; onImmersiveChange: (open: boolean) => void;
  onUpload: () => void;
}) {
  const api = `/api/v1/sessions/${encodeURIComponent(sid)}/presentation`;
  const [state, setState] = useState<Surface | null>(null);
  const snapshot = useRef<Surface | null>(null);
  const revision = useRef(-1);
  const refreshing = useRef(false);
  const requested = useRef(false);
  const live = useRef(true);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [pane, setPane] = useState<"board" | "files">("board");
  const [menuOpen, setMenuOpen] = useState(false);
  const [tool, setTool] = useState<BoardTool>("pan");
  const [penOpen, setPenOpen] = useState(false);
  const [shapesOpen, setShapesOpen] = useState(false);
  const [textOpen, setTextOpen] = useState(false);
  const [textStyle, setTextStyle] = useState(defaultBoardText);
  const penMenu = useId();
  const penButton = useRef<HTMLButtonElement>(null);
  const textButton = useRef<HTMLButtonElement>(null);
  const shapesButton = useRef<HTMLButtonElement>(null);
  const toolRack = useRef<HTMLDivElement>(null);
  const [stepping, setStepping] = useState(false);
  const historyPending = useRef(false);
  const [boardView, setBoardView] = useState(boardHome);
  const [color, setColor] = useState(defaultBoardText.color);
  const [width, setWidth] = useState(3);
  const [draft, setDraft] = useState<Stroke | null>(null);
  const [pending, setPending] = useState<{ surface: string; stroke: Stroke }[]>([]);
  const erased = useRef(new Set<string>());
  const [hiddenInk, setHiddenInk] = useState<ReadonlySet<string>>(new Set());
  const erasing = useRef<number | null>(null);
  const eraseGesture = useRef<string | null>(null);
  const drawing = useRef<{ pointer: number; surface: string; stroke: Stroke } | null>(null);
  const queue = useRef(Promise.resolve());
  const [paper, setPaper] = useState({ assetId: "", page: 0, count: 0, ratio: 4 / 3 });

  const refresh = useCallback(async (): Promise<void> => {
    if (refreshing.current) { requested.current = true; return; }
    refreshing.current = true;
    try {
      const res = await fetch(`${api}?tiled=1&since=${revision.current}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
      if (res.status === 204 || !res.ok || !live.current) return;
      const next = await res.json() as Surface;
      if (next.revision < revision.current || !live.current) return;
      revision.current = next.revision;
      snapshot.current = next;
      setState(next);
    } catch {
      // Reconnection or the next status check will restore the shared view.
    } finally {
      refreshing.current = false;
      if (requested.current && live.current) {
        requested.current = false;
        void refresh();
      }
    }
  }, [api, token]);

  const applyDelta = useCallback((delta: Delta | undefined) => {
    if (!delta) return false;
    if (delta.revision <= revision.current) return true;
    const current = snapshot.current;
    if (!current || delta.revision !== current.revision + 1) return false;
    const board = current.mode === "board";
    if (board ? delta.surface !== "board" && !delta.surface.startsWith("board:") : delta.surface !== current.surface) return false;
    const strokes = board ? current.strokes : "erased" in delta ? current.strokes.filter((stroke) => stroke.id !== delta.erased)
      : current.strokes.some((stroke) => stroke.id === delta.stroke.id) ? current.strokes : [...current.strokes, delta.stroke];
    const next = { ...current, revision: delta.revision, strokes, history: delta.history ?? current.history };
    revision.current = next.revision;
    snapshot.current = next;
    setState(next);
    return true;
  }, []);

  useEffect(() => {
    live.current = true;
    let signalTimer: number | undefined;
    const notify = (payload: Uint8Array, participant?: unknown, _kind?: unknown, topic?: string) => {
      if (topic !== "presentation" || participant) return;
      try {
        const message = JSON.parse(new TextDecoder().decode(payload)) as { change?: Delta };
        if (applyDelta(message.change)) return;
      } catch {
        // A full snapshot repairs a missing or unusable update.
      }
      if (signalTimer !== undefined) return;
      signalTimer = window.setTimeout(() => { signalTimer = undefined; void refresh(); }, 120);
    };
    const ready = () => void refresh();
    room.on(RoomEvent.DataReceived, notify);
    room.on(RoomEvent.Reconnected, ready);
    const poll = window.setInterval(ready, 10000);
    void refresh();
    return () => {
      live.current = false;
      room.off(RoomEvent.DataReceived, notify);
      room.off(RoomEvent.Reconnected, ready);
      window.clearTimeout(signalTimer);
      window.clearInterval(poll);
    };
  }, [room, refresh, applyDelta]);

  useEffect(() => {
    drawing.current = null;
    erasing.current = null;
    setDraft(null);
    setPenOpen(false);
    setShapesOpen(false);
    setTextOpen(false);
  }, [immersive, active, canEdit, state?.surface]);
  useEffect(() => {
    setTool("pan");
  }, [canEdit, state?.surface]);
  useEffect(() => {
    if (!penOpen && !shapesOpen && !textOpen) return;
    const dismiss = (event: globalThis.PointerEvent) => {
      if (!toolRack.current?.contains(event.target as Node)) {
        setPenOpen(false); setShapesOpen(false);
        if (!(event.target instanceof Element && event.target.closest(".board-text-inline"))) setTextOpen(false);
      }
    };
    document.addEventListener("pointerdown", dismiss, true);
    return () => document.removeEventListener("pointerdown", dismiss, true);
  }, [penOpen, shapesOpen, textOpen]);
  useEffect(() => {
    if (state?.mode === "board") setPane("board");
    if (state?.mode === "document") setPane("files");
  }, [state?.mode]);

  const selected = state?.mode === "document" ? state.assets.find((item) => item.id === state.assetId) : undefined;
  const assetId = selected?.id ?? "";
  const loaded = state?.mode === "board" || (Boolean(assetId) && paper.assetId === assetId && paper.page === state?.page);
  const pageCount = paper.assetId === assetId ? paper.count : 0;
  const ratio = state?.mode === "board" ? 4 / 3 : paper.assetId === assetId ? paper.ratio : 4 / 3;
  const onSlideReady = useCallback((page: number, count: number, ratioValue: number) => {
    setPaper({ assetId, page, count, ratio: ratioValue });
  }, [assetId]);

  function commit(data: object, completed?: (saved: boolean) => void) {
    queue.current = queue.current.then(async () => {
      if (!live.current) return;
      setError("");
      let received = false;
      let saved = false;
      try {
        const res = await fetch(api, {
          method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(data),
        });
        if (!res.ok) {
          const report = await res.json().catch(() => ({}));
          throw new Error(errors[report.error] || "تغییر ذخیره نشد. دوباره تلاش کنید.");
        }
        const result = await res.json() as { change?: Delta };
        saved = true;
        if (live.current) received = applyDelta(result.change);
      } catch (reason) {
        if (live.current) setError((reason as Error).message);
      } finally {
        if (!received) await refresh();
        if (live.current) completed?.(saved);
      }
    });
  }

  async function upload(file: File) {
    if (file.size > 8 * 1024 * 1024) { setError("حداکثر حجم هر فایل ۸ مگابایت است."); return; }
    setUploading(true);
    setError("");
    try {
      const res = await fetch(`${api}/files`, {
        method: "POST", body: file,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream", "X-Presentation-Name": encodeURIComponent(file.name) },
      });
      if (!res.ok) {
        const report = await res.json().catch(() => ({}));
        throw new Error(errors[report.error] || "فایل بارگذاری نشد. دوباره تلاش کنید.");
      }
      await refresh();
      if (live.current) {
        setLibraryOpen(false);
        onUpload();
      }
    } catch (reason) {
      if (live.current) setError((reason as Error).message);
    } finally {
      if (live.current) setUploading(false);
    }
  }

  function pointOn(event: PointerEvent<SVGSVGElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    const percent = (value: number) => Math.round(Math.max(0, Math.min(1, value)) * 10000) / 10000;
    return [percent((event.clientX - rect.left) / rect.width), percent((event.clientY - rect.top) / rect.height)];
  }

  function down(event: PointerEvent<SVGSVGElement>) {
    if (!active || !canEdit || !loaded || tool === "pan" || !state?.surface || !event.isPrimary || event.button !== 0 || drawing.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === "erase") {
      erasing.current = event.pointerId;
      eraseGesture.current = crypto.randomUUID();
      eraseAt(event);
      return;
    }
    const point = pointOn(event);
    const stroke = { id: crypto.randomUUID(), points: [point], color, width };
    drawing.current = { pointer: event.pointerId, surface: state.surface, stroke };
    setDraft(stroke);
  }

  function eraseAt(event: PointerEvent<SVGSVGElement>) {
    if (!state?.surface) return;
    const point = pointOn(event);
    const rect = event.currentTarget.getBoundingClientRect();
    const hit = [...state.strokes].reverse().find((stroke) => !erased.current.has(stroke.id) && hitsStroke(stroke, point, rect));
    if (!hit) return;
    erased.current.add(hit.id);
    setHiddenInk(new Set(erased.current));
    commit({ action: "erase", surface: state.surface, id: hit.id, gesture: eraseGesture.current }, () => {
      erased.current.delete(hit.id);
      setHiddenInk(new Set(erased.current));
    });
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    if (erasing.current === event.pointerId) { eraseAt(event); return; }
    const active = drawing.current;
    if (!active || active.pointer !== event.pointerId) return;
    const point = pointOn(event);
    const points = active.stroke.points;
    const last = points[points.length - 1];
    if (Math.hypot(point[0] - last[0], point[1] - last[1]) < .002) return;
    const sampled = points.length < 320 ? points : points.filter((_, index) => index % 2 === 0);
    active.stroke = { ...active.stroke, points: [...sampled, point] };
    setDraft(active.stroke);
  }

  function finish(event: PointerEvent<SVGSVGElement>, cancel = false) {
    if (erasing.current === event.pointerId) erasing.current = null;
    const active = drawing.current;
    if (!active || active.pointer !== event.pointerId) return;
    drawing.current = null;
    setDraft(null);
    if (cancel || active.surface !== state?.surface) return;
    const { surface, stroke } = active;
    setPending((current) => [...current, { surface, stroke }]);
    commit({ action: "stroke", surface, ...stroke }, () => setPending((current) => current.filter((entry) => entry.stroke.id !== stroke.id)));
  }

  const shared = state?.mode === "board" || state?.mode === "document";
  const visible = state?.mode === (pane === "board" ? "board" : "document");
  useEffect(() => { onVisibility(shared); }, [shared, onVisibility]);

  function changeTool(next: BoardTool) {
    drawing.current = null;
    erasing.current = null;
    setDraft(null);
    setTool(next);
    if (next !== "pen") setPenOpen(false);
    if (next !== "text") setTextOpen(false);
    setShapesOpen(false);
  }

  function stepHistory(action: "undo" | "redo") {
    if (!active || !canEdit || !state?.surface || !state.history?.[action] || historyPending.current) return false;
    historyPending.current = true;
    setStepping(true);
    commit({ action, surface: state.surface }, () => {
      historyPending.current = false;
      setStepping(false);
    });
    return true;
  }

  function turnPage(page: number) {
    if (!state || !loaded || page < 1 || page > pageCount || page === state.page) return;
    changeTool("pan");
    commit({ action: "page", page, surface: state.surface });
  }

  async function download(file?: Asset) {
    if (exporting) return;
    setExporting(file?.id ?? "board");
    setError("");
    try {
      await queue.current;
      const { exportPresentation } = await import("../exportPresentation");
      await exportPresentation(api, token, file);
    } catch {
      setError("خروجی ارائه آماده نشد. دوباره تلاش کنید.");
    } finally {
      setExporting(null);
    }
  }

  const title = pane === "board" ? "تخته سفید" : selected?.name || "فایل‌های جلسه";
  const drawingEnabled = active && canEdit && tool !== "pan";
  const selectedShape = shapes.find((item) => item.type === tool);
  const tools = canEdit && visible && <div className="drawing-toolbar">
    <div ref={toolRack} className="drawing-rack" role="group" aria-label="ابزارهای تخته و ارائه">
      <button type="button" className="quiet-action" aria-label="جابجایی بوم" title="جابجایی بوم" aria-pressed={tool === "pan"}
        onClick={() => changeTool("pan")}><Icon name="hand" size={19} /></button>
      {state?.mode === "board" && <button type="button" className="quiet-action" aria-label="انتخاب و تغییر اندازه" title="انتخاب و تغییر اندازه"
        aria-pressed={tool === "select"} onClick={() => changeTool("select")}><Icon name="select" size={19} /></button>}
      <button ref={penButton} type="button" className="quiet-action drawing-pen" aria-label="مداد و تنظیمات قلم" title="مداد و تنظیمات قلم"
        aria-expanded={penOpen} aria-controls={penOpen ? penMenu : undefined} data-current={tool === "pen" || undefined}
        disabled={!loaded} onClick={() => { changeTool("pen"); setPenOpen((open) => !open); }}>
        <Icon name="pen" size={19} /><i style={{ backgroundColor: color }} aria-hidden="true" />
      </button>
      <button type="button" className="quiet-action" aria-label="پاک‌کن" title="پاک‌کن" aria-pressed={tool === "erase"}
        disabled={!loaded} onClick={() => changeTool("erase")}><Icon name="erase" size={19} /></button>
      {state?.mode === "board" && <>
        <button ref={textButton} type="button" className="quiet-action" aria-label="افزودن متن" title="افزودن متن"
          aria-expanded={textOpen} data-current={tool === "text" || textOpen || undefined}
          onClick={() => { changeTool("text"); setTextOpen((open) => !open); }}><Icon name="text" size={19} /></button>
        <button ref={shapesButton} type="button" className="quiet-action" aria-label="اشکال هندسی" title="اشکال هندسی"
          data-current={Boolean(selectedShape) || undefined} aria-expanded={shapesOpen} onClick={() => {
            setPenOpen(false); setTextOpen(false); setShapesOpen((open) => !open);
          }}><Icon name={selectedShape?.type ?? "rectangle"} size={19} /></button>
      </>}
      <div className="drawing-history" role="group" aria-label="تاریخچهٔ تغییرات">
        <button type="button" className="quiet-action" aria-label="واگرد" title="واگرد (Ctrl/⌘+Z)"
          disabled={!loaded || stepping || !state?.history?.undo} onClick={() => stepHistory("undo")}><Icon name="undo" size={19} /></button>
        <button type="button" className="quiet-action" aria-label="انجام دوباره" title="انجام دوباره (Ctrl/⌘+Shift+Z)"
          disabled={!loaded || stepping || !state?.history?.redo} onClick={() => stepHistory("redo")}><Icon name="redo" size={19} /></button>
      </div>
      {penOpen && <div id={penMenu} className="drawing-palette" role="group" aria-label="تنظیمات مداد">
        <div className="drawing-swatches" role="group" aria-label="رنگ قلم">
          {objectColors.map(([value, label]) => <button key={value} type="button" className="quiet-action" aria-label={label}
            title={label} aria-pressed={color === value} onClick={() => setColor(value)}>
            <i style={{ backgroundColor: value }} aria-hidden="true" />
          </button>)}
        </div>
        <div className="drawing-widths" role="group" aria-label="ضخامت قلم">
          {([3, 6] as const).map((size) => <button key={size} type="button" className="quiet-action" aria-pressed={width === size}
            onClick={() => setWidth(size)}><i className={size === 6 ? "pen-sample pen-sample-wide" : "pen-sample"} aria-hidden="true" />
            {size === 3 ? "قلم معمولی" : "قلم پهن"}</button>)}
        </div>
        <label className="pen-width-control"><Icon name="line" size={18} />
          <input type="range" min={1} max={24} value={width} aria-label="ضخامت دلخواه قلم" onChange={(event) => setWidth(event.currentTarget.valueAsNumber)} />
          <output>{width.toLocaleString("fa-IR")}</output>
        </label>
      </div>}
      {textOpen && <BoardTextTools style={textStyle} onChange={setTextStyle} />}
      {shapesOpen && <div className="drawing-palette shape-palette" role="group" aria-label="انتخاب شکل">
        {shapes.map(({ type, label }) => <button key={type} type="button" className="quiet-action" aria-label={label} title={label}
          aria-pressed={tool === type} onClick={() => changeTool(type)}><Icon name={type} size={19} /><span>{label}</span></button>)}
      </div>}
    </div>
  </div>;
  const pages = selected && state && pageCount > 1 && <div className="presentation-pagination">
    {canEdit ? <>
      <button type="button" className="quiet-action" aria-label="صفحهٔ قبلی" disabled={state.page <= 1 || !loaded}
        onClick={() => turnPage(state.page - 1)}><Icon name="previous" size={17} /></button>
      <select className="presentation-page-select" aria-label="رفتن به صفحه" value={state.page} disabled={!loaded}
        onChange={(event) => turnPage(Number(event.target.value))}>
        {Array.from({ length: pageCount }, (_, i) => i + 1).map((page) => (
          <option key={page} value={page}>{page.toLocaleString("fa-IR")} از {pageCount.toLocaleString("fa-IR")}</option>
        ))}
      </select>
      <button type="button" className="quiet-action" aria-label="صفحهٔ بعدی" disabled={!loaded || state.page >= pageCount}
        onClick={() => turnPage(state.page + 1)}><Icon name="next" size={17} /></button>
    </> : <span>صفحه {state.page.toLocaleString("fa-IR")} از {pageCount.toLocaleString("fa-IR")}</span>}
  </div>;
  const canvas = visible && state && <div className="presentation-surface" tabIndex={canEdit ? 0 : undefined}
    onPointerDown={(event) => {
      if (canEdit && event.pointerType !== "touch" &&
          !(event.target instanceof Element && event.target.closest("button,input,textarea,select,[contenteditable]"))) {
        event.currentTarget.focus({ preventScroll: true });
      }
    }}>
    {state.mode === "board" ? <InfiniteBoard api={api} token={token} revision={state.revision}
      tool={drawingEnabled ? tool : "pan"} color={color} penWidth={width} commit={commit} view={boardView} onView={setBoardView}
      textStyle={textStyle} onTextEdit={(style: BoardTextStyle) => { setTextStyle(style); setTextOpen(true); }}
      onSelect={() => changeTool("select")} /> :
    <GestureView key={state.surface} label={title} drawing={drawingEnabled}>
      <div className="presentation-paper" style={{ "--paper-ratio": ratio } as CSSProperties}>
        {selected && <Suspense fallback={<p className="presentation-loading">در حال باز کردن فایل…</p>}>
          <Slide key={selected.id} url={`${api}/files/${selected.id}`} token={token} mime={selected.mime} page={state.page} onReady={onSlideReady} />
        </Suspense>}
        {loaded && <svg className="presentation-ink" aria-hidden="true" viewBox="0 0 1000 1000" preserveAspectRatio="none" data-draw={drawingEnabled || undefined}
          onPointerDown={down} onPointerMove={move} onPointerUp={finish} onPointerCancel={(event) => finish(event, true)} onLostPointerCapture={(event) => finish(event, true)}>
          {state.strokes.filter((stroke) => !hiddenInk.has(stroke.id)).map((stroke) => <StrokeMark key={stroke.id} stroke={stroke} />)}
          {pending.filter((entry) => entry.surface === state.surface && !state.strokes.some((stroke) => stroke.id === entry.stroke.id)).map(({ stroke }) => <StrokeMark key={stroke.id} stroke={stroke} />)}
          {draft && <StrokeMark stroke={draft} />}
        </svg>}
      </div>
    </GestureView>}
  </div>;

  return (
    <section className="presentation-deck" data-board-view={pane === "board" || undefined} aria-label="تخته و اسلاید" onKeyDown={(event) => {
      if (event.key === "Escape" && (penOpen || shapesOpen || textOpen)) {
        event.preventDefault(); event.stopPropagation();
        (penOpen ? penButton : textOpen ? textButton : shapesButton).current?.focus();
        setPenOpen(false); setShapesOpen(false); setTextOpen(false);
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.repeat ||
        event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      const key = event.code;
      if (key !== "KeyZ" && key !== "KeyY") return;
      if (stepHistory(key === "KeyY" || event.shiftKey ? "redo" : "undo")) event.preventDefault();
    }}>
      <header className="presentation-bar">
        <div className="presentation-segments" role="group" aria-label="نوع ارائه">
          {([["board", "pen", "تخته"], ["files", "file", "فایل‌ها"]] as const).map(([value, icon, label]) => (
            <button key={value} type="button" className="quiet-action" aria-pressed={pane === value} onClick={() => {
              if (pane === value) return;
              changeTool("pan"); setLibraryOpen(false); setError(""); setPane(value);
            }}><Icon name={icon} size={17} />{label}</button>
          ))}
        </div>
        <div className="presentation-actions">
          {visible && (pane === "board" || selected) && <button type="button" className="quiet-action" disabled={Boolean(exporting)}
            aria-busy={Boolean(exporting)} aria-label={pane === "board" ? "دانلود تخته" : "دانلود فایل با یادداشت‌ها"}
            title={pane === "board" ? "دانلود تخته" : "دانلود فایل با یادداشت‌ها"} onClick={() => void download(selected)}>
            <Icon name="download" size={18} />
          </button>}
          {visible && <button type="button" className="quiet-action" aria-label="تمام‌صفحهٔ ارائه" onClick={() => onImmersiveChange(true)}><Icon name="expand" size={18} /></button>}
          {canEdit && pane === "files" && visible && <button type="button" className="quiet-action" aria-label="مدیریت فایل‌های جلسه" title="مدیریت فایل‌های جلسه"
            onClick={() => { setError(""); setLibraryOpen(true); }}><Icon name="file" size={18} /></button>}
          {canEdit && visible && <button type="button" className="quiet-action" aria-label="منوی ارائه" title="منوی ارائه" aria-haspopup="dialog" onClick={() => setMenuOpen(true)}><Icon name="menu" size={20} /></button>}
        </div>
      </header>

      {canEdit && state && menuOpen && <RoomDialog title="ارائه" sheet onClose={() => setMenuOpen(false)}>
        <div className="class-action-list">
          {visible && <button type="button" onClick={() => { changeTool("pan"); setMenuOpen(false); commit({ action: "hidden" }); }}><Icon name="close" size={19} /> بستن ارائه</button>}
          {visible && loaded && <div className="ink-settings-body">
            <button type="button" className="clear-ink" disabled={state.mode !== "board" && !state.strokes.length} onClick={() => {
              if (window.confirm(state.mode === "board" ? "همهٔ نوشته‌های تخته پاک شوند؟" : "همهٔ نوشته‌های همین صفحه پاک شوند؟")) {
                commit({ action: "clear", surface: state.surface });
                setMenuOpen(false);
              }
            }}>{state.mode === "board" ? "پاک‌کردن کل تخته" : "پاک‌کردن نوشته‌های صفحه"}</button>
          </div>}
        </div>
      </RoomDialog>}

      {canEdit && state && pane === "files" && (libraryOpen || !visible) && (() => {
        const files = <div className="presentation-library">
            <button type="button" className="presentation-button library-upload" disabled={uploading} onClick={() => fileInput.current?.click()}>
              <Icon name="upload" size={18} /> {uploading ? "در حال آماده‌سازی فایل…" : "بارگذاری فایل"}
            </button>
            <input ref={fileInput} hidden type="file"
              accept=".pdf,.pptx,.png,.jpg,.jpeg,.webp,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,image/png,image/jpeg,image/webp"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void upload(file);
              }} />
            <p className="library-hint">PDF، پاورپوینت یا تصویر، حداکثر ۸ مگابایت</p>
            {uploading && <p className="library-hint" role="status">پس از آماده شدن، فایل روی صحنهٔ کلاس باز می‌شود.</p>}
            {error && <p className="presentation-error" role="alert">{error}</p>}
            {state.assets.length > 0 && <ul>{state.assets.map((item) => (
              <li key={item.id}>
                <button type="button" className="presentation-file" title={item.name} aria-current={item.id === selected?.id || undefined}
                  onClick={() => {
                    setLibraryOpen(false);
                    if (item.id !== selected?.id) commit({ action: "document", assetId: item.id });
                  }}>
                  <Icon name="file" size={18} /><bdi>{item.name}</bdi>{item.id === selected?.id && <span>در حال نمایش</span>}
                </button>
                <button type="button" className="presentation-button icon-only" disabled={Boolean(exporting)}
                  aria-label={`دانلود ${item.name} با یادداشت‌ها`} title="دانلود فایل با یادداشت‌ها" onClick={() => void download(item)}>
                  <Icon name="download" size={17} />
                </button>
                <button type="button" className="presentation-button icon-only" aria-label={`حذف ${item.name}`} onClick={() => {
                  if (window.confirm("این فایل و یادداشت‌های روی آن از جلسه حذف شود؟")) commit({ action: "delete", assetId: item.id });
                }}><Icon name="close" size={16} /></button>
              </li>
            ))}</ul>}
          </div>;
        return libraryOpen && visible
          ? <RoomDialog title="فایل‌های جلسه" sheet onClose={() => setLibraryOpen(false)}>{files}</RoomDialog>
          : files;
      })()}

      {error && !libraryOpen && !immersive && !(pane === "files" && !visible) && <p className="presentation-error" role="alert">{error}</p>}
      {!visible && (pane === "board" || !canEdit) && <div className="presentation-placeholder">
        {canEdit && pane === "board" && state
          ? <button type="button" className="presentation-button" onClick={() => commit({ action: "board" })}><Icon name="pen" size={18} /> باز کردن تخته</button>
          : !canEdit && <p className="stage-empty">{pane === "board" ? "تخته هنوز باز نشده است." : "فایلی در حال ارائه نیست."}</p>}
      </div>}

      {visible && state && (
        <>
          {immersive && active ? (
            <ImmersiveView label={title} onClose={() => onImmersiveChange(false)}>
              <div className="immersive-presentation">
                {canvas}
                {canEdit && <div className="immersive-presentation-controls">
                  {error && <p className="presentation-error" role="alert">{error}</p>}
                  {tools}{pages}
                </div>}
              </div>
            </ImmersiveView>
          ) : <>{tools}{canvas}{pages}</>}
        </>
      )}
    </section>
  );
}
