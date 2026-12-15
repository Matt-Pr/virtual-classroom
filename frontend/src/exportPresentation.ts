import { boardObjectNode, type BoardText } from "./boardObjects";
import { replayInk, tileOffset, type Stroke } from "./replayModel";

type Asset = { id: string; name: string; mime: string };
type Point = [number, number];

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error("image_export_failed"));
  }, "image/png"));
}

function renderText(context: CanvasRenderingContext2D, text: BoardText) {
  const { font, color, size, x, y, w, h, align, dir } = text;
  const family = font === "sans" ? '"Board Sans", Vazir, Arial, sans-serif'
    : font === "serif" ? '"Board Serif", Vazir, Georgia, serif' : "Vazir, sans-serif";
  context.save();
  context.beginPath();
  context.rect(x, y, w, h);
  context.clip();
  context.font = `${font === "vazir-bold" ? 700 : 400} ${size}px ${family}`;
  context.fillStyle = color;
  context.direction = dir;
  context.textBaseline = "alphabetic";
  context.textAlign = align;
  const horizontal = align === "center" ? x + w / 2
    : align === (dir === "rtl" ? "start" : "end") ? x + w : x;
  let baseline = y + size;
  const write = (line: string) => {
    context.fillText(line, horizontal, baseline);
    baseline += 1.25 * size;
  };
  for (const paragraph of text.text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/(\s+)/u)) {
      if (line && context.measureText(line + word).width > w) { write(line.trimEnd()); line = ""; }
      if (context.measureText(word).width > w) {
        for (const char of word) {
          if (line && context.measureText(line + char).width > w) { write(line); line = ""; }
          line += char;
        }
      } else if (line || word.trim()) line += word;
    }
    write(line);
  }
  context.restore();
}

async function exportBoard(strokes: Stroke[]) {
  await Promise.all(strokes.flatMap(({ element }) => element?.type === "text"
    ? [document.fonts.load(`${element.font === "vazir-bold" ? 700 : 400} 28px ${element.font === "sans" ? '"Board Sans", Vazir' : element.font === "serif" ? '"Board Serif", Vazir' : "Vazir"}`, element.text).catch(() => [])]
    : []));
  const [x, y, w, h] = replayInk(strokes, true).bounds;
  const width = w * 768, height = h * 576;
  const scale = Math.min(2, 4096 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("image_export_failed");
  context.fillStyle = "#fbfcff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.setTransform(scale, 0, 0, scale, -x * 768 * scale, -y * 576 * scale);
  context.lineJoin = context.lineCap = "round";
  for (const item of strokes) {
    const object = item.element;
    if (object?.type === "text") { renderText(context, object); continue; }
    const path = new Path2D();
    context.strokeStyle = item.color;
    context.lineWidth = item.width;
    if (object) {
      if (object.type === "rectangle") path.rect(object.x, object.y, object.w, object.h);
      else if (object.type === "ellipse") path.ellipse(object.x + object.w / 2, object.y + object.h / 2, object.w / 2, object.h / 2, 0, 0, Math.PI * 2);
      else if (object.type === "triangle") {
        path.moveTo(object.x + object.w / 2, object.y);
        path.lineTo(object.x + object.w, object.y + object.h);
        path.lineTo(object.x, object.y + object.h);
        path.closePath();
      } else path.addPath(new Path2D(boardObjectNode(object).getAttribute("d") ?? ""));
      if (object.fill !== "none" && object.type !== "arrow" && object.type !== "line") {
        context.fillStyle = object.fill;
        context.fill(path);
      }
    } else {
      if (!item.points.length) continue;
      const [col, row] = tileOffset(item.tile);
      const points: Point[] = item.points.map(([x, y]) => [(x + col) * 768, (y + row) * 576]);
      path.moveTo(...points[0]);
      if (points.length === 1) path.lineTo(points[0][0] + .01, points[0][1]);
      else for (const point of points.slice(1)) path.lineTo(...point);
    }
    context.stroke(path);
  }
  save(await png(canvas), "تخته-سفید.png");
}

async function exportFile(file: Asset, source: Blob, strokes: Stroke[]) {
  const {
    PDFDocument, LineCapStyle, LineJoinStyle, rgb, setStrokingColor, setLineWidth, setLineCap, setLineJoin,
    pushGraphicsState, popGraphicsState, moveTo, lineTo, stroke,
  } = await import("pdf-lib");
  let pdf;
  if (file.mime === "application/pdf") {
    pdf = await PDFDocument.load(await source.arrayBuffer(), { updateMetadata: false });
  } else {
    pdf = await PDFDocument.create();
    let bytes = await source.arrayBuffer();
    if (file.mime === "image/webp") {
      const image = await createImageBitmap(source);
      const canvas = document.createElement("canvas");
      try {
        canvas.width = image.width;
        canvas.height = image.height;
        canvas.getContext("2d")?.drawImage(image, 0, 0);
        bytes = await (await png(canvas)).arrayBuffer();
      } finally { image.close(); }
    }
    const image = file.mime === "image/jpeg" ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
    const scale = Math.min(1, 1800 / Math.max(image.width, image.height));
    const size = image.scale(scale);
    pdf.addPage([size.width, size.height]).drawImage(image, { x: 0, y: 0, ...size });
  }
  const byPage = new Map<number, Stroke[]>();
  for (const item of strokes) {
    const page = Number(item.tile?.split("/")[1]);
    if (!byPage.has(page)) byPage.set(page, []);
    byPage.get(page)!.push(item);
  }
  pdf.getPages().forEach((page, index) => {
    const items = byPage.get(index + 1);
    if (!items?.length) return;
    const media = page.getMediaBox();
    const crop = page.getCropBox();
    const x = Math.max(media.x, crop.x), y = Math.max(media.y, crop.y);
    const width = Math.min(media.x + media.width, crop.x + crop.width) - x;
    const height = Math.min(media.y + media.height, crop.y + crop.height) - y;
    const angle = (page.getRotation().angle % 360 + 360) % 360;
    function point([u, v]: Point): Point {
      if (angle === 90) return [x + v * width, y + u * height];
      if (angle === 180) return [x + (1 - u) * width, y + v * height];
      if (angle === 270) return [x + (1 - v) * width, y + (1 - u) * height];
      return [x + u * width, y + (1 - v) * height];
    }
    page.pushOperators(pushGraphicsState(), setLineCap(LineCapStyle.Round), setLineJoin(LineJoinStyle.Round));
    for (const item of items) {
      if (!item.points.length) continue;
      const [r, g, b] = [1, 3, 5].map((offset) => parseInt(item.color.slice(offset, offset + 2), 16) / 255);
      const [start, ...end] = item.points.map(point);
      if (!end.length) end.push([start[0] + .01, start[1]]);
      page.pushOperators(setStrokingColor(rgb(r, g, b)), setLineWidth(item.width * Math.min(width, height) / 600),
        moveTo(...start), ...end.map(([x, y]) => lineTo(x, y)), stroke());
    }
    page.pushOperators(popGraphicsState());
  });
  const name = file.name.replace(/\.[^.]+$/u, "").replace(/[<>:"/\\|?*]/g, "-").slice(0, 110);
  save(new Blob([new Uint8Array(await pdf.save())], { type: "application/pdf" }), `${name || "ارائه"}-با-یادداشت.pdf`);
}

export async function exportPresentation(api: string, token: string, file?: Asset) {
  const options = { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" } as const;
  async function request(url: string) {
    const response = await fetch(url, options);
    if (!response.ok) throw new Error("presentation_export_failed");
    return response;
  }
  const response = await request(`${api}/export/${file?.id ?? "board"}`);
  const { strokes } = await response.json() as { strokes: Stroke[] };
  if (file) await exportFile(file, await (await request(`${api}/files/${file.id}`)).blob(), strokes);
  else await exportBoard(strokes);
}
