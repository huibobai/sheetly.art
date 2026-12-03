import { STICKER_STYLES, type StickerStyle } from "@/lib/sticker-styles";

/** Chip thumbnails. Small on purpose so eight of them finish in one turn. */
const CHIP_EDGE = 144;
/** Sheet stand-in. Still far below the print file. */
const SHEET_EDGE = 480;

const sources = new Map<string, ImageBitmap>();

function clamp(value: number) {
  if (value < 0) {
    return 0;
  }
  if (value > 255) {
    return 255;
  }
  return value;
}

async function decodePreview(blob: Blob) {
  try {
    return await createImageBitmap(blob, { resizeWidth: SHEET_EDGE, resizeQuality: "low" });
  } catch {
    return createImageBitmap(blob);
  }
}

function coverImageData(bitmap: ImageBitmap, edge: number) {
  const canvas = document.createElement("canvas");
  canvas.width = edge;
  canvas.height = edge;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return null;
  }
  const scale = Math.max(edge / bitmap.width, edge / bitmap.height);
  const width = bitmap.width * scale;
  const height = bitmap.height * scale;
  context.drawImage(bitmap, (edge - width) / 2, (edge - height) / 2, width, height);
  return context.getImageData(0, 0, edge, edge);
}

function paint(image: ImageData, style: StickerStyle) {
  const { width, height, data } = image;
  const out = new ImageData(width, height);
  const src = data;
  const dst = out.data;

  if (style === "pixel-art") {
    const block = Math.max(4, Math.round(width / 18));
    for (let y = 0; y < height; y += block) {
      for (let x = 0; x < width; x += block) {
        const i = (y * width + x) * 4;
        const r = src[i] ?? 0;
        const g = src[i + 1] ?? 0;
        const b = src[i + 2] ?? 0;
        for (let by = 0; by < block && y + by < height; by += 1) {
          for (let bx = 0; bx < block && x + bx < width; bx += 1) {
            const j = ((y + by) * width + (x + bx)) * 4;
            dst[j] = r;
            dst[j + 1] = g;
            dst[j + 2] = b;
            dst[j + 3] = 255;
          }
        }
      }
    }
    return out;
  }

  if (style === "outline") {
    const lum = new Uint8Array(width * height);
    for (let p = 0, i = 0; p < lum.length; p += 1, i += 4) {
      lum[p] = ((src[i] ?? 0) * 54 + (src[i + 1] ?? 0) * 183 + (src[i + 2] ?? 0) * 19) >> 8;
    }
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = y * width + x;
        const c = lum[p] ?? 0;
        const left = lum[y * width + Math.max(0, x - 1)] ?? c;
        const right = lum[y * width + Math.min(width - 1, x + 1)] ?? c;
        const up = lum[Math.max(0, y - 1) * width + x] ?? c;
        const down = lum[Math.min(height - 1, y + 1) * width + x] ?? c;
        const edge = Math.abs(c - left) + Math.abs(c - right) + Math.abs(c - up) + Math.abs(c - down);
        const ink = edge > 48 ? 24 : 255;
        const j = p * 4;
        dst[j] = ink;
        dst[j + 1] = ink;
        dst[j + 2] = ink;
        dst[j + 3] = 255;
      }
    }
    return out;
  }

  for (let i = 0; i < src.length; i += 4) {
    let r = src[i] ?? 0;
    let g = src[i + 1] ?? 0;
    let b = src[i + 2] ?? 0;
    const avg = (r + g + b) / 3;
    if (style === "cartoon") {
      r = Math.round(r / 42) * 42;
      g = Math.round(g / 42) * 42;
      b = Math.round(b / 42) * 42;
      const flat = (r + g + b) / 3;
      r = clamp(flat + (r - flat) * 1.65);
      g = clamp(flat + (g - flat) * 1.65);
      b = clamp(flat + (b - flat) * 1.65);
    } else if (style === "kawaii") {
      r = clamp(r * 0.72 + 78);
      g = clamp(g * 0.78 + 48);
      b = clamp(b * 0.84 + 58);
    } else if (style === "watercolor") {
      r = clamp(avg + (r - avg) * 0.65 + 28);
      g = clamp(avg + (g - avg) * 0.7 + 22);
      b = clamp(avg + (b - avg) * 0.8 + 26);
    } else if (style === "anime") {
      r = clamp((r - 128) * 1.35 + 128);
      g = clamp((g - 128) * 1.25 + 128);
      b = clamp((b - 128) * 1.2 + 128);
      const pop = (r + g + b) / 3;
      r = clamp(pop + (r - pop) * 1.45);
      g = clamp(pop + (g - pop) * 1.35);
      b = clamp(pop + (b - pop) * 1.25);
    } else if (style === "sketch") {
      const gray = clamp((avg - 128) * 1.7 + 150);
      r = gray;
      g = gray;
      b = gray;
    } else if (style === "clay") {
      r = clamp(avg * 0.55 + r * 0.25 + 48);
      g = clamp(avg * 0.5 + g * 0.22 + 28);
      b = clamp(avg * 0.45 + b * 0.15 + 18);
    }
    dst[i] = r;
    dst[i + 1] = g;
    dst[i + 2] = b;
    dst[i + 3] = 255;
  }
  return out;
}

function toJpeg(image: ImageData) {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext("2d");
  if (!context) {
    return null;
  }
  context.putImageData(image, 0, 0);
  const url = canvas.toDataURL("image/jpeg", 0.72);
  return url.startsWith("data:image/") ? url : null;
}

function renderEdge(bitmap: ImageBitmap, style: StickerStyle, edge: number) {
  const base = coverImageData(bitmap, edge);
  if (!base) {
    return null;
  }
  return toJpeg(paint(base, style));
}

/** Decode once, then paint every look. Safe to call again for the same id. */
export async function buildStylePreviews(id: string, blob: Blob) {
  const bitmap = await decodePreview(blob);
  const previous = sources.get(id);
  if (previous && previous !== bitmap) {
    previous.close();
  }
  sources.set(id, bitmap);
  const previews = {} as Partial<Record<StickerStyle, string>>;
  await Promise.all(
    STICKER_STYLES.map(async (style) => {
      const url = renderEdge(bitmap, style, CHIP_EDGE);
      if (url) {
        previews[style] = url;
      }
    }),
  );
  return previews;
}

/** A sharper stand-in for the sheet. Uses the bitmap from `buildStylePreviews`. */
export function renderSheetStylePreview(id: string, style: StickerStyle) {
  const bitmap = sources.get(id);
  if (!bitmap) {
    return null;
  }
  return renderEdge(bitmap, style, SHEET_EDGE);
}

export function releaseStylePreview(id: string) {
  const bitmap = sources.get(id);
  if (bitmap) {
    bitmap.close();
  }
  sources.delete(id);
}
