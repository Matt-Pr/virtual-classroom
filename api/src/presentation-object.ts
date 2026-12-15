const shapes = new Set(["rectangle", "ellipse", "triangle", "line", "arrow"]);
const fonts = new Set(["vazir", "vazir-bold", "sans", "serif"]);
const hex = /^#[0-9a-f]{6}$/i;
const dimension = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

export function parseBoardObject(value: unknown, revision: number) {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const { type, x, y, w, h, color, fill, width, text, size, font, dir, align } = item;
  if (typeof type !== "string" || !dimension(x, -76798000, 76798000) || !dimension(y, -57598000, 57598000) ||
      !dimension(w, 4, 4096) || !dimension(h, 4, 4096) || typeof color !== "string" || !hex.test(color)) return null;
  const base = { x, y, w, h, color, revision };
  if (type === "text") {
    if (typeof text !== "string" || !text.trim() || text.length > 1600 || !dimension(size, 10, 180) ||
        typeof font !== "string" || !fonts.has(font) || (dir !== "rtl" && dir !== "ltr") ||
        (align !== "start" && align !== "center" && align !== "end")) return null;
    return { ...base, type, text, size, font, dir, align };
  }
  if (!shapes.has(type) || !dimension(width, 1, 24) || !Number.isInteger(width) || typeof fill !== "string" || (fill !== "none" && !hex.test(fill))) return null;
  return { ...base, type, fill, width, flipX: item.flipX === true, flipY: item.flipY === true };
}
