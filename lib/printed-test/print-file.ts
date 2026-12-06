import sharp from "sharp";
import { renderCutoutSticker } from "@/lib/style-preview";
import {
  PRINT_BORDER_PX,
  PRINT_COLUMNS,
  PRINT_DPI,
  PRINT_GAP_PX,
  PRINT_HEIGHT_PX,
  PRINT_ROWS,
  PRINT_WIDTH_PX,
} from "@/lib/printed-test/spec";

export type PrintCell = { left: number; top: number; width: number; height: number };

export function printLayout(): {
  widthPx: number;
  heightPx: number;
  dpi: number;
  borderPx: number;
  gapPx: number;
  cells: PrintCell[];
} {
  const innerW = PRINT_WIDTH_PX - PRINT_BORDER_PX * 2;
  const innerH = PRINT_HEIGHT_PX - PRINT_BORDER_PX * 2;
  const width = Math.floor((innerW - PRINT_GAP_PX * (PRINT_COLUMNS - 1)) / PRINT_COLUMNS);
  const height = Math.floor((innerH - PRINT_GAP_PX * (PRINT_ROWS - 1)) / PRINT_ROWS);
  const cells: PrintCell[] = [];
  for (let row = 0; row < PRINT_ROWS; row += 1) {
    for (let col = 0; col < PRINT_COLUMNS; col += 1) {
      cells.push({
        left: PRINT_BORDER_PX + col * (width + PRINT_GAP_PX),
        top: PRINT_BORDER_PX + row * (height + PRINT_GAP_PX),
        width,
        height,
      });
    }
  }
  return {
    widthPx: PRINT_WIDTH_PX,
    heightPx: PRINT_HEIGHT_PX,
    dpi: PRINT_DPI,
    borderPx: PRINT_BORDER_PX,
    gapPx: PRINT_GAP_PX,
    cells,
  };
}

const CUTOUT_EDGE = 900;

/** Subject cut out, even white die-cut, transparent outside that border. */
export async function buildStickerPng(source: Buffer): Promise<Buffer> {
  const prepared = await sharp(source)
    .rotate()
    .resize(CUTOUT_EDGE, CUTOUT_EDGE, { fit: "inside", withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const pixels = new Uint8ClampedArray(prepared.data.buffer, prepared.data.byteOffset, prepared.data.byteLength);
  const cut = renderCutoutSticker(pixels, prepared.info.width, prepared.info.height);
  return sharp(Buffer.from(cut.data), {
    raw: { width: cut.width, height: cut.height, channels: 4 },
  })
    .toColorspace("srgb")
    .png()
    .toBuffer();
}

/**
 * One transparent sRGB PNG, 300 DPI, A5.
 * Four copies of the cut-out sticker, with gaps, inside the sheet margin.
 */
async function sourceGround(source: Buffer): Promise<Array<[number, number, number]>> {
  const decoded = await sharp(source).rotate().raw().toBuffer({ resolveWithObject: true });
  const width = decoded.info.width;
  const height = decoded.info.height;
  const channels = decoded.info.channels;
  const at = (x: number, y: number): [number, number, number] => {
    const index = (y * width + x) * channels;
    return [decoded.data[index] ?? 0, decoded.data[index + 1] ?? 0, decoded.data[index + 2] ?? 0];
  };
  return [at(1, 1), at(width - 2, 1), at(1, height - 2), at(width - 2, height - 2)];
}

/** Clear pixels that still match the proof's corner colour, so a grey studio ground does not print. */
async function dropSourceGround(png: Buffer, source: Buffer): Promise<Buffer> {
  const ground = await sourceGround(source);
  const decoded = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const data = Buffer.from(decoded.data);
  const limit = 22 * 22;
  for (let index = 0; index < data.length; index += 4) {
    if ((data[index + 3] ?? 0) < 16) {
      continue;
    }
    const red = data[index] ?? 0;
    const green = data[index + 1] ?? 0;
    const blue = data[index + 2] ?? 0;
    const matches = ground.some((color) => {
      const distance = (red - color[0]) ** 2 + (green - color[1]) ** 2 + (blue - color[2]) ** 2;
      return distance <= limit;
    });
    if (matches) {
      data[index + 3] = 0;
    }
  }
  return sharp(data, { raw: { width: decoded.info.width, height: decoded.info.height, channels: 4 } })
    .toColorspace("srgb")
    .png()
    .withMetadata({ density: PRINT_DPI })
    .toBuffer();
}

export async function buildPrintSheet(source: Buffer): Promise<Buffer> {
  const layout = printLayout();
  const cell = layout.cells[0];
  if (!cell) {
    throw new Error("print layout is empty");
  }
  const sticker = await sharp(await buildStickerPng(source))
    .resize(cell.width, cell.height, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    })
    .png()
    .toBuffer();
  const sheet = await sharp({
    create: {
      width: layout.widthPx,
      height: layout.heightPx,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite(layout.cells.map((item) => ({ input: sticker, left: item.left, top: item.top })))
    .toColorspace("srgb")
    .png()
    .withMetadata({ density: layout.dpi })
    .toBuffer();
  return dropSourceGround(sheet, source);
}

export async function readPrintSpec(
  png: Buffer,
): Promise<{ width: number; height: number; dpi: number; space: string; hasAlpha: boolean }> {
  const meta = await sharp(png).metadata();
  return {
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    dpi: meta.density ?? 0,
    space: meta.space ?? "",
    hasAlpha: Boolean(meta.hasAlpha),
  };
}

/** Small JPEG of the transparent sheet on a checker, so the clear ground is visible. */
export async function buildPrintPreviewJpeg(png: Buffer): Promise<Buffer> {
  const decoded = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const width = decoded.info.width;
  const height = decoded.info.height;
  const cell = 40;
  const raw = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const light = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0;
      const value = light ? 214 : 168;
      const index = (y * width + x) * 3;
      raw[index] = value;
      raw[index + 1] = value;
      raw[index + 2] = value;
    }
  }
  const base = await sharp(raw, { raw: { width, height, channels: 3 } }).png().toBuffer();
  const overlay = await sharp(decoded.data, {
    raw: { width, height, channels: decoded.info.channels },
  })
    .png()
    .toBuffer();
  const flat = await sharp(base).composite([{ input: overlay }]).png().toBuffer();
  let edge = 1000;
  let quality = 72;
  let out = await sharp(flat).resize(edge, edge, { fit: "inside" }).jpeg({ quality, mozjpeg: true }).toBuffer();
  while (out.length > 500 * 1024 && quality > 40) {
    quality -= 8;
    edge -= 80;
    out = await sharp(flat).resize(edge, edge, { fit: "inside" }).jpeg({ quality, mozjpeg: true }).toBuffer();
  }
  return out;
}

/** A small JPEG stand-in. Used when no model call is allowed. */
export async function buildProofJpeg(source: Buffer): Promise<Buffer> {
  let edge = 960;
  let quality = 72;
  let out = await sharp(source).rotate().resize(edge, edge, { fit: "inside" }).jpeg({ quality, mozjpeg: true }).toBuffer();
  while (out.length > 500 * 1024 && quality > 40) {
    quality -= 8;
    edge -= 80;
    out = await sharp(source).rotate().resize(edge, edge, { fit: "inside" }).jpeg({ quality, mozjpeg: true }).toBuffer();
  }
  return out;
}
