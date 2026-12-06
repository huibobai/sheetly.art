import sharp from "sharp";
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

/** One sRGB PNG, 300 DPI, A5, with a white border and gaps between four copies of the subject. */
export async function buildPrintSheet(source: Buffer): Promise<Buffer> {
  const layout = printLayout();
  const cell = layout.cells[0];
  if (!cell) {
    throw new Error("print layout is empty");
  }
  const sticker = await sharp(source)
    .rotate()
    .resize(cell.width, cell.height, { fit: "contain", background: "#ffffff" })
    .toColorspace("srgb")
    .png()
    .toBuffer();
  return sharp({
    create: {
      width: layout.widthPx,
      height: layout.heightPx,
      channels: 3,
      background: "#ffffff",
    },
  })
    .composite(layout.cells.map((item) => ({ input: sticker, left: item.left, top: item.top })))
    .toColorspace("srgb")
    .png()
    .withMetadata({ density: layout.dpi })
    .toBuffer();
}

export async function readPrintSpec(png: Buffer): Promise<{ width: number; height: number; dpi: number; space: string }> {
  const meta = await sharp(png).metadata();
  return {
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    dpi: meta.density ?? 0,
    space: meta.space ?? "",
  };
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
