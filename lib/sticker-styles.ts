export const STICKER_STYLES = [
  "cartoon",
  "kawaii",
  "watercolor",
  "pixel-art",
  "anime",
  "sketch",
  "clay",
  "outline",
] as const;

export type StickerStyle = (typeof STICKER_STYLES)[number];

const STICKER_FINISH =
  "Keep the same subject, pose, and recognizable features. One subject only. Present it as a clean die-cut sticker with a thick even white contour, and remove the original background so the sticker sits on a plain solid background. The white contour is the sticker edge, not a picture frame. Do not add any text, letters, numbers, words, watermark, signature, logo, picture frame, extra border, or stray marks.";

export const STYLE_PROMPTS: Record<StickerStyle, string> = {
  cartoon: `Redraw this photo as a bold cartoon sticker, not a lightly filtered photo. Simplify the shapes. Use thick clean black outlines, flat unblended color, and hard cel shading with only a few shadow shapes. Drop photographic texture, fur detail, pores, and realistic lighting. ${STICKER_FINISH}`,
  kawaii: `Redraw this photo as a kawaii sticker. Use rounded shapes, soft pastel colors, a gentle blush, and clean thick outlines. ${STICKER_FINISH}`,
  watercolor: `Redraw this photo as a loose watercolor painting, not a lightly filtered photo. Use visible paper grain, pigment blooms where color pools, soft wet edges, translucent overlapping washes, and uneven painterly brushwork. Drop photographic sharpness and realistic texture. ${STICKER_FINISH}`,
  "pixel-art": `Redraw this photo as a pixel-art sticker. Use chunky visible pixels, a limited color palette, and crisp hard edges like a 16-bit game sprite. ${STICKER_FINISH}`,
  anime: `Redraw this photo as an anime sticker. Use clean ink linework, large expressive eyes, stylized features, and cel-shaded color like a studio anime frame. ${STICKER_FINISH}`,
  sketch: `Redraw this photo as a pencil-sketch sticker. Use visible graphite strokes, light crosshatching, paper texture, and mostly monochrome shading. ${STICKER_FINISH}`,
  clay: `Redraw this photo as a clay-sculpture sticker. Use soft polymer-clay forms, rounded shapes, slight surface texture, and gentle studio lighting like a stop-motion figure. ${STICKER_FINISH}`,
  outline: `Redraw this photo as an outline sticker. Use one thick even black contour, a white interior, and almost no fill, like a clean die-cut line drawing. ${STICKER_FINISH}`,
};

export function isStickerStyle(value: string): value is StickerStyle {
  return (STICKER_STYLES as readonly string[]).includes(value);
}

export const STYLE_LABELS: Record<StickerStyle, string> = {
  cartoon: "Cartoon",
  kawaii: "Kawaii",
  watercolor: "Watercolor",
  "pixel-art": "Pixel Art",
  anime: "Anime",
  sketch: "Sketch",
  clay: "Clay",
  outline: "Outline",
};

export function styleLabel(style: string | null | undefined) {
  if (!style) {
    return null;
  }
  return isStickerStyle(style) ? STYLE_LABELS[style] : style;
}

export function styleIdFromUrl(url: string | null | undefined) {
  if (!url || !url.includes("#")) {
    return null;
  }
  try {
    const id = new URL(url).hash.replace(/^#/, "");
    const style = new URLSearchParams(id).get("style");
    return style && style.length > 0 ? style : null;
  } catch {
    return null;
  }
}

export function urlWithStyle(url: string, style: string | null) {
  const base = url.split("#")[0];
  if (!style) {
    return base;
  }
  return `${base}#style=${encodeURIComponent(style)}`;
}

export function urlWithoutStyle(url: string) {
  return url.split("#")[0];
}
