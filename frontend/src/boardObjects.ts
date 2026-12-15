export type ShapeKind = "rectangle" | "ellipse" | "triangle" | "line" | "arrow";
export type BoardTool = "pan" | "pen" | "erase" | "select" | "text" | ShapeKind;
export type BoardFont = "vazir" | "vazir-bold" | "sans" | "serif";
type Bounds = { x: number; y: number; w: number; h: number; color: string; revision?: number };
export type BoardText = Bounds & { type: "text"; text: string; size: number; font: BoardFont; dir: "rtl" | "ltr"; align: "start" | "center" | "end" };
export type BoardTextStyle = Pick<BoardText, "font" | "size" | "dir" | "align" | "color">;
export const defaultBoardText: BoardTextStyle = { font: "vazir", size: 28, dir: "rtl", align: "start", color: "#152238" };
export type BoardShape = Bounds & { type: ShapeKind; fill: string; width: number; flipX: boolean; flipY: boolean };
export type BoardObject = BoardText | BoardShape;

export const shapes: { type: ShapeKind; label: string }[] = [
  { type: "rectangle", label: "مستطیل" }, { type: "ellipse", label: "دایره و بیضی" },
  { type: "triangle", label: "مثلث" }, { type: "line", label: "خط" }, { type: "arrow", label: "فلش" },
];
export const objectColors = [
  ["#152238", "سرمه‌ای"], ["#b42342", "قرمز"], ["#137451", "سبز"], ["#205aaa", "آبی"],
  ["#d07c1c", "نارنجی"], ["#6d3896", "بنفش"], ["#202124", "مشکی"], ["#9b4064", "ارغوانی"],
];

// The offline HTML embeds this same renderer. Keep its dependencies inside the function.
export function boardObjectNode(item: BoardObject) {
  const namespace = "http://www.w3.org/2000/svg";
  const make = (tag: string, attributes: Record<string, string | number>) => {
    const node = document.createElementNS(namespace, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    return node;
  };
  const { x, y, w, h, color } = item;
  if (item.type === "text") {
    const box = make("foreignObject", { x, y, width: w, height: h });
    const text = document.createElementNS("http://www.w3.org/1999/xhtml", "div") as HTMLDivElement;
    const font = item.font === "sans" ? '"Board Sans", Arial, Vazir, sans-serif'
      : item.font === "serif" ? '"Board Serif", Georgia, Vazir, serif' : "Vazir, sans-serif";
    Object.assign(text.style, {
      color, fontFamily: font, fontSize: `${item.size}px`, fontWeight: item.font === "vazir-bold" ? "700" : "400",
      textAlign: item.align, lineHeight: "1.25", whiteSpace: "pre-wrap", overflowWrap: "anywhere", unicodeBidi: "isolate",
    });
    text.dir = item.dir;
    text.textContent = item.text;
    box.append(text);
    return box;
  }
  const style = { stroke: color, "stroke-width": item.width, "stroke-linecap": "round", "stroke-linejoin": "round", fill: item.fill };
  switch (item.type) {
    case "rectangle": return make("rect", { ...style, x, y, width: w, height: h });
    case "ellipse": return make("ellipse", { ...style, cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2 });
    case "triangle": return make("polygon", { ...style, points: `${x + w / 2},${y} ${x + w},${y + h} ${x},${y + h}` });
    default: {
      const x1 = item.flipX ? x + w : x, y1 = item.flipY ? y + h : y;
      const x2 = item.flipX ? x : x + w, y2 = item.flipY ? y : y + h;
      const length = Math.hypot(x2 - x1, y2 - y1);
      const head = Math.min(length * .29, Math.max(12, item.width * 4));
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const tail = (offset: number) => `${x2 - head * Math.cos(angle + offset)} ${y2 - head * Math.sin(angle + offset)}`;
      const arrow = item.type === "arrow" ? ` M${tail(.54)} L${x2} ${y2} L${tail(-.54)}` : "";
      return make("path", { ...style, fill: "none", d: `M${x1} ${y1} L${x2} ${y2}${arrow}` });
    }
  }
}
