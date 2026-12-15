import type { BoardObject } from "./boardObjects";

export type Stroke = { id: string; color: string; width: number; points: [number, number][]; tile?: string | null; element?: BoardObject | null };
export function tileOffset(tile?: string | null): [number, number] {
  if (!tile?.startsWith("board:")) return [0, 0];
  const [, col, row] = tile.split(":");
  return [Number(col) || 0, Number(row) || 0];
}

export function replayInk(strokes: Stroke[], board: boolean, offsetFor = tileOffset) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const include = (x: number, y: number) => {
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  };
  const lines = strokes.map((stroke) => {
    if (board && stroke.element) {
      const { x, y, w, h } = stroke.element;
      include(x / 768, y / 576);
      include((x + w) / 768, (y + h) / 576);
    }
    const [col, row] = board ? offsetFor(stroke.tile) : [0, 0];
    const points = stroke.points.map(([x, y]) => {
      const px = x + col, py = y + row;
      if (board) include(px, py);
      return `${px * 1000},${py * 1000}`;
    });
    if (points.length === 1) points.push(`${(stroke.points[0][0] + col) * 1000 + .01},${(stroke.points[0][1] + row) * 1000}`);
    return { ...stroke, path: points.join(" ") };
  });
  if (!board || !Number.isFinite(left)) { left = 0; top = 0; right = 1; bottom = 1; }
  const width = board ? Math.max(.65, right - left + .12) : 1;
  const height = board ? Math.max(.49, bottom - top + .12) : 1;
  const bounds = [(left + right - width) / 2, (top + bottom - height) / 2, width, height];
  return { lines, bounds, viewBox: bounds.map((n) => n * 1000).join(" "), ratio: 4 * width / (3 * height) };
}
export type Frame = { type: "page"; mode: "board" | "document" | "hidden"; assetId: string | null; page: number; strokes: Stroke[] };
export type ReplayChat = { type: "chat"; id: string; name: string; body: string };
type Change = Frame | ({ surface?: string } & ({ type: "stroke"; stroke: Stroke } | { type: "erase"; id: string } | { type: "clear" })) | ReplayChat;
export type ReplayParticipant = {
  id: string;
  name: string;
  role: "teacher" | "assistant" | "student" | "observer";
  intervals: [number, number][];
};
export type ReplayVideo = {
  id: string; kind: "camera" | "screen"; mime: string; start: number; duration: number;
  identity?: string; userId?: string; role?: ReplayParticipant["role"]; name?: string | null;
};
export type Recording = {
  title: string | null;
  startedAt: string;
  ownerId?: string;
  videos?: ReplayVideo[];
  videoIncomplete?: boolean;
  assets: { id: string; mime: string }[];
  participants?: ReplayParticipant[];
  timeline: { at: number; payload: Change }[];
};

export function videosAt(videos: ReplayVideo[], timeMs: number) {
  const visible = new Map<string, ReplayVideo>();
  for (let i = videos.length - 1; i >= 0; i--) {
    const clip = videos[i];
    const key = `${clip.kind}:${clip.identity ?? clip.userId ?? "owner"}`;
    if (!visible.has(key) && timeMs >= clip.start && timeMs < clip.start + clip.duration) visible.set(key, clip);
  }
  return [...visible.values()];
}

export function eventIndex(timeline: Recording["timeline"], ms: number) {
  let low = 0;
  let high = timeline.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (timeline[mid].at <= ms) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}
export function frameAt(timeline: Recording["timeline"], index: number): Frame {
  let start = index;
  while (start >= 0 && timeline[start].payload.type !== "page") start--;
  const frame: Frame = start >= 0 ? timeline[start].payload as Frame
    : { type: "page", mode: "hidden", assetId: null, page: 1, strokes: [] };
  const surface = frame.mode === "board" ? "board" : frame.mode === "document" ? `${frame.assetId}/${frame.page}` : null;
  const strokes = new Map(frame.strokes.map((stroke) => [stroke.id, stroke]));
  for (let i = start + 1; i <= index; i++) {
    const change = timeline[i].payload;
    if ("surface" in change && change.surface && change.surface !== surface) continue;
    if (change.type === "stroke") strokes.set(change.stroke.id, change.stroke);
    if (change.type === "erase") strokes.delete(change.id);
    if (change.type === "clear") strokes.clear();
  }
  return { ...frame, strokes: [...strokes.values()] };
}
