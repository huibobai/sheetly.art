import { displaySrc } from "@/lib/image-source";
import { previewMask, renderStickerPreview, type RgbaImage } from "@/lib/style-preview";
import type { StickerStyle } from "@/lib/sticker-styles";

/**
 * Browser cache for sticker previews.
 * Heavy pixels run in a worker. If that worker cannot start, the same work
 * runs on the main thread in separate turns so a look pick can paint first.
 * This module never calls /api/generate or a model.
 */

const PREVIEW_LONG_EDGE = 440;

type Source = {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  mask: Uint8Array | null;
  urls: Partial<Record<StickerStyle, string>>;
};

type WorkerReply =
  | { kind: "mask"; job: number; mask: ArrayBuffer }
  | { kind: "paint"; job: number; width: number; height: number; pixels: ArrayBuffer }
  | { kind: "error"; job: number; message: string };

const sources = new Map<string, Promise<Source>>();
const ready = new Map<string, Source>();

let worker: Worker | null = null;
let workerFailed = false;
let jobId = 0;
const waiters = new Map<number, { resolve: (reply: WorkerReply) => void; reject: (error: Error) => void }>();

function yieldThread() {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (typeof scheduler?.yield === "function") {
    return scheduler.yield();
  }
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function failWorker(error: Error) {
  workerFailed = true;
  if (worker) {
    worker.terminate();
    worker = null;
  }
  for (const waiter of waiters.values()) {
    waiter.reject(error);
  }
  waiters.clear();
}

function previewWorker() {
  if (workerFailed || typeof Worker === "undefined") {
    return null;
  }
  if (worker) {
    return worker;
  }
  try {
    worker = new Worker(new URL("./style-preview.worker.ts", import.meta.url), { type: "module" });
  } catch {
    workerFailed = true;
    return null;
  }
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const reply = event.data;
    const waiter = waiters.get(reply.job);
    if (!waiter) {
      return;
    }
    waiters.delete(reply.job);
    if (reply.kind === "error") {
      waiter.reject(new Error(reply.message));
      return;
    }
    waiter.resolve(reply);
  };
  worker.onerror = () => {
    failWorker(new Error("The preview worker stopped."));
  };
  return worker;
}

function askWorker(body: {
  kind: "mask" | "paint";
  width: number;
  height: number;
  style?: StickerStyle;
  pixels: Uint8ClampedArray;
  mask?: Uint8Array | null;
}) {
  const current = previewWorker();
  if (!current) {
    return null;
  }
  const job = (jobId += 1);
  const pixels = body.pixels.slice();
  const mask = body.mask ? body.mask.slice() : null;
  const transfers: Transferable[] = [pixels.buffer];
  if (mask) {
    transfers.push(mask.buffer);
  }
  return new Promise<WorkerReply>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!waiters.has(job)) {
        return;
      }
      waiters.delete(job);
      reject(new Error("The preview took too long."));
    }, 8000);
    waiters.set(job, {
      resolve: (reply) => {
        clearTimeout(timer);
        resolve(reply);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
    current.postMessage(
      {
        kind: body.kind,
        job,
        width: body.width,
        height: body.height,
        style: body.style,
        pixels: pixels.buffer,
        mask: mask ? mask.buffer : undefined,
      },
      transfers,
    );
  });
}

async function decodeSource(blob: Blob): Promise<{ pixels: Uint8ClampedArray; width: number; height: number }> {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, PREVIEW_LONG_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) {
      throw new Error("Could not read this photo.");
    }
    context.drawImage(bitmap, 0, 0, width, height);
    const image = context.getImageData(0, 0, width, height);
    return { pixels: image.data, width, height };
  } finally {
    bitmap.close();
  }
}

async function maskFor(source: Source) {
  if (source.mask) {
    return source.mask;
  }
  try {
    const reply = await askWorker({
      kind: "mask",
      width: source.width,
      height: source.height,
      pixels: source.pixels,
    });
    if (reply && reply.kind === "mask") {
      source.mask = new Uint8Array(reply.mask);
      return source.mask;
    }
  } catch {
    // The main-thread path below is the same mask.
  }
  await yieldThread();
  source.mask = previewMask(source.pixels, source.width, source.height);
  await yieldThread();
  return source.mask;
}

async function loadSource(id: string, sourceUrl: string): Promise<Source> {
  const response = await fetch(displaySrc(sourceUrl));
  if (!response.ok) {
    throw new Error("Could not read this photo.");
  }
  const decoded = await decodeSource(await response.blob());
  const source: Source = {
    width: decoded.width,
    height: decoded.height,
    pixels: decoded.pixels,
    mask: null,
    urls: {},
  };
  ready.set(id, source);
  await maskFor(source);
  return source;
}

function sourcePromise(id: string, sourceUrl: string) {
  const existing = sources.get(id);
  if (existing) {
    return existing;
  }
  const pending = loadSource(id, sourceUrl).catch((error: unknown) => {
    sources.delete(id);
    ready.delete(id);
    throw error;
  });
  sources.set(id, pending);
  return pending;
}

async function encodePng(image: RgbaImage) {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) {
    return null;
  }
  const pixels = new Uint8ClampedArray(image.width * image.height * 4);
  pixels.set(image.data);
  context.putImageData(new ImageData(pixels, image.width, image.height), 0, 0);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/png");
  });
  if (!blob) {
    return null;
  }
  return URL.createObjectURL(blob);
}

async function paint(source: Source, style: StickerStyle) {
  const cached = source.urls[style];
  if (cached) {
    return cached;
  }
  const mask = await maskFor(source);
  let image: RgbaImage | null = null;
  try {
    const reply = await askWorker({
      kind: "paint",
      width: source.width,
      height: source.height,
      style,
      pixels: source.pixels,
      mask,
    });
    if (reply && reply.kind === "paint") {
      image = {
        data: new Uint8ClampedArray(reply.pixels),
        width: reply.width,
        height: reply.height,
      };
    }
  } catch {
    image = null;
  }
  if (!image) {
    await yieldThread();
    image = renderStickerPreview(source.pixels, source.width, source.height, style, mask);
    await yieldThread();
  }
  const url = await encodePng(image);
  if (url) {
    source.urls[style] = url;
  }
  return url;
}

/** Decode and cut out the subject before a look is picked, so the pick only paints. */
export function prepareStylePreview(id: string, sourceUrl: string) {
  return sourcePromise(id, sourceUrl).then(() => undefined);
}

/** Cached sticker preview for this photo and look. Null when it could not be drawn. */
export async function renderStylePreview(id: string, sourceUrl: string, style: StickerStyle) {
  const source = await sourcePromise(id, sourceUrl);
  return paint(source, style);
}

export function cachedStylePreview(id: string, style: StickerStyle) {
  return ready.get(id)?.urls[style] ?? null;
}

export function releaseStylePreview(id: string) {
  const source = ready.get(id);
  if (source) {
    for (const url of Object.values(source.urls)) {
      if (url?.startsWith("blob:")) {
        URL.revokeObjectURL(url);
      }
    }
  }
  ready.delete(id);
  sources.delete(id);
}
