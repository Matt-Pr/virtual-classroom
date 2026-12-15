import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { FastifyReply } from "fastify";

const exec = promisify(execFile);
const maxPage = 250;
const cacheLimit = 48 * 1024 * 1024;
const concurrency = 2;
const queuedLimit = 16;
const processEnv = { PATH: process.env.PATH, LC_ALL: "C" };

interface Raster {
  png: Buffer;
  pages: number;
}
class PdfError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
  }
}

const cached = new Map<string, Raster>();
const pageCounts = new Map<string, number>();
const jobs = new Map<string, Promise<Raster>>();
const waiting: Array<() => void> = [];
let running = 0;
let cachedBytes = 0;

async function limited<T>(operation: () => Promise<T>): Promise<T> {
  if (running >= concurrency) {
    if (waiting.length >= queuedLimit) throw new PdfError("pdf_busy", 503);
    await new Promise<void>((resolve) => waiting.push(resolve));
  } else {
    running++;
  }
  try {
    return await operation();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

async function localSource<T>(pdf: Buffer, action: (source: string, dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "classroom-pdf-"));
  try {
    const source = join(dir, "document.pdf");
    await writeFile(source, pdf, { flag: "wx" });
    return await action(source, dir);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function readPageCount(source: string): Promise<number> {
  const { stdout } = await exec("pdfinfo", [source], { timeout: 7000, maxBuffer: 128 * 1024, env: processEnv });
  const count = Number(/^Pages:\s+(\d+)\s*$/m.exec(stdout)?.[1]);
  if (!Number.isSafeInteger(count) || count < 1) throw new PdfError("pdf_invalid", 422);
  return Math.min(count, maxPage);
}

export function validatePdf(pdf: Buffer): Promise<void> {
  return limited(async () => { await localSource(pdf, readPageCount); });
}

function remember(key: string, raster: Raster) {
  if (raster.png.length > cacheLimit) return;
  while (cachedBytes + raster.png.length > cacheLimit || cached.size >= 120) {
    const oldest = cached.keys().next().value;
    if (!oldest) break;
    cachedBytes -= cached.get(oldest)!.png.length;
    cached.delete(oldest);
  }
  cached.set(key, raster);
  cachedBytes += raster.png.length;
}

function rasterize(key: string, page: number, read: () => Promise<Buffer | undefined>): Promise<Raster> {
  const rasterKey = `${key}:${page}`;
  const hit = cached.get(rasterKey);
  if (hit) {
    cached.delete(rasterKey);
    cached.set(rasterKey, hit);
    return Promise.resolve(hit);
  }
  const pending = jobs.get(rasterKey);
  if (pending) return pending;

  const task = limited(async () => {
    const pdf = await read();
    if (!pdf) throw new PdfError("file_not_found", 404);
    return localSource(pdf, async (source, dir) => {
      let pages = pageCounts.get(key);
      if (pages === undefined) {
        pages = await readPageCount(source);
        const oldest = pageCounts.keys().next().value;
        if (pageCounts.size >= 400 && oldest) pageCounts.delete(oldest);
        pageCounts.set(key, pages);
      }
      if (page > pages) throw new PdfError("pdf_page_not_found", 404);
      const output = join(dir, "page");
      await exec("pdftoppm", [
        "-f", String(page), "-l", String(page), "-singlefile", "-cropbox", "-scale-to", "1800",
        "-aa", "yes", "-aaVector", "yes", "-png", source, output,
      ], { timeout: 14000, maxBuffer: 128 * 1024, env: processEnv });
      const result = { png: await readFile(output + ".png"), pages };
      remember(rasterKey, result);
      return result;
    });
  }).finally(() => jobs.delete(rasterKey));
  jobs.set(rasterKey, task);
  return task;
}

export async function sendPdfPage(reply: FastifyReply, key: string, rawPage: string, read: () => Promise<Buffer | undefined>) {
  if (!/^\d{1,3}$/.test(rawPage) || Number(rawPage) < 1 || Number(rawPage) > maxPage) {
    return reply.code(404).send({ error: "pdf_page_not_found" });
  }
  try {
    const { png, pages } = await rasterize(key, Number(rawPage), read);
    return reply.header("Cache-Control", "private, no-store").header("X-Content-Type-Options", "nosniff")
      .header("X-Pdf-Pages", String(pages)).type("image/png").send(png);
  } catch (error) {
    if (error instanceof PdfError) return reply.code(error.status).send({ error: error.code });
    reply.log.warn({ error, page: rawPage }, "PDF page rasterization failed");
    return reply.code(422).send({ error: "pdf_render_failed" });
  }
}
