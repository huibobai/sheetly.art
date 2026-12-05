import sharp from "sharp";
import { PREVIEW_SOURCE_MAX_EDGE } from "@/lib/download-policy";

/**
 * Preview bytes stay at or under the long-edge cap.
 * A failure returns null so the caller does not fall back to the original file.
 */
export async function downscalePreview(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    const image = sharp(bytes, { failOn: "none", limitInputPixels: 40_000_000, animated: false, pages: 1 });
    const meta = await image.metadata();
    const width = meta.width ?? 0;
    const height = meta.height ?? 0;
    if (width > 0 && height > 0 && Math.max(width, height) <= PREVIEW_SOURCE_MAX_EDGE) {
      return bytes;
    }
    const out = await image
      .rotate()
      .resize({
        width: PREVIEW_SOURCE_MAX_EDGE,
        height: PREVIEW_SOURCE_MAX_EDGE,
        fit: "inside",
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();
    return new Uint8Array(out);
  } catch {
    return null;
  }
}
