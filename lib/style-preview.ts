import { subjectMask } from "@/lib/sticker-sheet";
import type { StickerStyle } from "@/lib/sticker-styles";

/**
 * Local stand-in for a sticker look.
 * Pixel work only: no network, no model, no /api/generate.
 * The paid drawing still happens on download.
 */

export type RgbaImage = {
  data: Uint8ClampedArray;
  width: number;
  height: number;
};

const INF = 1e8;

function clampByte(value: number) {
  if (value < 0) {
    return 0;
  }
  if (value > 255) {
    return 255;
  }
  return value;
}

function luminanceOf(r: number, g: number, b: number) {
  return (r * 77 + g * 150 + b * 29) >> 8;
}

function saturate(r: number, g: number, b: number, amount: number) {
  const avg = (r + g + b) / 3;
  return [
    clampByte(avg + (r - avg) * amount),
    clampByte(avg + (g - avg) * amount),
    clampByte(avg + (b - avg) * amount),
  ];
}

function posterize(value: number, levels: number) {
  const step = 255 / (levels - 1);
  return clampByte(Math.round(Math.round(value / step) * step));
}

function hash2(x: number, y: number) {
  let n = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise(x: number, y: number, cell: number) {
  const gx = Math.floor(x / cell);
  const gy = Math.floor(y / cell);
  const tx = x / cell - gx;
  const ty = y / cell - gy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hash2(gx, gy);
  const b = hash2(gx + 1, gy);
  const c = hash2(gx, gy + 1);
  const d = hash2(gx + 1, gy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Distance from pixels where `seed` is 1. Approximate Euclidean, one pass each way. */
function chamfer(seed: Uint8Array, width: number, height: number) {
  const dist = new Float32Array(width * height);
  dist.fill(INF);
  for (let index = 0; index < seed.length; index += 1) {
    if (seed[index]) {
      dist[index] = 0;
    }
  }
  const straight = 1;
  const diagonal = 1.41421356;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const index = row + x;
      let best = dist[index];
      if (x > 0) {
        best = Math.min(best, dist[index - 1] + straight);
      }
      if (y > 0) {
        best = Math.min(best, dist[index - width] + straight);
        if (x > 0) {
          best = Math.min(best, dist[index - width - 1] + diagonal);
        }
        if (x + 1 < width) {
          best = Math.min(best, dist[index - width + 1] + diagonal);
        }
      }
      dist[index] = best;
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x -= 1) {
      const index = row + x;
      let best = dist[index];
      if (x + 1 < width) {
        best = Math.min(best, dist[index + 1] + straight);
      }
      if (y + 1 < height) {
        best = Math.min(best, dist[index + width] + straight);
        if (x + 1 < width) {
          best = Math.min(best, dist[index + width + 1] + diagonal);
        }
        if (x > 0) {
          best = Math.min(best, dist[index + width - 1] + diagonal);
        }
      }
      dist[index] = best;
    }
  }
  return dist;
}

function dilate(mask: Uint8Array, width: number, height: number, radius: number) {
  if (radius <= 0) {
    return mask;
  }
  const dist = chamfer(mask, width, height);
  const out = new Uint8Array(mask.length);
  for (let index = 0; index < out.length; index += 1) {
    out[index] = dist[index] <= radius ? 1 : 0;
  }
  return out;
}

function luminance(src: Uint8ClampedArray, width: number, height: number) {
  const lum = new Uint8Array(width * height);
  for (let pixel = 0, index = 0; pixel < lum.length; pixel += 1, index += 4) {
    lum[pixel] = luminanceOf(src[index] ?? 0, src[index + 1] ?? 0, src[index + 2] ?? 0);
  }
  return lum;
}

function sobel(lum: Uint8Array, width: number, height: number) {
  const mag = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const gx =
        -(lum[index - width - 1] ?? 0) +
        (lum[index - width + 1] ?? 0) -
        2 * (lum[index - 1] ?? 0) +
        2 * (lum[index + 1] ?? 0) -
        (lum[index + width - 1] ?? 0) +
        (lum[index + width + 1] ?? 0);
      const gy =
        -(lum[index - width - 1] ?? 0) -
        2 * (lum[index - width] ?? 0) -
        (lum[index - width + 1] ?? 0) +
        (lum[index + width - 1] ?? 0) +
        2 * (lum[index + width] ?? 0) +
        (lum[index + width + 1] ?? 0);
      mag[index] = Math.min(255, (Math.abs(gx) + Math.abs(gy)) >> 2);
    }
  }
  return mag;
}

function boxBlur(src: Uint8ClampedArray, width: number, height: number, radius: number) {
  const rad = Math.max(1, Math.round(radius));
  const horizontal = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const prefixR = new Float32Array(width + 1);
    const prefixG = new Float32Array(width + 1);
    const prefixB = new Float32Array(width + 1);
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      prefixR[x + 1] = prefixR[x] + (src[index] ?? 0);
      prefixG[x + 1] = prefixG[x] + (src[index + 1] ?? 0);
      prefixB[x + 1] = prefixB[x] + (src[index + 2] ?? 0);
    }
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(width - 1, x + rad);
      const count = x1 - x0 + 1;
      const out = (y * width + x) * 3;
      horizontal[out] = (prefixR[x1 + 1] - prefixR[x0]) / count;
      horizontal[out + 1] = (prefixG[x1 + 1] - prefixG[x0]) / count;
      horizontal[out + 2] = (prefixB[x1 + 1] - prefixB[x0]) / count;
    }
  }
  const out = new Uint8ClampedArray(width * height * 4);
  for (let x = 0; x < width; x += 1) {
    const prefixR = new Float32Array(height + 1);
    const prefixG = new Float32Array(height + 1);
    const prefixB = new Float32Array(height + 1);
    for (let y = 0; y < height; y += 1) {
      const index = (y * width + x) * 3;
      prefixR[y + 1] = prefixR[y] + horizontal[index];
      prefixG[y + 1] = prefixG[y] + horizontal[index + 1];
      prefixB[y + 1] = prefixB[y] + horizontal[index + 2];
    }
    for (let y = 0; y < height; y += 1) {
      const y0 = Math.max(0, y - rad);
      const y1 = Math.min(height - 1, y + rad);
      const count = y1 - y0 + 1;
      const index = (y * width + x) * 4;
      out[index] = (prefixR[y1 + 1] - prefixR[y0]) / count;
      out[index + 1] = (prefixG[y1 + 1] - prefixG[y0]) / count;
      out[index + 2] = (prefixB[y1 + 1] - prefixB[y0]) / count;
      out[index + 3] = 255;
    }
  }
  return out;
}

/** Drop a grey fringe that is still stuck to the silhouette, such as a soft shadow. */
function trimEdgeFringe(pixels: Uint8ClampedArray, mask: Uint8Array, width: number, height: number) {
  const corners = [
    [1, 1],
    [width - 2, 1],
    [1, height - 2],
    [width - 2, height - 2],
  ];
  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  for (const [x, y] of corners) {
    if (x < 0 || y < 0 || x >= width || y >= height) {
      continue;
    }
    const index = (y * width + x) * 4;
    red += pixels[index] ?? 0;
    green += pixels[index + 1] ?? 0;
    blue += pixels[index + 2] ?? 0;
    count += 1;
  }
  if (!count) {
    return mask;
  }
  red /= count;
  green /= count;
  blue /= count;
  const inside = chamfer(outsideSeed(mask), width, height);
  const limit = 78 * 78;
  const out = mask.slice();
  for (let index = 0; index < mask.length; index += 1) {
    const depth = inside[index] ?? INF;
    if (!mask[index] || depth > 24) {
      continue;
    }
    const offset = index * 4;
    const pr = pixels[offset] ?? 0;
    const pg = pixels[offset + 1] ?? 0;
    const pb = pixels[offset + 2] ?? 0;
    const dr = pr - red;
    const dg = pg - green;
    const db = pb - blue;
    const max = Math.max(pr, pg, pb);
    const min = Math.min(pr, pg, pb);
    const saturation = max === 0 ? 0 : (max - min) / max;
    const light = (pr + pg + pb) / (3 * 255);
    const nearBackdrop = depth <= 14 && dr * dr + dg * dg + db * db < limit;
    const greyFringe = depth <= 16 && saturation < 0.16 && light > 0.7;
    if (nearBackdrop || greyFringe) {
      out[index] = 0;
    }
  }
  return out;
}

function roundedRectMask(width: number, height: number) {
  const inset = Math.max(2, Math.round(Math.min(width, height) * 0.035));
  const rectW = width - inset * 2;
  const rectH = height - inset * 2;
  const radius = Math.max(4, Math.round(Math.min(rectW, rectH) * 0.14));
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const lx = x - inset;
      const ly = y - inset;
      if (lx < 0 || ly < 0 || lx >= rectW || ly >= rectH) {
        continue;
      }
      const cx = Math.min(Math.max(lx, radius), rectW - radius);
      const cy = Math.min(Math.max(ly, radius), rectH - radius);
      const dx = lx - cx;
      const dy = ly - cy;
      if (dx * dx + dy * dy <= radius * radius) {
        mask[y * width + x] = 1;
      }
    }
  }
  return mask;
}

function maskIsSubject(mask: Uint8Array, width: number, height: number) {
  let count = 0;
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) {
        continue;
      }
      count += 1;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  const ratio = count / Math.max(1, width * height);
  if (ratio < 0.045 || ratio > 0.9) {
    return false;
  }
  const touches =
    Number(minX <= 1) + Number(maxX >= width - 2) + Number(minY <= 1) + Number(maxY >= height - 2);
  // A photo that fills the frame (a portrait, a scarf edge to edge) is the sticker.
  // A cut-out subject keeps a margin on at least one side.
  if (touches >= 4 && ratio > 0.5) {
    return false;
  }
  return true;
}

/** A colourful surround is clothing, not a backdrop, so the whole frame is the sticker. */
function removedIsClothing(pixels: Uint8ClampedArray, mask: Uint8Array) {
  let saturation = 0;
  let count = 0;
  for (let index = 0; index < mask.length; index += 1) {
    if (mask[index]) {
      continue;
    }
    const offset = index * 4;
    const red = pixels[offset] ?? 0;
    const green = pixels[offset + 1] ?? 0;
    const blue = pixels[offset + 2] ?? 0;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    saturation += max === 0 ? 0 : (max - min) / max;
    count += 1;
  }
  if (count < mask.length * 0.18) {
    return false;
  }
  return saturation / count > 0.4;
}

/** Subject mask from the original photo, or a rounded-rect die-cut when the frame is the subject. */
export function previewMask(pixels: Uint8ClampedArray, width: number, height: number) {
  const raw = subjectMask(pixels, width, height);
  if (removedIsClothing(pixels, raw) || !maskIsSubject(raw, width, height)) {
    return roundedRectMask(width, height);
  }
  const cut = trimBaseDebris(
    pixels,
    tidyCutout(trimEdgeFringe(pixels, raw, width, height), width, height),
    width,
    height,
  );
  if (!maskIsSubject(cut, width, height)) {
    return roundedRectMask(width, height);
  }
  return cut;
}

function writePixel(dst: Uint8ClampedArray, index: number, r: number, g: number, b: number) {
  dst[index] = clampByte(r);
  dst[index + 1] = clampByte(g);
  dst[index + 2] = clampByte(b);
  dst[index + 3] = 255;
}

function largestComponent(mask: Uint8Array, width: number, height: number) {
  const seen = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  let best: number[] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || seen[start]) {
      continue;
    }
    const pixels: number[] = [];
    let head = 0;
    let tail = 0;
    seen[start] = 1;
    queue[tail] = start;
    tail += 1;
    while (head < tail) {
      const index = queue[head];
      head += 1;
      pixels.push(index);
      const x = index % width;
      const y = (index / width) | 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dy) continue;
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (mask[next] && !seen[next]) {
            seen[next] = 1;
            queue[tail] = next;
            tail += 1;
          }
        }
      }
    }
    if (pixels.length > best.length) {
      best = pixels;
    }
  }
  const out = new Uint8Array(mask.length);
  for (const index of best) {
    out[index] = 1;
  }
  return out;
}

function erodeBy(mask: Uint8Array, width: number, height: number, radius: number) {
  if (radius <= 0) return mask;
  const outside = new Uint8Array(mask.length);
  for (let index = 0; index < mask.length; index += 1) {
    outside[index] = mask[index] ? 0 : 1;
  }
  const dist = chamfer(outside, width, height);
  const out = new Uint8Array(mask.length);
  for (let index = 0; index < mask.length; index += 1) {
    out[index] = mask[index] && (dist[index] ?? 0) > radius ? 1 : 0;
  }
  return out;
}

function tidyCutout(mask: Uint8Array, width: number, height: number) {
  const openRadius = 2;
  const closeRadius = 2;
  const biggest = largestComponent(mask, width, height);
  const eroded = erodeBy(biggest, width, height, openRadius);
  const opened = eroded.some((value) => value) ? dilate(eroded, width, height, openRadius) : biggest;
  const core = largestComponent(opened, width, height);
  return erodeBy(dilate(core, width, height, closeRadius), width, height, closeRadius);
}

/** Drop a pale slab under the subject, such as the wall a cat is sitting on. */
function trimBaseDebris(pixels: Uint8ClampedArray, mask: Uint8Array, width: number, height: number) {
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) {
        continue;
      }
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) {
    return mask;
  }
  const bboxH = maxY - minY + 1;
  const start = maxY - Math.floor(bboxH * 0.2);
  const out = mask.slice();
  for (let y = start; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const pixel = y * width + x;
      if (!out[pixel]) {
        continue;
      }
      const offset = pixel * 4;
      const red = pixels[offset] ?? 0;
      const green = pixels[offset + 1] ?? 0;
      const blue = pixels[offset + 2] ?? 0;
      const max = Math.max(red, green, blue);
      const min = Math.min(red, green, blue);
      const saturation = max === 0 ? 0 : (max - min) / max;
      const light = (red + green + blue) / (3 * 255);
      if (light > 0.68 && saturation < 0.2) {
        out[pixel] = 0;
      }
    }
  }
  const kept = largestComponent(out, width, height);
  return kept.some((value) => value) ? kept : mask;
}

/** Drop short ink flecks so a line drawing stays a few strokes, not photo grain. */
function keepLongStrokes(seed: Uint8Array, width: number, height: number, minimum: number) {
  const seen = new Uint8Array(seed.length);
  const kept = new Uint8Array(seed.length);
  const queue = new Int32Array(seed.length);
  for (let start = 0; start < seed.length; start += 1) {
    if (!seed[start] || seen[start]) {
      continue;
    }
    const pixels: number[] = [];
    let head = 0;
    let tail = 0;
    seen[start] = 1;
    queue[tail] = start;
    tail += 1;
    while (head < tail) {
      const index = queue[head];
      head += 1;
      pixels.push(index);
      const x = index % width;
      const y = (index / width) | 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (!dx && !dy) {
            continue;
          }
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
            continue;
          }
          const next = ny * width + nx;
          if (seed[next] && !seen[next]) {
            seen[next] = 1;
            queue[tail] = next;
            tail += 1;
          }
        }
      }
    }
    if (pixels.length < minimum) {
      continue;
    }
    for (const index of pixels) {
      kept[index] = 1;
    }
  }
  return kept;
}

function srgbToLinear(channel: number) {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(channel: number) {
  const value = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
  return clampByte(value * 255);
}

function rgbToOklab(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l = L + 0.3963377774 * a + 0.2158037573 * b;
  const m = L - 0.1055613458 * a - 0.0638541728 * b;
  const s = L - 0.0894841775 * a - 1.291485548 * b;
  const l3 = l * l * l;
  const m3 = m * m * m;
  const s3 = s * s * s;
  return [
    linearToSrgb(4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3),
    linearToSrgb(-1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3),
    linearToSrgb(-0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3),
  ];
}

/**
 * Snap lightness (and a little chroma) without moving the hue.
 * Dark skin stays dark and warm. A red apple stays red. Eyes stay darker than cheeks.
 */
function posterKeepHue(r: number, g: number, b: number, lightSteps: number): [number, number, number] {
  const [L, a, bLab] = rgbToOklab(r, g, b);
  const lightDiv = Math.max(1, lightSteps - 1);
  const light = Math.round(Math.min(0.94, Math.max(0.06, L)) * lightDiv) / lightDiv;
  const chroma = Math.hypot(a, bLab);
  if (chroma < 0.012) {
    return oklabToRgb(light, 0, 0);
  }
  const warm = a > 0.02 ? 1.22 : 1;
  const grid = 0.025;
  return oklabToRgb(
    light,
    Math.round((a * warm) / grid) * grid,
    Math.round((bLab * (a > 0.02 ? 1.08 : 1)) / grid) * grid,
  );
}

/** Edge-preserving smooth. A face averages with itself, not with the leaves behind it. */
function bilateral(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
  sigmaSpace: number,
  sigmaColor: number,
) {
  const rad = Math.max(1, Math.round(radius));
  const out = new Uint8ClampedArray(src.length);
  const spaceDenom = 2 * sigmaSpace * sigmaSpace;
  const colorDenom = 2 * sigmaColor * sigmaColor;
  const space = new Float32Array((rad * 2 + 1) * (rad * 2 + 1));
  for (let dy = -rad; dy <= rad; dy += 1) {
    for (let dx = -rad; dx <= rad; dx += 1) {
      space[(dy + rad) * (rad * 2 + 1) + (dx + rad)] = Math.exp(-(dx * dx + dy * dy) / spaceDenom);
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const red = src[index] ?? 0;
      const green = src[index + 1] ?? 0;
      const blue = src[index + 2] ?? 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let weight = 0;
      for (let dy = -rad; dy <= rad; dy += 1) {
        const sy = Math.min(height - 1, Math.max(0, y + dy));
        for (let dx = -rad; dx <= rad; dx += 1) {
          const sx = Math.min(width - 1, Math.max(0, x + dx));
          const sample = (sy * width + sx) * 4;
          const dr = (src[sample] ?? 0) - red;
          const dg = (src[sample + 1] ?? 0) - green;
          const db = (src[sample + 2] ?? 0) - blue;
          const spatial = space[(dy + rad) * (rad * 2 + 1) + (dx + rad)] ?? 0;
          const tone = Math.exp(-(dr * dr + dg * dg + db * db) / colorDenom);
          const w = spatial * tone;
          sumR += (src[sample] ?? 0) * w;
          sumG += (src[sample + 1] ?? 0) * w;
          sumB += (src[sample + 2] ?? 0) * w;
          weight += w;
        }
      }
      out[index] = sumR / weight;
      out[index + 1] = sumG / weight;
      out[index + 2] = sumB / weight;
      out[index + 3] = 255;
    }
  }
  return out;
}

function featureInk(src: Uint8ClampedArray, width: number, height: number, mask: Uint8Array, threshold: number, minimum: number) {
  const edges = sobel(luminance(src, width, height), width, height);
  const seed = new Uint8Array(width * height);
  for (let index = 0; index < seed.length; index += 1) {
    if (mask[index] && (edges[index] ?? 0) > threshold) {
      seed[index] = 1;
    }
  }
  return chamfer(keepLongStrokes(seed, width, height, minimum), width, height);
}

function paintCartoon(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  contour: Float32Array,
) {
  const shortSide = Math.min(width, height);
  const smooth = bilateral(src, width, height, 2, 1.35, 22);
  const flat = new Uint8ClampedArray(src.length);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const index = pixel * 4;
    const [r, g, b] = posterKeepHue(smooth[index] ?? 0, smooth[index + 1] ?? 0, smooth[index + 2] ?? 0, 6);
    flat[index] = r;
    flat[index + 1] = g;
    flat[index + 2] = b;
  }
  const ink = featureInk(smooth, width, height, mask, 48, Math.max(12, Math.round(shortSide * 0.04)));
  const stroke = 1.8;
  const ring = Math.max(4.4, shortSide * 0.014);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    if (!mask[pixel]) {
      continue;
    }
    const index = pixel * 4;
    const line = ink[pixel] <= stroke || ((contour[pixel] ?? INF) > 0 && (contour[pixel] ?? INF) <= ring);
    if (line) {
      writePixel(dst, index, 18, 14, 16);
      continue;
    }
    writePixel(dst, index, flat[index] ?? 0, flat[index + 1] ?? 0, flat[index + 2] ?? 0);
  }
}

function paintOutline(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  contour: Float32Array,
) {
  const shortSide = Math.min(width, height);
  const smooth = bilateral(src, width, height, 2, 1.2, 18);
  const flat = new Uint8ClampedArray(src.length);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const index = pixel * 4;
    const [r, g, b] = posterKeepHue(smooth[index] ?? 0, smooth[index + 1] ?? 0, smooth[index + 2] ?? 0, 5);
    flat[index] = r;
    flat[index + 1] = g;
    flat[index + 2] = b;
  }
  const ink = featureInk(smooth, width, height, mask, 42, 10);
  const stroke = 1.45;
  const ring = Math.max(4.6, shortSide * 0.014);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    if (!mask[pixel]) {
      continue;
    }
    const index = pixel * 4;
    const line = ink[pixel] <= stroke || ((contour[pixel] ?? INF) > 0 && (contour[pixel] ?? INF) <= ring);
    if (line) {
      writePixel(dst, index, 16, 12, 14);
      continue;
    }
    writePixel(dst, index, flat[index] ?? 0, flat[index + 1] ?? 0, flat[index + 2] ?? 0);
  }
}

function paintWatercolor(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  paintMask: Uint8Array,
  contour: Float32Array,
) {
  const shortSide = Math.min(width, height);
  const soft = boxBlur(src, width, height, Math.max(1, Math.round(shortSide * 0.008)));
  const flat = new Uint8ClampedArray(src.length);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    if (!paintMask[pixel]) {
      continue;
    }
    const index = pixel * 4;
    const [r, g, b] = posterKeepHue(soft[index] ?? 0, soft[index + 1] ?? 0, soft[index + 2] ?? 0, 6);
    flat[index] = r;
    flat[index + 1] = g;
    flat[index + 2] = b;
    flat[index + 3] = 255;
  }
  const bloom = boxBlur(flat, width, height, Math.max(3, Math.round(shortSide * 0.018)));
  const cell = Math.max(28, Math.round(shortSide / 5));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      if (!paintMask[pixel]) {
        continue;
      }
      const index = pixel * 4;
      let r = (flat[index] ?? 0) * 0.72 + (bloom[index] ?? 0) * 0.28;
      let g = (flat[index + 1] ?? 0) * 0.72 + (bloom[index + 1] ?? 0) * 0.28;
      let b = (flat[index + 2] ?? 0) * 0.72 + (bloom[index + 2] ?? 0) * 0.28;
      const pool = valueNoise(x, y, cell);
      if (pool > 0.72) {
        const lift = (pool - 0.72) * 0.35;
        r += (236 - r) * lift;
        g += (228 - g) * lift;
        b += (220 - b) * lift;
      }
      const edgeDist = contour[pixel] ?? INF;
      if (!mask[pixel] || (edgeDist > 0 && edgeDist < 7)) {
        const shade = mask[pixel] ? 0.72 + edgeDist * 0.035 : 0.55;
        r *= shade;
        g *= shade;
        b *= shade * 0.94;
      }
      const grain = 0.9 + hash2(x, y) * 0.16;
      const fiber = 0.94 + hash2(x * 3 + 2, y * 5 + 1) * 0.1;
      writePixel(dst, index, r * grain * fiber, g * grain * fiber, b * grain * fiber);
    }
  }
}

function paintKawaii(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  contour: Float32Array,
) {
  const soft = boxBlur(src, width, height, Math.max(1, Math.round(Math.min(width, height) * 0.006)));
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    if (!mask[pixel]) {
      continue;
    }
    const index = pixel * 4;
    let r = (soft[index] ?? 0) * 0.4 + (src[index] ?? 0) * 0.6;
    let g = (soft[index + 1] ?? 0) * 0.4 + (src[index + 1] ?? 0) * 0.6;
    let b = (soft[index + 2] ?? 0) * 0.4 + (src[index + 2] ?? 0) * 0.6;
    r = r * 0.9 + 16;
    g = g * 0.9 + 12;
    b = b * 0.92 + 16;
    [r, g, b] = saturate(r, g, b, 1.22);
    const lum = luminanceOf(r, g, b);
    if (lum > 155 && lum < 225) {
      r += 16;
      b += 8;
    }
    r = posterize(r, 7);
    g = posterize(g, 7);
    b = posterize(b, 7);
    const edgeDist = contour[pixel] ?? INF;
    if (edgeDist > 0 && edgeDist <= 2.1) {
      r *= 0.45;
      g *= 0.42;
      b *= 0.5;
    }
    writePixel(dst, index, r, g, b);
  }
}

function paintPixel(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
) {
  const block = Math.max(5, Math.round(Math.min(width, height) / 26));
  const cols = Math.ceil(width / block);
  const rows = Math.ceil(height / block);
  const colors = new Uint8ClampedArray(cols * rows * 3);
  for (let by = 0; by < rows; by += 1) {
    for (let bx = 0; bx < cols; bx += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      const x1 = Math.min(width, (bx + 1) * block);
      const y1 = Math.min(height, (by + 1) * block);
      for (let y = by * block; y < y1; y += 1) {
        for (let x = bx * block; x < x1; x += 1) {
          const pixel = y * width + x;
          if (!mask[pixel]) {
            continue;
          }
          const index = pixel * 4;
          r += src[index] ?? 0;
          g += src[index + 1] ?? 0;
          b += src[index + 2] ?? 0;
          count += 1;
        }
      }
      if (!count) {
        continue;
      }
      let pr = r / count;
      let pg = g / count;
      let pb = b / count;
      [pr, pg, pb] = saturate(pr, pg, pb, 1.4);
      const slot = (by * cols + bx) * 3;
      colors[slot] = posterize(pr, 5);
      colors[slot + 1] = posterize(pg, 5);
      colors[slot + 2] = posterize(pb, 5);
    }
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      if (!mask[pixel]) {
        continue;
      }
      const slot = (Math.floor(y / block) * cols + Math.floor(x / block)) * 3;
      let r = colors[slot] ?? 0;
      let g = colors[slot + 1] ?? 0;
      let b = colors[slot + 2] ?? 0;
      if (x % block === 0 || y % block === 0) {
        r *= 0.78;
        g *= 0.78;
        b *= 0.78;
      }
      writePixel(dst, pixel * 4, r, g, b);
    }
  }
}

function paintAnime(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  edges: Uint8Array,
  contour: Float32Array,
) {
  const inkSeed = new Uint8Array(width * height);
  for (let index = 0; index < inkSeed.length; index += 1) {
    if (mask[index] && (edges[index] ?? 0) > 46) {
      inkSeed[index] = 1;
    }
  }
  const ink = chamfer(inkSeed, width, height);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    if (!mask[pixel]) {
      continue;
    }
    const index = pixel * 4;
    let r = src[index] ?? 0;
    let g = src[index + 1] ?? 0;
    let b = src[index + 2] ?? 0;
    const lum = Math.max(1, luminanceOf(r, g, b));
    const band = Math.round(lum / 56) * 56;
    const scale = band / lum;
    r = clampByte(r * scale);
    g = clampByte(g * scale);
    b = clampByte(b * scale);
    [r, g, b] = saturate(r, g, b, 1.48);
    const line = ink[pixel] <= 1.05 || ((contour[pixel] ?? INF) > 0 && (contour[pixel] ?? INF) <= 1.8);
    if (line) {
      r *= 0.12;
      g *= 0.1;
      b *= 0.16;
    }
    writePixel(dst, index, r, g, b);
  }
}

function paintSketch(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  lum: Uint8Array,
  edges: Uint8Array,
  contour: Float32Array,
) {
  const inkSeed = new Uint8Array(width * height);
  for (let index = 0; index < inkSeed.length; index += 1) {
    if (mask[index] && (edges[index] ?? 0) > 30) {
      inkSeed[index] = 1;
    }
  }
  const ink = chamfer(inkSeed, width, height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      if (!mask[pixel]) {
        continue;
      }
      const index = pixel * 4;
      const line = ink[pixel] <= 1.15 || ((contour[pixel] ?? INF) > 0 && (contour[pixel] ?? INF) <= 2.6);
      if (line) {
        writePixel(dst, index, 42, 38, 34);
        continue;
      }
      const gray = clampByte((((lum[pixel] ?? 0) - 128) * 1.4 + 142));
      let r = gray * 0.9 + 18;
      let g = gray * 0.86 + 14;
      let b = gray * 0.78 + 10;
      r = r * 0.8 + (src[index] ?? 0) * 0.2;
      g = g * 0.8 + (src[index + 1] ?? 0) * 0.2;
      b = b * 0.8 + (src[index + 2] ?? 0) * 0.2;
      const spacing = gray < 95 ? 3 : gray < 155 ? 5 : 0;
      if (spacing && (x + y) % spacing === 0) {
        r *= 0.68;
        g *= 0.68;
        b *= 0.68;
      }
      if (spacing && gray < 120 && (x - y + width) % (spacing + 2) === 0) {
        r *= 0.78;
        g *= 0.78;
        b *= 0.78;
      }
      writePixel(dst, index, r, g, b);
    }
  }
}

function paintClay(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  contour: Float32Array,
) {
  const soft = boxBlur(src, width, height, Math.max(2, Math.round(Math.min(width, height) * 0.018)));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      if (!mask[pixel]) {
        continue;
      }
      const index = pixel * 4;
      let r = (soft[index] ?? 0) * 0.72 + (src[index] ?? 0) * 0.28;
      let g = (soft[index + 1] ?? 0) * 0.72 + (src[index + 1] ?? 0) * 0.28;
      let b = (soft[index + 2] ?? 0) * 0.72 + (src[index + 2] ?? 0) * 0.28;
      [r, g, b] = saturate(r, g, b, 1.18);
      const light = 1.08 - (y / height - 0.22) * 0.42 - Math.max(0, x / width - 0.4) * 0.12;
      r *= light;
      g *= light;
      b *= light;
      const lum = luminanceOf(clampByte(r), clampByte(g), clampByte(b));
      if (y / height < 0.42 && lum > 150) {
        r += 16;
        g += 14;
        b += 10;
      }
      r = posterize(r, 8);
      g = posterize(g, 8);
      b = posterize(b, 8);
      const edgeDist = contour[pixel] ?? INF;
      if (edgeDist > 0 && edgeDist <= 2.2) {
        r *= 0.62;
        g *= 0.58;
        b *= 0.55;
      }
      writePixel(dst, index, r, g, b);
    }
  }
}

/** Continue the subject's own colour past the cut-out so a blur does not import the backdrop. */
function extendSubject(src: Uint8ClampedArray, mask: Uint8Array, width: number, height: number, radius: number) {
  const out = new Uint8ClampedArray(src);
  let filled = mask.slice();
  for (let pass = 0; pass < radius; pass += 1) {
    const next = filled.slice();
    let grew = false;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = y * width + x;
        if (filled[index]) {
          continue;
        }
        let source = -1;
        for (let dy = -1; dy <= 1 && source < 0; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
              continue;
            }
            const neighbor = ny * width + nx;
            if (filled[neighbor]) {
              source = neighbor;
              break;
            }
          }
        }
        if (source < 0) {
          continue;
        }
        const from = source * 4;
        const to = index * 4;
        out[to] = out[from] ?? 0;
        out[to + 1] = out[from + 1] ?? 0;
        out[to + 2] = out[from + 2] ?? 0;
        out[to + 3] = 255;
        next[index] = 1;
        grew = true;
      }
    }
    filled = next;
    if (!grew) {
      break;
    }
  }
  return out;
}

function outsideSeed(mask: Uint8Array) {
  const outside = new Uint8Array(mask.length);
  for (let index = 0; index < mask.length; index += 1) {
    outside[index] = mask[index] ? 0 : 1;
  }
  return outside;
}

function paintStyle(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  style: StickerStyle,
  mask: Uint8Array,
) {
  const dst = new Uint8ClampedArray(src.length);
  const field = extendSubject(src, mask, width, height, Math.max(8, Math.round(Math.min(width, height) * 0.08)));
  const soften = Math.max(2, Math.round(Math.min(width, height) * 0.006));
  const flat = boxBlur(field, width, height, soften);
  const lum = luminance(flat, width, height);
  const edges = sobel(lum, width, height);
  const contour = chamfer(outsideSeed(mask), width, height);
  const bleed = style === "watercolor" ? Math.max(3, Math.round(Math.min(width, height) * 0.012)) : 0;
  const paintMask = bleed > 0 ? dilate(mask, width, height, bleed) : mask;
  if (style === "cartoon") {
    paintCartoon(field, dst, width, height, paintMask, contour);
  } else if (style === "outline") {
    paintOutline(field, dst, width, height, paintMask, contour);
  } else if (style === "watercolor") {
    paintWatercolor(field, dst, width, height, mask, paintMask, contour);
  } else if (style === "kawaii") {
    paintKawaii(flat, dst, width, height, paintMask, contour);
  } else if (style === "pixel-art") {
    paintPixel(src, dst, width, height, paintMask);
  } else if (style === "anime") {
    paintAnime(flat, dst, width, height, paintMask, edges, contour);
  } else if (style === "sketch") {
    paintSketch(flat, dst, width, height, paintMask, lum, edges, contour);
  } else {
    paintClay(flat, dst, width, height, paintMask, contour);
  }
  return { pixels: dst, paintMask };
}

function compositeDieCut(
  styled: Uint8ClampedArray,
  width: number,
  height: number,
  paintMask: Uint8Array,
) {
  const border = Math.max(10, Math.round(Math.min(width, height) * 0.045));
  const pad = border + 2;
  const outW = width + pad * 2;
  const outH = height + pad * 2;
  const placed = new Uint8Array(outW * outH);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (paintMask[y * width + x]) {
        placed[(y + pad) * outW + (x + pad)] = 1;
      }
    }
  }
  const dist = chamfer(placed, outW, outH);
  const outside = new Uint8Array(placed.length);
  for (let index = 0; index < placed.length; index += 1) {
    outside[index] = placed[index] ? 0 : 1;
  }
  const inside = chamfer(outside, outW, outH);
  const out = new Uint8ClampedArray(outW * outH * 4);
  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      const pixel = y * outW + x;
      const distance = dist[pixel] ?? INF;
      const index = pixel * 4;
      if (placed[pixel]) {
        const sx = x - pad;
        const sy = y - pad;
        const source = (sy * width + sx) * 4;
        const fade = Math.min(1, (inside[pixel] ?? 1) / 3.2);
        const red = styled[source] ?? 0;
        const green = styled[source + 1] ?? 0;
        const blue = styled[source + 2] ?? 0;
        out[index] = red * fade + 255 * (1 - fade);
        out[index + 1] = green * fade + 255 * (1 - fade);
        out[index + 2] = blue * fade + 255 * (1 - fade);
        out[index + 3] = 255;
      } else if (distance <= border) {
        out[index] = 255;
        out[index + 1] = 255;
        out[index + 2] = 255;
        out[index + 3] = 255;
      }
    }
  }
  return { data: out, width: outW, height: outH };
}

/**
 * Styled sticker preview: the subject's colours, a bold look, and a white die-cut border.
 * `mask` is the subject from `previewMask`. Pass the same mask for every look on one photo.
 */
export function renderStickerPreview(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  style: StickerStyle,
  mask: Uint8Array = previewMask(pixels, width, height),
): RgbaImage {
  const painted = paintStyle(pixels, width, height, style, mask);
  return compositeDieCut(painted.pixels, width, height, painted.paintMask);
}
