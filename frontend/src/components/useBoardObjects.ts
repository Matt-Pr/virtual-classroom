import { useEffect, useRef, useState } from "react";
import type { BoardObject, BoardText, BoardTextStyle, BoardTool, ShapeKind } from "../boardObjects";
import type { Stroke } from "../replayModel";

type Point = [number, number];
type Item = { id: string; tile?: string | null; element: BoardObject };
type Grip = { x: number; y: number; dx: number; dy: number };
type Drag = { start: Point; item: Item; kind: "draw" | "move" | "resize"; grip?: Grip };
const limit = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

function grips({ x, y, w, h }: BoardObject) {
  return ([-1, 0, 1].flatMap((dy) => [-1, 0, 1].filter((dx) => dx || dy).map((dx) => ({
    x: x + w * (dx + 1) / 2, y: y + h * (dy + 1) / 2, dx, dy,
  }))));
}

function interpolate(drag: Drag, [x, y]: Point) {
  const { element } = drag.item;
  const [originX, originY] = drag.start;
  const dx = x - originX, dy = y - originY;
  if (drag.kind === "move") return { ...element, x: element.x + dx, y: element.y + dy };
  if (drag.kind === "draw") return {
    ...element, x: Math.min(x, originX), y: Math.min(y, originY),
    w: limit(Math.abs(dx), 4, 4096), h: limit(Math.abs(dy), 4, 4096), flipX: dx < 0, flipY: dy < 0,
  };
  const g = drag.grip!;
  let w = limit(element.w + dx * g.dx, 4, 4096), h = limit(element.h + dy * g.dy, 4, 4096);
  if (g.dx && g.dy) {
    const sx = w / element.w, sy = h / element.h;
    const factor = limit(Math.abs(sx - 1) >= Math.abs(sy - 1) ? sx : sy,
      Math.max(4 / element.w, 4 / element.h), Math.min(4096 / element.w, 4096 / element.h));
    w = element.w * factor;
    h = element.h * factor;
  }
  const bounds = { x: element.x + (g.dx < 0 ? element.w - w : 0), y: element.y + (g.dy < 0 ? element.h - h : 0), w, h };
  return element.type === "text" && g.dx && g.dy
    ? { ...element, ...bounds, size: limit(element.size * w / element.w, 10, 180) }
    : { ...element, ...bounds };
}

export function hitsObject(item: BoardObject, [x, y]: Point, margin: number) {
  if (item.type === "arrow" || item.type === "line") {
    const ax = item.flipX ? item.x + item.w : item.x, ay = item.flipY ? item.y + item.h : item.y;
    const dx = item.flipX ? -item.w : item.w, dy = item.flipY ? -item.h : item.h;
    const t = limit(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy), 0, 1);
    return Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) <= margin + item.width;
  }
  return x >= item.x - margin && y >= item.y - margin && x <= item.x + item.w + margin && y <= item.y + item.h + margin;
}

export function useBoardObjects({ ink, tool, color, penWidth, scale, textStyle, onTextEdit, commit, erase }: {
  ink: Stroke[]; tool: BoardTool; color: string; penWidth: number; scale: number;
  textStyle: BoardTextStyle; onTextEdit: (style: BoardTextStyle) => void;
  commit: (data: object, completed?: (saved: boolean) => void) => void;
  erase: (item: Item) => void;
}) {
  const [id, setId] = useState<string | null>(null);
  const [preview, setPreview] = useState<Item | null>(null);
  const [editor, setEditor] = useState<(Item & { element: BoardText }) | null>(null);
  const lock = useRef(false);
  const [saving, setSaving] = useState(false);
  const [awaiting, setAwaiting] = useState<{ id: string; revision?: number } | null>(null);
  const drag = useRef<Drag | null>(null);
  const frame = useRef<Item | null>(null);
  const current = ink.find((entry) => entry.id === id);
  const selected = preview ?? (current?.element ? { id: current.id, tile: current.tile, element: current.element } : null);
  const handles = selected ? grips(selected.element) : [];
  const confirmed = awaiting ? ink.find((entry) => entry.id === awaiting.id)?.element?.revision : undefined;
  useEffect(() => {
    if (!awaiting) return;
    const finish = () => {
      lock.current = false;
      setSaving(false);
      setPreview(null);
      setAwaiting(null);
    };
    if (confirmed !== undefined && confirmed !== awaiting.revision) { finish(); return; }
    const timer = window.setTimeout(finish, 2000);
    return () => window.clearTimeout(timer);
  }, [awaiting, confirmed]);

  function save(item: Item) {
    if (lock.current) return;
    lock.current = true;
    setSaving(true);
    setId(item.id);
    setPreview(item);
    commit({ action: "object", surface: "board", id: item.id, element: item.element, expected: item.element.revision }, (saved) => {
      if (saved) { setAwaiting({ id: item.id, revision: item.element.revision }); return; }
      lock.current = false;
      setSaving(false);
      if (item.element.revision === undefined) setId(null);
      setPreview(null);
    });
  }
  function edit(item: Item | null = selected) {
    if (item?.element.type !== "text" || lock.current) return;
    const { color, font, dir, align, size, revision } = item.element;
    if (revision !== undefined) onTextEdit({ color, font, dir, align, size });
    setEditor({ ...item, element: item.element });
  }
  function reset() {
    drag.current = null;
    frame.current = null;
    if (!lock.current) setPreview(null);
  }
  function down(point: Point) {
    if (lock.current) return;
    const [x, y] = point;
    if (tool === "text") {
      const existing = [...ink].reverse().find((entry) => entry.element?.type === "text" && hitsObject(entry.element, point, 4 / scale));
      if (existing?.element?.type === "text") {
        setId(existing.id);
        edit({ id: existing.id, tile: existing.tile, element: existing.element });
      } else {
        const width = 300;
        const fromRight = textStyle.align === (textStyle.dir === "rtl" ? "start" : "end");
        const anchor = textStyle.align === "center" ? width / 2 : fromRight ? width : 0;
        edit({ id: crypto.randomUUID(), element: { ...textStyle, type: "text", x: x - anchor, y, w: width, h: 45, text: "" } });
      }
      return;
    }
    let item: Item;
    if (tool === "select") {
      const handle = handles.reduce<Grip | undefined>((closest, candidate) => {
        const distance = Math.hypot(x - candidate.x, y - candidate.y);
        return distance <= 13 / scale && (!closest || distance < Math.hypot(x - closest.x, y - closest.y)) ? candidate : closest;
      }, undefined);
      if (handle && selected) {
        drag.current = { start: point, item: selected, kind: "resize", grip: handle };
        return;
      }
      const hit = [...ink].reverse().find((entry) => entry.element && hitsObject(entry.element, point, 6 / scale));
      if (!hit?.element) { setId(null); return; }
      item = { id: hit.id, tile: hit.tile, element: hit.element };
      drag.current = { start: point, item, kind: "move" };
    } else {
      item = { id: crypto.randomUUID(), element: { type: tool as ShapeKind, x, y, w: 4, h: 4, color, fill: "none", width: penWidth, flipX: false, flipY: false } };
      drag.current = { start: point, item, kind: "draw" };
    }
    setId(item.id);
  }
  function move(point: Point) {
    if (!drag.current) return;
    const start = drag.current.start;
    if (!frame.current && Math.hypot(point[0] - start[0], point[1] - start[1]) * scale < 3) return;
    const next = { ...drag.current.item, element: interpolate(drag.current, point) };
    frame.current = next;
    setPreview(next);
  }
  function finish(cancel: boolean) {
    const item = frame.current;
    reset();
    if (item && !cancel) save(item);
    return Boolean(item && !cancel);
  }
  function remove() {
    if (!selected || lock.current) return;
    erase(selected);
    setId(null);
  }
  return { selected, preview, handles, editor, saving, down, move, finish, reset, save, edit, remove,
    deselect: () => setId(null), closeEditor: () => setEditor(null) };
}
