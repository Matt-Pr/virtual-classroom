import { memo, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { tileOffset, type Stroke } from "../replayModel";
import { Icon } from "./Icon";
import { BoardObjectMark } from "./BoardObjectMark";
import { BoardTextEditor } from "./BoardTextEditor";
import { hitsObject, useBoardObjects } from "./useBoardObjects";
import { objectColors, type BoardObject, type BoardTextStyle, type BoardTool } from "../boardObjects";

type Point = [number, number];
type TileStroke = Stroke & { tile: string };
export type BoardView = { x: number; y: number; zoom: number };
const width = 768;
const height = 576;
export const boardHome: BoardView = { x: width / 2, y: height / 2, zoom: 1 };
const tileKey = (x: number, y: number) => x === 0 && y === 0 ? "board" : `board:${x}:${y}`;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

const BoardMark = memo(function BoardMark({ stroke }: { stroke: TileStroke }) {
  if (stroke.element) return <BoardObjectMark element={stroke.element} />;
  const [col, row] = tileOffset(stroke.tile);
  const points = stroke.points.map(([x, y]) => [(col + x) * width, (row + y) * height]);
  if (points.length === 1) points.push([points[0][0] + .01, points[0][1]]);
  return <polyline points={points.map((point) => point.join(",")).join(" ")} fill="none" stroke={stroke.color}
    strokeWidth={stroke.width} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />;
});

function hits(stroke: TileStroke, [x, y]: Point, radius: number) {
  if (stroke.element) return hitsObject(stroke.element, [x, y], radius);
  const [col, row] = tileOffset(stroke.tile);
  return stroke.points.some(([px, py], i) => {
    const [qx, qy] = stroke.points[Math.max(0, i - 1)];
    const ax = (col + qx) * width, ay = (row + qy) * height;
    const dx = (px - qx) * width, dy = (py - qy) * height;
    const length = dx * dx + dy * dy;
    const fraction = length ? clamp(((x - ax) * dx + (y - ay) * dy) / length, 0, 1) : 0;
    return Math.hypot(x - ax - fraction * dx, y - ay - fraction * dy) < radius;
  });
}

export function InfiniteBoard({ api, token, revision, tool, color, penWidth, textStyle, onTextEdit, commit, view, onView, onSelect }: {
  api: string; token: string; revision: number; tool: BoardTool; color: string; penWidth: number;
  textStyle: BoardTextStyle; onTextEdit: (style: BoardTextStyle) => void;
  commit: (data: object, completed?: (saved: boolean) => void) => void;
  view: BoardView; onView: (view: BoardView) => void; onSelect: () => void;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const [[w, h], setSize] = useState<Point>([0, 0]);
  const [ink, setInk] = useState<TileStroke[]>([]);
  const [pending, setPending] = useState<TileStroke[]>([]);
  const [draft, setDraft] = useState<TileStroke | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [loadingError, setLoadingError] = useState(false);
  const erasing = useRef(new Set<string>());
  const drawing = useRef<TileStroke | null>(null);
  const gesture = useRef<string | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const pinching = useRef(false);
  const base = Math.max(w / (2 * width), h / (2 * height), Math.min(w / width, h / height), .01);
  const scale = base * view.zoom;
  const left = view.x - w / (2 * scale);
  const top = view.y - h / (2 * scale);
  const tiles: string[] = [];
  if (w && h) {
    for (let y = Math.max(-99999, Math.floor(top / height) - 1); y <= Math.min(99999, Math.floor((top + h / scale) / height) + 1); y++) {
      for (let x = Math.max(-99999, Math.floor(left / width) - 1); x <= Math.min(99999, Math.floor((left + w / scale) / width) + 1); x++) {
        tiles.push(tileKey(x, y));
      }
    }
  }
  const keys = tiles.join(",");
  const visible = new Set(tiles);
  const near = (element: BoardObject) => element.x + element.w >= left - 2 * width && element.x <= left + w / scale + 2 * width &&
    element.y + element.h >= top - 2 * height && element.y <= top + h / scale + 2 * height;

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setSize([entry.contentRect.width, entry.contentRect.height]));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!keys) return;
    const regions = new Set(keys.split(","));
    const controller = new AbortController();
    let timer: number;
    setInk((current) => current.filter((stroke) => stroke.element || regions.has(stroke.tile)));
    async function fetchTiles() {
      try {
        const response = await fetch(`${api}/board/tiles?keys=${encodeURIComponent(keys)}`, {
          headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, cache: "no-store",
        });
        if (!response.ok) throw new Error("board tiles");
        const rows = await response.json() as TileStroke[];
        if (!controller.signal.aborted) {
          setInk(rows);
          setLoadingError(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setLoadingError(true);
          timer = window.setTimeout(fetchTiles, 2000);
        }
      }
    }
    timer = window.setTimeout(fetchTiles, 65);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [api, token, keys, revision]);

  function transform(previous: Point, next: Point, factor = 1) {
    const zoom = clamp(view.zoom * factor, .67, 5);
    const nextScale = base * zoom;
    onView({
      zoom,
      x: clamp(view.x + (previous[0] - w / 2) / scale - (next[0] - w / 2) / nextScale, -99998 * width, 99998 * width),
      y: clamp(view.y + (previous[1] - h / 2) / scale - (next[1] - h / 2) / nextScale, -99998 * height, 99998 * height),
    });
  }
  const wheel = useRef<(event: WheelEvent) => void>(() => {});
  wheel.current = (event) => {
    const rect = canvas.current?.getBoundingClientRect();
    if (!rect) return;
    event.preventDefault();
    if (!event.ctrlKey && !event.metaKey) return;
    const step = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? h : 1;
    const point: Point = [event.clientX - rect.left, event.clientY - rect.top];
    transform(point, point, Math.exp(-event.deltaY * step / 350));
  };
  useEffect(() => {
    const element = canvas.current;
    const listener = (event: WheelEvent) => wheel.current(event);
    element?.addEventListener("wheel", listener, { passive: false });
    return () => element?.removeEventListener("wheel", listener);
  }, []);

  useEffect(() => {
    drawing.current = null;
    gesture.current = null;
    pointers.current.clear();
    pinching.current = false;
    setDraft(null);
  }, [tool]);

  const objects = useBoardObjects({
    ink: ink.filter((entry) => !hidden.has(entry.id) && (!entry.element || near(entry.element))),
    tool, color, penWidth, scale, textStyle, onTextEdit, commit,
    erase: (item) => {
      const source = ink.find((stroke) => stroke.id === item.id && stroke.element);
      if (source) removeMark(source);
    },
  });

  function pointFor(event: { currentTarget: HTMLDivElement; clientX: number; clientY: number }): Point {
    const rect = event.currentTarget.getBoundingClientRect();
    return [event.clientX - rect.left, event.clientY - rect.top];
  }
  function world([x, y]: Point): Point {
    return [left + x / scale, top + y / scale];
  }
  function local([x, y]: Point, tile: string): Point {
    const [col, row] = tileOffset(tile);
    return [Math.round((x / width - col) * 10000) / 10000, Math.round((y / height - row) * 10000) / 10000];
  }
  function start(at: Point, from = at) {
    const tile = tileKey(Math.floor(at[0] / width), Math.floor(at[1] / height));
    const previous = local(from, tile);
    const points = previous.every((n) => n >= -1 && n <= 2) ? [previous, local(at, tile)] : [local(at, tile)];
    const stroke = { id: crypto.randomUUID(), tile, points: from === at ? [local(at, tile)] : points, color, width: penWidth };
    drawing.current = stroke;
    setDraft(stroke);
  }
  function save(stroke: TileStroke) {
    setPending((current) => [...current, stroke]);
    commit({ action: "stroke", surface: stroke.tile, id: stroke.id, color: stroke.color, width: stroke.width, points: stroke.points, gesture: gesture.current }, (saved) => {
      if (saved) setInk((current) => current.some((item) => item.id === stroke.id) ? current : [...current, stroke]);
      setPending((current) => current.filter((item) => item.id !== stroke.id));
    });
  }
  function erase(at: Point) {
    const stroke = [...ink, ...pending].reverse().find((item) => (item.element ? near(item.element) : visible.has(item.tile)) &&
      !erasing.current.has(item.id) && hits(item, at, 14 / scale));
    if (!stroke) return;
    removeMark(stroke);
  }
  function removeMark(stroke: TileStroke) {
    erasing.current.add(stroke.id);
    setHidden(new Set(erasing.current));
    commit({ action: "erase", surface: stroke.tile, id: stroke.id, gesture: tool === "erase" ? gesture.current : undefined,
      expected: stroke.element?.revision }, (saved) => {
      if (saved) setInk((current) => current.filter((item) => item.id !== stroke.id));
      erasing.current.delete(stroke.id);
      setHidden(new Set(erasing.current));
    });
  }
  function down(event: PointerEvent<HTMLDivElement>) {
    if (tool === "text" || event.button !== 0 || pointers.current.size >= 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = pointFor(event);
    if (!pointers.current.size && tool !== "pan") gesture.current = crypto.randomUUID();
    pointers.current.set(event.pointerId, point);
    if (pointers.current.size === 2) {
      pinching.current = true;
      drawing.current = null;
      objects.reset();
      setDraft(null);
    } else if (tool === "pen") start(world(point));
    else if (tool === "erase") erase(world(point));
    else if (tool !== "pan") objects.down(world(point));
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const after = pointFor(event);
    pointers.current.set(event.pointerId, after);
    if (pointers.current.size === 2) {
      const other = [...pointers.current].find(([id]) => id !== event.pointerId)![1];
      const center = (point: Point): Point => [(point[0] + other[0]) / 2, (point[1] + other[1]) / 2];
      const distance = (point: Point) => Math.max(1, Math.hypot(point[0] - other[0], point[1] - other[1]));
      transform(center(before), center(after), distance(after) / distance(before));
    } else if (tool === "pan" || pinching.current) transform(before, after);
    else if (tool === "erase") erase(world(after));
    else if (tool !== "pen") objects.move(world(after));
    else if (drawing.current) {
      const stroke = drawing.current;
      const point = local(world(after), stroke.tile);
      const last = stroke.points[stroke.points.length - 1];
      if (point.some((coordinate) => coordinate < -1 || coordinate > 2)) {
        save(stroke);
        const [col, row] = tileOffset(stroke.tile);
        start(world(after), [(col + last[0]) * width, (row + last[1]) * height]);
      } else if (Math.hypot(point[0] - last[0], point[1] - last[1]) > .001) {
        const sampled = stroke.points.length < 320 ? stroke.points : stroke.points.filter((_, index) => index % 2 === 0);
        drawing.current = { ...stroke, points: [...sampled, point] };
        setDraft(drawing.current);
      }
    }
  }
  function finish(event: PointerEvent<HTMLDivElement>, cancel = false) {
    if (!pointers.current.delete(event.pointerId)) return;
    const pinned = pinching.current;
    if (!pointers.current.size) pinching.current = false;
    if (tool !== "pen" && tool !== "pan" && tool !== "erase") {
      if (objects.finish(cancel || pinned) && tool !== "select") onSelect();
    }
    const stroke = drawing.current;
    if (!stroke) return;
    drawing.current = null;
    setDraft(null);
    if (!cancel) save(stroke);
  }

  const shown = new Map([...ink, ...pending].filter((stroke) =>
    (stroke.element ? near(stroke.element) : visible.has(stroke.tile)) && !hidden.has(stroke.id) && stroke.id !== objects.preview?.id)
    .map((stroke) => [stroke.id, stroke]));
  const selection = tool === "select" && objects.selected && !hidden.has(objects.selected.id) ? objects.selected : null;
  const moved = view.x !== boardHome.x || view.y !== boardHome.y || view.zoom !== 1;
  const grid = Math.max(6, 24 * scale);
  const editor = objects.editor;
  const editorWidth = Math.min(Math.max((editor?.element.w ?? 0) * scale, 180), Math.max(90, w - 12));
  return <div className="infinite-board">
    <div ref={canvas} className="infinite-board-canvas" role="region" aria-label="تخته سفید پیوسته" tabIndex={0} data-tool={tool}
      style={{ "--grid": `${grid}px`, "--grid-x": `${(-left * scale) % grid}px`, "--grid-y": `${(-top * scale) % grid}px` } as CSSProperties}
      onClick={(event) => { if (tool === "text" && !objects.editor) objects.down(world(pointFor(event))); }}
      onPointerDown={down} onPointerMove={move} onPointerUp={(event) => finish(event)}
      onPointerCancel={(event) => finish(event, true)} onLostPointerCapture={(event) => finish(event, true)}
      onKeyDown={(event) => {
        if (selection && (event.key === "Delete" || event.key === "Backspace")) { event.preventDefault(); objects.remove(); return; }
        if (selection && event.key === "Enter") { event.preventDefault(); objects.edit(); return; }
        if (selection && event.key === "Escape") { event.preventDefault(); objects.deselect(); return; }
        const delta: Record<string, Point> = { ArrowLeft: [48, 0], ArrowRight: [-48, 0], ArrowUp: [0, 48], ArrowDown: [0, -48] };
        if (delta[event.key]) { event.preventDefault(); transform([0, 0], delta[event.key]); }
      }}>
      {w > 0 && h > 0 && <svg aria-hidden="true" viewBox={`${left} ${top} ${w / scale} ${h / scale}`}>
        {[...shown.values()].map((stroke) => <BoardMark key={stroke.id} stroke={stroke} />)}
        {draft && <BoardMark stroke={draft} />}
        {objects.preview && <BoardObjectMark element={objects.preview.element} />}
        {selection && <g className="board-selection">
          <rect x={selection.element.x} y={selection.element.y} width={selection.element.w} height={selection.element.h}
            fill="none" stroke="#207860" strokeWidth={1.5} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
          {objects.handles.map((grip) => <circle key={`${grip.dx}:${grip.dy}`} cx={grip.x} cy={grip.y} r={Math.min(4.5 / scale, Math.min(selection.element.w, selection.element.h) / 4)}
            fill="white" stroke="#207860" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />)}
        </g>}
      </svg>}
    </div>
    {selection && <div className="board-object-actions" role="group" aria-label="ویرایش شیء انتخاب‌شده"
      data-top={(selection.element.y + selection.element.h - top) * scale > h - 68 || undefined}>
      {selection.element.type === "text" ? <button type="button" className="quiet-action" disabled={objects.saving} onClick={() => objects.edit()}>
        <Icon name="text" size={17} /> ویرایش متن
      </button> : <>
        <select aria-label="رنگ حاشیه" title="رنگ حاشیه" value={selection.element.color} disabled={objects.saving}
          onChange={(event) => objects.save({ ...selection, element: { ...selection.element, color: event.target.value } })}>
          {objectColors.map(([value, label]) => <option key={value} value={value}>خط {label}</option>)}
        </select>
        {selection.element.type !== "line" && selection.element.type !== "arrow" &&
          <select aria-label="رنگ داخل" title="رنگ داخل" value={selection.element.fill} disabled={objects.saving}
            onChange={(event) => objects.save({ ...selection, element: { ...selection.element, fill: event.target.value } as BoardObject })}>
            <option value="none">بدون رنگ داخل</option>
            {objectColors.map(([value, label]) => <option key={value} value={value}>داخل {label}</option>)}
          </select>}
        <select aria-label="ضخامت حاشیه" title="ضخامت حاشیه" value={selection.element.width} disabled={objects.saving}
          onChange={(event) => objects.save({ ...selection, element: { ...selection.element, width: Number(event.target.value) } as BoardObject })}>
          {Array.from({ length: 24 }, (_, i) => i + 1).map((size) => <option key={size} value={size}>{size.toLocaleString("fa-IR")}</option>)}
        </select>
      </>}
      <button type="button" className="quiet-action remove-action" aria-label="حذف شیء" disabled={objects.saving} onClick={objects.remove}><Icon name="trash" size={17} /></button>
    </div>}
    {editor && <BoardTextEditor key={editor.id} item={{ ...editor.element, ...textStyle }} scale={scale}
      position={{ width: editorWidth,
        left: Math.max(6, Math.min((editor.element.x - left) * scale, w - editorWidth - 6)),
        top: Math.max(6, Math.min((editor.element.y - top) * scale, h - 100)) }}
      onClose={objects.closeEditor} onSave={(element) => {
        objects.save({ ...editor, element });
        objects.closeEditor();
      }} />}
    {moved && <button type="button" className="quiet-action board-home" title="بازگشت به ابتدای تخته" aria-label="بازگشت به ابتدای تخته" onClick={() => onView(boardHome)}><Icon name="target" size={19} /></button>}
    {loadingError && <span className="board-load-error" role="status">در حال تلاش برای بارگذاری تخته…</span>}
  </div>;
}
