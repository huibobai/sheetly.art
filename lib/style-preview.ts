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
    const dullFringe = depth <= 12 && saturation < 0.2 && light > 0.4 && light < 0.82;
    // A grey lobe stuck to the silhouette (table shadow, a rock) is not the subject.
    // A red fruit and a green calyx stay: they are saturated, and the fruit is redder than it is green.
    const dullLobe = depth <= 20 && saturation < 0.32 && light > 0.4 && pr < pg + 26;
    if (nearBackdrop || greyFringe || dullFringe || dullLobe) {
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


function dropPaleAttachment(pixels: Uint8ClampedArray, mask: Uint8Array) {
  const out = mask.slice();
  for (let index = 0; index < mask.length; index += 1) {
    if (!out[index]) {
      continue;
    }
    const offset = index * 4;
    const red = pixels[offset] ?? 0;
    const green = pixels[offset + 1] ?? 0;
    const blue = pixels[offset + 2] ?? 0;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const saturation = max === 0 ? 0 : (max - min) / max;
    const light = (red + green + blue) / (3 * 255);
    const greyCard = saturation < 0.3 && light > 0.48 && red < green + 28;
    if (greyCard) {
      out[index] = 0;
    }
  }
  return out;
}

function mostlyRedFruit(pixels: Uint8ClampedArray, mask: Uint8Array) {
  let count = 0;
  let red = 0;
  for (let index = 0; index < mask.length; index += 1) {
    if (!mask[index]) {
      continue;
    }
    count += 1;
    const offset = index * 4;
    const r = pixels[offset] ?? 0;
    const g = pixels[offset + 1] ?? 0;
    const b = pixels[offset + 2] ?? 0;
    const [L, a, bLab] = rgbToOklab(r, g, b);
    const chroma = Math.hypot(a, bLab);
    const hue = (Math.atan2(bLab, a) * 180) / Math.PI;
    if (L > 0.22 && chroma > 0.075 && hue > 8 && hue < 46) {
      red += 1;
    }
  }
  return count > 80 && red / count > 0.42;
}

function smoothSilhouette(mask: Uint8Array, width: number, height: number, radius: number) {
  const core = largestComponent(mask, width, height);
  const closed = erodeBy(dilate(core, width, height, radius), width, height, radius);
  const src = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < closed.length; index += 1) {
    const value = closed[index] ? 255 : 0;
    const offset = index * 4;
    src[offset] = value;
    src[offset + 1] = value;
    src[offset + 2] = value;
    src[offset + 3] = 255;
  }
  const blurred = boxBlur(src, width, height, 2);
  const rounded = new Uint8Array(closed.length);
  for (let index = 0; index < rounded.length; index += 1) {
    rounded[index] = (blurred[index * 4] ?? 0) >= 128 ? 1 : 0;
  }
  const kept = largestComponent(rounded, width, height);
  return kept.some((value) => value) ? kept : closed;
}

/** Subject mask from the original photo, or a rounded-rect die-cut when the frame is the subject. */
export function previewMask(pixels: Uint8ClampedArray, width: number, height: number) {
  const raw = subjectMask(pixels, width, height);
  if (removedIsClothing(pixels, raw)) {
    return roundedRectMask(width, height);
  }
  if (!maskIsSubject(raw, width, height)) {
    return roundedRectMask(width, height);
  }
  if (mostlyRedFruit(pixels, raw)) {
    const fruit = smoothSilhouette(dropPaleAttachment(pixels, raw), width, height, 12);
    if (maskIsSubject(fruit, width, height)) {
      return fruit;
    }
  }
  const cut = trimFrameEdge(
    trimNarrowTips(
      trimBaseSpikes(
        trimBaseDebris(
          pixels,
          tidyCutout(trimEdgeFringe(pixels, raw, width, height), width, height),
          width,
          height,
        ),
        width,
        height,
      ),
      width,
      height,
    ),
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
  const openRadius = 3;
  const closeRadius = 6;
  const biggest = largestComponent(mask, width, height);
  const eroded = erodeBy(biggest, width, height, openRadius);
  const opened = eroded.some((value) => value) ? dilate(eroded, width, height, openRadius) : biggest;
  const core = largestComponent(opened, width, height);
  const closed = erodeBy(dilate(core, width, height, closeRadius), width, height, closeRadius);
  const src = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < closed.length; index += 1) {
    const value = closed[index] ? 255 : 0;
    const offset = index * 4;
    src[offset] = value;
    src[offset + 1] = value;
    src[offset + 2] = value;
    src[offset + 3] = 255;
  }
  const blurred = boxBlur(src, width, height, 2);
  const rounded = new Uint8Array(closed.length);
  for (let index = 0; index < rounded.length; index += 1) {
    rounded[index] = (blurred[index * 4] ?? 0) >= 140 ? 1 : 0;
  }
  const kept = largestComponent(rounded, width, height);
  return kept.some((value) => value) ? kept : closed;
}

/** Remove thin spikes under the subject, such as a branch or a rock at a cat's paws. */
function trimBaseSpikes(mask: Uint8Array, width: number, height: number) {
  let minY = height;
  let maxY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) {
        continue;
      }
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxY <= minY) {
    return mask;
  }
  const cut = maxY - Math.max(8, Math.round((maxY - minY) * 0.2));
  const lower = new Uint8Array(mask.length);
  for (let index = 0; index < mask.length; index += 1) {
    const y = (index / width) | 0;
    if (y >= cut && mask[index]) {
      lower[index] = 1;
    }
  }
  const opened = dilate(erodeBy(lower, width, height, 12), width, height, 12);
  const out = mask.slice();
  for (let index = 0; index < mask.length; index += 1) {
    const y = (index / width) | 0;
    if (y >= cut) {
      out[index] = opened[index] ? 1 : 0;
    }
  }
  const kept = largestComponent(out, width, height);
  return kept.some((value) => value) ? kept : mask;
}

/** Cut a narrow point hanging under the subject, such as a twig or a rock under a paw. */
function trimNarrowTips(mask: Uint8Array, width: number, height: number) {
  let minY = height;
  let maxY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) {
        continue;
      }
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxY <= minY) {
    return mask;
  }
  const start = maxY - Math.max(10, Math.round((maxY - minY) * 0.1));
  const out = mask.slice();
  for (let y = start; y <= maxY; y += 1) {
    const ref = Math.max(minY, y - 18);
    let above = 0;
    for (let x = 0; x < width; x += 1) {
      if (mask[ref * width + x]) {
        above += 1;
      }
    }
    const limit = Math.max(24, Math.round(above * 0.3));
    let x = 0;
    while (x < width) {
      while (x < width && !out[y * width + x]) {
        x += 1;
      }
      const runStart = x;
      while (x < width && out[y * width + x]) {
        x += 1;
      }
      if (x > runStart && x - runStart < limit) {
        for (let column = runStart; column < x; column += 1) {
          out[y * width + column] = 0;
        }
      }
    }
  }
  const kept = largestComponent(out, width, height);
  return kept.some((value) => value) ? kept : mask;
}

/** Drop a sliver that is only there because the subject was cut off by the photo edge. */
function trimFrameEdge(mask: Uint8Array, width: number, height: number) {
  const margin = Math.max(4, Math.round(Math.min(width, height) * 0.02));
  let touches = false;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) {
        continue;
      }
      if (x < margin || y < margin || x >= width - margin || y >= height - margin) {
        touches = true;
        break;
      }
    }
    if (touches) {
      break;
    }
  }
  if (!touches) {
    return mask;
  }
  const out = mask.slice();
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x < margin || y < margin || x >= width - margin || y >= height - margin) {
        out[y * width + x] = 0;
      }
    }
  }
  const kept = largestComponent(out, width, height);
  return kept.some((value) => value) ? kept : mask;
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
      const paleSlab = light > 0.68 && saturation < 0.2;
      const tableShadow = y > maxY - bboxH * 0.12 && saturation < 0.36 && light > 0.4 && red < green + 24;
      if (paleSlab || tableShadow) {
        out[pixel] = 0;
      }
    }
  }
  const kept = largestComponent(out, width, height);
  return kept.some((value) => value) ? kept : mask;
}

function maskCoverage(mask: Uint8Array) {
  let count = 0;
  for (let index = 0; index < mask.length; index += 1) {
    if (mask[index]) {
      count += 1;
    }
  }
  return count / Math.max(1, mask.length);
}

/** A full-frame face keeps its wrap. Ground trimming would eat that edge. */
function maskFillsFrame(mask: Uint8Array) {
  return maskCoverage(mask) > 0.72;
}

function borderBackground(pixels: Uint8ClampedArray, width: number, height: number) {
  const band = Math.max(2, Math.round(Math.min(width, height) * 0.03));
  let red = 0;
  let green = 0;
  let blue = 0;
  let count = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x >= band && y >= band && x < width - band && y < height - band) {
        continue;
      }
      const offset = (y * width + x) * 4;
      red += pixels[offset] ?? 0;
      green += pixels[offset + 1] ?? 0;
      blue += pixels[offset + 2] ?? 0;
      count += 1;
    }
  }
  const scale = Math.max(1, count);
  return { red: red / scale, green: green / scale, blue: blue / scale };
}

/**
 * Peel a pale ledge and a thin dark line off the bottom of a cut-out.
 * Floods only from the silhouette edge, so chest fur and a whole apple stay.
 */
function trimPrintGround(pixels: Uint8ClampedArray, mask: Uint8Array, width: number, height: number) {
  let minY = height;
  let maxY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) {
        continue;
      }
      if (y < minY) {
        minY = y;
      }
      if (y > maxY) {
        maxY = y;
      }
    }
  }
  if (maxY <= minY) {
    return mask;
  }
  const background = borderBackground(pixels, width, height);
  const outside = new Uint8Array(mask.length);
  for (let index = 0; index < mask.length; index += 1) {
    outside[index] = mask[index] ? 0 : 1;
  }
  const fromOutside = chamfer(outside, width, height);
  const fruit = mostlyRedFruit(pixels, mask);
  const band = maxY - Math.round((maxY - minY) * 0.62);
  const ground = (index: number) => {
    const offset = index * 4;
    const red = pixels[offset] ?? 0;
    const green = pixels[offset + 1] ?? 0;
    const blue = pixels[offset + 2] ?? 0;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const saturation = max === 0 ? 0 : (max - min) / max;
    const light = (red + green + blue) / (3 * 255);
    const distance =
      (red - background.red) ** 2 + (green - background.green) ** 2 + (blue - background.blue) ** 2;
    if (fruit && red > green + 18 && red > blue + 18 && saturation > 0.18) {
      return false;
    }
    const nearEdge = (fromOutside[index] ?? 99) <= 4;
    const pale = light > 0.5 && saturation < 0.22;
    const darkLine = nearEdge && light < 0.4 && saturation < 0.28;
    return distance < 62 * 62 || pale || darkLine;
  };
  const drop = new Uint8Array(mask.length);
  const queue = new Int32Array(mask.length);
  let head = 0;
  let tail = 0;
  const push = (index: number) => {
    if (drop[index] || !mask[index] || !ground(index)) {
      return;
    }
    drop[index] = 1;
    queue[tail] = index;
    tail += 1;
  };
  for (let y = band; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      if (!mask[index] || (fromOutside[index] ?? 99) > 1.5) {
        continue;
      }
      push(index);
    }
  }
  while (head < tail) {
    const index = queue[head];
    head += 1;
    const x = index % width;
    const y = (index / width) | 0;
    if (y < band) {
      continue;
    }
    if (x > 0) {
      push(index - 1);
    }
    if (x + 1 < width) {
      push(index + 1);
    }
    if (y > band) {
      push(index - width);
    }
    if (y + 1 < height) {
      push(index + width);
    }
  }
  const peeled = mask.slice();
  for (let index = 0; index < drop.length; index += 1) {
    if (drop[index]) {
      peeled[index] = 0;
    }
  }
  const lower = new Uint8Array(peeled.length);
  const base = maxY - Math.max(6, Math.round((maxY - minY) * 0.16));
  for (let index = 0; index < peeled.length; index += 1) {
    if (((index / width) | 0) >= base && peeled[index]) {
      lower[index] = 1;
    }
  }
  const opened = dilate(erodeBy(lower, width, height, 5), width, height, 5);
  const out = peeled.slice();
  for (let index = 0; index < peeled.length; index += 1) {
    if (((index / width) | 0) >= base) {
      out[index] = opened[index] ? 1 : 0;
    }
  }
  const closed = erodeBy(dilate(largestComponent(out, width, height), width, height, 3), width, height, 3);
  const kept = largestComponent(closed, width, height);
  return kept.some((value) => value) ? kept : mask;
}

/** Print cut-out. The free preview mask is unchanged. */
export function printMask(pixels: Uint8ClampedArray, width: number, height: number) {
  const mask = previewMask(pixels, width, height);
  if (maskFillsFrame(mask)) {
    return mask;
  }
  return trimPrintGround(pixels, mask, width, height);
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
 * Snap lightness onto a few bands and snap a,b onto a fine grid.
 * The hue stays put, so dark skin stays warm and a red apple stays red.
 * A grey-green shadow blotch is pulled warm. A real green eye or calyx is not.
 */
function posterKeepHue(r: number, g: number, b: number, lightSteps: number): [number, number, number] {
  const [L, a0, b0] = rgbToOklab(r, g, b);
  let a = a0;
  let bLab = b0;
  const lightDiv = Math.max(1, lightSteps - 1);
  const light = Math.round(Math.min(0.94, Math.max(0.06, L)) * lightDiv) / lightDiv;
  let chroma = Math.hypot(a, bLab);
  if (a < -0.004 && chroma < 0.045 && L < 0.75) {
    a = 0.02;
    bLab = Math.max(0.03, Math.abs(bLab));
    chroma = Math.hypot(a, bLab);
  }
  // Dark warm skin is low-chroma. A small brown floor keeps it from turning grey.
  if (a >= 0 && chroma < 0.048 && L > 0.2 && L < 0.72) {
    const scale = 0.04 / Math.max(chroma, 1e-4);
    a *= scale;
    bLab = Math.max(bLab, 0.012) * scale;
    chroma = Math.hypot(a, bLab);
  }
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

/** Solid regions: the colour already shared by the neighbourhood replaces leftover specks. */
function majorityFilter(src: Uint8ClampedArray, width: number, height: number, radius: number, mask: Uint8Array) {
  const out = new Uint8ClampedArray(src.length);
  const rad = Math.max(1, radius);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      const index = pixel * 4;
      if (!mask[pixel]) {
        continue;
      }
      const counts = new Map<number, number>();
      let bestKey = ((src[index] ?? 0) << 16) | ((src[index + 1] ?? 0) << 8) | (src[index + 2] ?? 0);
      let best = 0;
      for (let dy = -rad; dy <= rad; dy += 1) {
        const sy = Math.min(height - 1, Math.max(0, y + dy));
        for (let dx = -rad; dx <= rad; dx += 1) {
          const sx = Math.min(width - 1, Math.max(0, x + dx));
          const neighbor = sy * width + sx;
          if (!mask[neighbor]) {
            continue;
          }
          const at = neighbor * 4;
          const key = ((src[at] ?? 0) << 16) | ((src[at + 1] ?? 0) << 8) | (src[at + 2] ?? 0);
          const next = (counts.get(key) ?? 0) + 1;
          counts.set(key, next);
          if (next > best) {
            best = next;
            bestKey = key;
          }
        }
      }
      out[index] = (bestKey >> 16) & 255;
      out[index + 1] = (bestKey >> 8) & 255;
      out[index + 2] = bestKey & 255;
      out[index + 3] = 255;
    }
  }
  return out;
}

/** Black strokes where two flat colours meet, so a drawing has lines instead of photo shading. */
function regionInk(flat: Uint8ClampedArray, width: number, height: number, mask: Uint8Array, jump: number) {
  const seed = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      if (!mask[pixel]) {
        continue;
      }
      const index = pixel * 4;
      const neighbors = [x + 1 < width ? pixel + 1 : -1, y + 1 < height ? pixel + width : -1];
      for (const otherPixel of neighbors) {
        if (otherPixel < 0 || !mask[otherPixel]) {
          continue;
        }
        const other = otherPixel * 4;
        const delta =
          Math.abs((flat[index] ?? 0) - (flat[other] ?? 0)) +
          Math.abs((flat[index + 1] ?? 0) - (flat[other + 1] ?? 0)) +
          Math.abs((flat[index + 2] ?? 0) - (flat[other + 2] ?? 0));
        if (delta > jump) {
          seed[pixel] = 1;
          seed[otherPixel] = 1;
        }
      }
    }
  }
  return seed;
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

/** A handful of flat colours in the photo's own hues. Shading becomes bands, not a gradient. */
function flattenPalette(src: Uint8ClampedArray, width: number, height: number, mask: Uint8Array, colors: number) {
  const samples: [number, number, number][] = [];
  for (let pixel = 0; pixel < mask.length; pixel += 3) {
    if (!mask[pixel]) {
      continue;
    }
    const index = pixel * 4;
    samples.push(rgbToOklab(src[index] ?? 0, src[index + 1] ?? 0, src[index + 2] ?? 0));
  }
  const out = new Uint8ClampedArray(src.length);
  if (samples.length < colors) {
    out.set(src);
    return out;
  }
  samples.sort((left, right) => left[0] - right[0]);
  const centroids = Array.from({ length: colors }, (_, slot) => {
    const pick = samples[Math.min(samples.length - 1, Math.floor(((slot + 0.5) * samples.length) / colors))];
    return [pick?.[0] ?? 0, pick?.[1] ?? 0, pick?.[2] ?? 0];
  });
  const assign = new Int16Array(mask.length);
  for (let iter = 0; iter < 5; iter += 1) {
    const sum = Array.from({ length: colors }, () => [0, 0, 0, 0]);
    for (let pixel = 0; pixel < mask.length; pixel += 1) {
      if (!mask[pixel]) {
        continue;
      }
      const index = pixel * 4;
      const lab = rgbToOklab(src[index] ?? 0, src[index + 1] ?? 0, src[index + 2] ?? 0);
      let best = 0;
      let bestDistance = Infinity;
      for (let slot = 0; slot < colors; slot += 1) {
        const centroid = centroids[slot] ?? [0, 0, 0];
        const dL = lab[0] - (centroid[0] ?? 0);
        const da = lab[1] - (centroid[1] ?? 0);
        const db = lab[2] - (centroid[2] ?? 0);
        const distance = dL * dL * 2.4 + da * da + db * db;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = slot;
        }
      }
      assign[pixel] = best;
      const bin = sum[best];
      if (!bin) {
        continue;
      }
      bin[0] = (bin[0] ?? 0) + lab[0];
      bin[1] = (bin[1] ?? 0) + lab[1];
      bin[2] = (bin[2] ?? 0) + lab[2];
      bin[3] = (bin[3] ?? 0) + 1;
    }
    for (let slot = 0; slot < colors; slot += 1) {
      const bin = sum[slot];
      const count = bin?.[3] ?? 0;
      if (!count) {
        continue;
      }
      centroids[slot] = [(bin?.[0] ?? 0) / count, (bin?.[1] ?? 0) / count, (bin?.[2] ?? 0) / count];
    }
  }
  const chromatic = centroids.filter((centroid) => Math.hypot(centroid[1] ?? 0, centroid[2] ?? 0) > 0.035);
  const rgb = centroids.map((centroid) => {
    let L = centroid[0] ?? 0;
    let a = centroid[1] ?? 0;
    let b = centroid[2] ?? 0;
    let chroma = Math.hypot(a, b);
    const warmPool = chromatic.filter((other) => (other[1] ?? 0) > 0.015);
    const pool = warmPool.length ? warmPool : chromatic;
    if (chroma < 0.05 && pool.length) {
      let hueA = pool[0]?.[1] ?? 0;
      let hueB = pool[0]?.[2] ?? 0;
      let nearest = Infinity;
      for (const other of pool) {
        const da = a - (other[1] ?? 0);
        const db = b - (other[2] ?? 0);
        const distance = da * da + db * db;
        if (distance < nearest) {
          nearest = distance;
          hueA = other[1] ?? 0;
          hueB = other[2] ?? 0;
        }
      }
      const hueChroma = Math.max(1e-4, Math.hypot(hueA, hueB));
      a = (hueA / hueChroma) * 0.06;
      b = (hueB / hueChroma) * 0.06;
      chroma = 0.06;
    }
    if (a < -0.012 && pool.length) {
      const hueChroma = Math.max(1e-4, Math.hypot(a, b));
      const warm = pool[0];
      let hueA = warm?.[1] ?? 0.04;
      let hueB = warm?.[2] ?? 0.04;
      let nearest = Infinity;
      for (const other of pool) {
        const da = a - (other[1] ?? 0);
        const db = b - (other[2] ?? 0);
        const distance = da * da + db * db;
        if (distance < nearest) {
          nearest = distance;
          hueA = other[1] ?? 0;
          hueB = other[2] ?? 0;
        }
      }
      const scale = Math.max(1e-4, Math.hypot(hueA, hueB));
      a = (hueA / scale) * Math.max(0.05, Math.min(0.1, hueChroma));
      b = (hueB / scale) * Math.max(0.05, Math.min(0.1, hueChroma));
      chroma = Math.hypot(a, b);
    }
    if (a > 0.012 && chroma > 0.03) {
      const target = Math.min(0.18, chroma * 1.28);
      a = (a / chroma) * target;
      b = (b / chroma) * target;
    }
    if (L < 0.2 && chroma > 0.04) {
      L = 0.24;
    }
    return oklabToRgb(L, a, b);
  });
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const slot = assign[pixel] ?? -1;
    if (slot < 0) {
      continue;
    }
    const color = rgb[slot] ?? [0, 0, 0];
    const index = pixel * 4;
    out[index] = color[0];
    out[index + 1] = color[1];
    out[index + 2] = color[2];
    out[index + 3] = 255;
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

function colorKeyAt(src: Uint8ClampedArray, index: number) {
  return ((src[index] ?? 0) << 16) | ((src[index + 1] ?? 0) << 8) | (src[index + 2] ?? 0);
}

function hueGap(left: [number, number, number], right: [number, number, number]) {
  const leftChroma = Math.hypot(left[1], left[2]);
  const rightChroma = Math.hypot(right[1], right[2]);
  if (leftChroma < 0.04 || rightChroma < 0.04) {
    return 0;
  }
  let gap = Math.abs(Math.atan2(left[2], left[1]) - Math.atan2(right[2], right[1]));
  if (gap > Math.PI) {
    gap = Math.PI * 2 - gap;
  }
  return gap;
}

/**
 * Fold speckles into the large colour beside them.
 * A darker blob that is big enough to be an eye, or a different hue big enough to be a stem, stays.
 */
function coalesceRegions(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  minArea: number,
  weldLight = 0,
) {
  const labels = new Int32Array(mask.length);
  labels.fill(-1);
  const queue = new Int32Array(mask.length);
  const areas: number[] = [];
  const keys: number[] = [];
  const labs: [number, number, number][] = [];
  let label = 0;
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || labels[start] >= 0) {
      continue;
    }
    const key = colorKeyAt(src, start * 4);
    let head = 0;
    let tail = 0;
    labels[start] = label;
    queue[tail] = start;
    tail += 1;
    let area = 0;
    let lSum = 0;
    let aSum = 0;
    let bSum = 0;
    while (head < tail) {
      const index = queue[head] ?? 0;
      head += 1;
      area += 1;
      const at = index * 4;
      const lab = rgbToOklab(src[at] ?? 0, src[at + 1] ?? 0, src[at + 2] ?? 0);
      lSum += lab[0];
      aSum += lab[1];
      bSum += lab[2];
      const x = index % width;
      const y = (index / width) | 0;
      const neighbors = [
        x > 0 ? index - 1 : -1,
        x + 1 < width ? index + 1 : -1,
        y > 0 ? index - width : -1,
        y + 1 < height ? index + width : -1,
      ];
      for (const next of neighbors) {
        if (next < 0 || !mask[next] || labels[next] >= 0) {
          continue;
        }
        if (colorKeyAt(src, next * 4) !== key) {
          continue;
        }
        labels[next] = label;
        queue[tail] = next;
        tail += 1;
      }
    }
    areas.push(area);
    keys.push(key);
    labs.push([lSum / area, aSum / area, bSum / area]);
    label += 1;
  }
  const bestNeighbor = new Int32Array(label);
  bestNeighbor.fill(-1);
  const bestArea = new Int32Array(label);
  bestArea.fill(-1);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const id = labels[index] ?? -1;
      if (id < 0) {
        continue;
      }
      const neighbors = [x + 1 < width ? index + 1 : -1, y + 1 < height ? index + width : -1];
      for (const next of neighbors) {
        if (next < 0) {
          continue;
        }
        const other = labels[next] ?? -1;
        if (other < 0 || other === id) {
          continue;
        }
        const otherArea = areas[other] ?? 0;
        if (otherArea > (bestArea[id] ?? -1)) {
          bestArea[id] = otherArea;
          bestNeighbor[id] = other;
        }
        if ((areas[id] ?? 0) < otherArea || bestNeighbor[other] < 0) {
          if ((areas[id] ?? 0) > (bestArea[other] ?? -1)) {
            bestArea[other] = areas[id] ?? 0;
            bestNeighbor[other] = id;
          }
        }
      }
    }
  }
  const replace = keys.slice();
  for (let id = 0; id < label; id += 1) {
    const area = areas[id] ?? 0;
    const neighbor = bestNeighbor[id] ?? -1;
    if (area >= minArea || neighbor < 0) {
      continue;
    }
    const mine = labs[id] ?? [0, 0, 0];
    const theirs = labs[neighbor] ?? [0, 0, 0];
    const closeShade =
      weldLight > 0 &&
      (areas[neighbor] ?? 0) > area &&
      Math.abs(mine[0] - theirs[0]) < weldLight &&
      hueGap(mine, theirs) < 0.5;
    if (!closeShade) {
      if (area >= minArea) {
        continue;
      }
      const keepHue = area > minArea * 0.28 && hueGap(mine, theirs) > 0.55;
      const keepDark = area > minArea * 0.8 && mine[0] + 0.2 < theirs[0];
      if (keepHue || keepDark) {
        continue;
      }
    }
    replace[id] = keys[neighbor] ?? replace[id] ?? 0;
  }
  const out = new Uint8ClampedArray(src.length);
  for (let index = 0; index < mask.length; index += 1) {
    const id = labels[index] ?? -1;
    if (id < 0) {
      continue;
    }
    const key = replace[id] ?? 0;
    const at = index * 4;
    out[at] = (key >> 16) & 255;
    out[at + 1] = (key >> 8) & 255;
    out[at + 2] = key & 255;
    out[at + 3] = 255;
  }
  return out;
}

/** A dark feature (eye, stripe, stem) is drawn as its rim, not as a filled black hole. */
function featureRim(flat: Uint8ClampedArray, width: number, height: number, mask: Uint8Array) {
  const seed = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      if (!mask[pixel]) {
        continue;
      }
      const at = pixel * 4;
      const lab = rgbToOklab(flat[at] ?? 0, flat[at + 1] ?? 0, flat[at + 2] ?? 0);
      if (lab[0] >= 0.36) {
        continue;
      }
      const neighbors = [
        x > 0 ? pixel - 1 : -1,
        x + 1 < width ? pixel + 1 : -1,
        y > 0 ? pixel - width : -1,
        y + 1 < height ? pixel + width : -1,
      ];
      for (const next of neighbors) {
        if (next < 0 || !mask[next]) {
          continue;
        }
        const there = next * 4;
        const other = rgbToOklab(flat[there] ?? 0, flat[there + 1] ?? 0, flat[there + 2] ?? 0);
        if (other[0] > lab[0] + 0.1) {
          seed[pixel] = 1;
          break;
        }
      }
    }
  }
  return seed;
}

function clearFruitInteriorInk(
  ink: Float32Array,
  flat: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  height: number,
) {
  let minY = height;
  let maxY = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) {
        continue;
      }
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxY <= minY) {
    return;
  }
  const stemCut = minY + (maxY - minY) * 0.3;
  for (let y = 0; y < height; y += 1) {
    if (y < stemCut) {
      continue;
    }
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      if (!mask[pixel]) {
        continue;
      }
      const at = pixel * 4;
      const lab = rgbToOklab(flat[at] ?? 0, flat[at + 1] ?? 0, flat[at + 2] ?? 0);
      const chroma = Math.hypot(lab[1], lab[2]);
      const hue = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
      if (chroma > 0.09 && hue > 15 && hue < 52) {
        ink[pixel] = INF;
      }
    }
  }
}

function drawingSeams(
  flat: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  features: boolean,
) {
  const seed = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      if (!mask[pixel]) {
        continue;
      }
      const neighbors = [x + 1 < width ? pixel + 1 : -1, y + 1 < height ? pixel + width : -1];
      for (const otherPixel of neighbors) {
        if (otherPixel < 0 || !mask[otherPixel]) {
          continue;
        }
        const leftAt = pixel * 4;
        const rightAt = otherPixel * 4;
        const left = rgbToOklab(flat[leftAt] ?? 0, flat[leftAt + 1] ?? 0, flat[leftAt + 2] ?? 0);
        const right = rgbToOklab(flat[rightAt] ?? 0, flat[rightAt + 1] ?? 0, flat[rightAt + 2] ?? 0);
        const darker = Math.min(left[0], right[0]);
        const feature = features && Math.abs(left[0] - right[0]) > 0.16 && darker < 0.32;
        if (hueGap(left, right) > 0.8 || feature) {
          seed[pixel] = 1;
          seed[otherPixel] = 1;
        }
      }
    }
  }
  return seed;
}

function posterFill(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  lightSteps: number,
  minArea: number,
  cleanup: number,
  weldLight = 0,
) {
  const painted = new Uint8ClampedArray(src.length);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    if (!mask[pixel]) {
      continue;
    }
    const index = pixel * 4;
    const [r, g, b] = posterKeepHue(src[index] ?? 0, src[index + 1] ?? 0, src[index + 2] ?? 0, lightSteps);
    painted[index] = r;
    painted[index + 1] = g;
    painted[index + 2] = b;
    painted[index + 3] = 255;
  }
  let cleaned = painted;
  for (let pass = 0; pass < (weldLight > 0 ? 2 : 1); pass += 1) {
    cleaned = coalesceRegions(cleaned, width, height, mask, minArea, weldLight);
  }
  return majorityFilter(cleaned, width, height, cleanup, mask);
}

/** A close portrait: a lot of warm shadow plus a yellow wrap. A cat and an apple are not. */
function faceLike(src: Uint8ClampedArray, mask: Uint8Array) {
  let count = 0;
  let dark = 0;
  let yellow = 0;
  for (let index = 0; index < mask.length; index += 2) {
    if (!mask[index]) {
      continue;
    }
    const at = index * 4;
    const [L, a, bLab] = rgbToOklab(src[at] ?? 0, src[at + 1] ?? 0, src[at + 2] ?? 0);
    const chroma = Math.hypot(a, bLab);
    const hue = (Math.atan2(bLab, a) * 180) / Math.PI;
    count += 1;
    if (L < 0.45 && a > -0.01) {
      dark += 1;
    }
    if (L > 0.62 && chroma > 0.08 && hue > 68 && hue < 108) {
      yellow += 1;
    }
  }
  return count > 40 && dark / count > 0.32 && yellow / count > 0.035;
}

/** Median of the neighbourhood, so pores and salt-and-pepper specks disappear before any colour snap. */
function medianSmooth(src: Uint8ClampedArray, width: number, height: number, radius: number, mask: Uint8Array) {
  const rad = Math.max(1, radius);
  const out = new Uint8ClampedArray(src.length);
  const samples: { luma: number; r: number; g: number; b: number }[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      const index = pixel * 4;
      if (!mask[pixel]) {
        continue;
      }
      samples.length = 0;
      for (let dy = -rad; dy <= rad; dy += 1) {
        const sy = Math.min(height - 1, Math.max(0, y + dy));
        for (let dx = -rad; dx <= rad; dx += 1) {
          const sx = Math.min(width - 1, Math.max(0, x + dx));
          const neighbor = sy * width + sx;
          if (!mask[neighbor]) {
            continue;
          }
          const at = neighbor * 4;
          const r = src[at] ?? 0;
          const g = src[at + 1] ?? 0;
          const b = src[at + 2] ?? 0;
          samples.push({ luma: r * 0.299 + g * 0.587 + b * 0.114, r, g, b });
        }
      }
      samples.sort((left, right) => left.luma - right.luma);
      const mid = samples[samples.length >> 1] ?? { r: src[index] ?? 0, g: src[index + 1] ?? 0, b: src[index + 2] ?? 0 };
      out[index] = mid.r;
      out[index + 1] = mid.g;
      out[index + 2] = mid.b;
      out[index + 3] = 255;
    }
  }
  return out;
}

function isHeadwrap(L: number, chroma: number, hue: number) {
  return chroma > 0.08 && hue > 68 && hue < 115 && L > 0.55;
}

function isScarf(L: number, chroma: number, hue: number) {
  return chroma > 0.1 && hue > 40 && hue < 75 && L > 0.42;
}

/** One yellow for the wrap and one orange for the scarf, so the cloth pattern does not speckle. */
function clothFill(src: Uint8ClampedArray, mask: Uint8Array) {
  let wrapCount = 0;
  let wrapL = 0;
  let wrapA = 0;
  let wrapB = 0;
  let scarfCount = 0;
  let scarfL = 0;
  let scarfA = 0;
  let scarfB = 0;
  for (let index = 0; index < mask.length; index += 1) {
    if (!mask[index]) {
      continue;
    }
    const at = index * 4;
    const [L, a, bLab] = rgbToOklab(src[at] ?? 0, src[at + 1] ?? 0, src[at + 2] ?? 0);
    const chroma = Math.hypot(a, bLab);
    const hue = (Math.atan2(bLab, a) * 180) / Math.PI;
    if (isHeadwrap(L, chroma, hue)) {
      wrapCount += 1;
      wrapL += L;
      wrapA += a;
      wrapB += bLab;
    } else if (isScarf(L, chroma, hue)) {
      scarfCount += 1;
      scarfL += L;
      scarfA += a;
      scarfB += bLab;
    }
  }
  return {
    wrap: wrapCount > 40 ? oklabToRgb(wrapL / wrapCount, wrapA / wrapCount, wrapB / wrapCount) : null,
    scarf: scarfCount > 40 ? oklabToRgb(scarfL / scarfCount, scarfA / scarfCount, scarfB / scarfCount) : null,
  };
}

/** Eyes, nostrils, and the mouth: darker than the skin around them, with the specks removed. */
function portraitPlanes(src: Uint8ClampedArray, width: number, height: number, mask: Uint8Array) {
  const field = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < mask.length; index += 1) {
    if (!mask[index]) {
      continue;
    }
    const at = index * 4;
    const [L] = rgbToOklab(src[at] ?? 0, src[at + 1] ?? 0, src[at + 2] ?? 0);
    field[at] = Math.round(Math.min(1, Math.max(0, L)) * 255);
  }
  const blurred = boxBlur(field, width, height, Math.max(10, Math.round(Math.min(width, height) * 0.04)));
  const darkSeed = new Uint8Array(mask.length);
  for (let index = 0; index < mask.length; index += 1) {
    if (!mask[index]) {
      continue;
    }
    const at = index * 4;
    const [L, a, bLab] = rgbToOklab(src[at] ?? 0, src[at + 1] ?? 0, src[at + 2] ?? 0);
    const chroma = Math.hypot(a, bLab);
    const hue = (Math.atan2(bLab, a) * 180) / Math.PI;
    if (isHeadwrap(L, chroma, hue) || isScarf(L, chroma, hue)) {
      continue;
    }
    const local = (blurred[at] ?? 0) / 255;
    if (L + 0.07 < local && L < 0.46) {
      darkSeed[index] = 1;
    }
  }
  const shortSide = Math.min(width, height);
  const cap = shortSide * shortSide;
  return dilate(keepComponents(darkSeed, width, height, 48, Math.round(cap * 0.0045)), width, height, 1);
}

function keepComponents(seed: Uint8Array, width: number, height: number, minArea: number, maxArea: number) {
  const labels = new Int32Array(seed.length);
  labels.fill(-1);
  const queue = new Int32Array(seed.length);
  const kept = new Uint8Array(seed.length);
  for (let start = 0; start < seed.length; start += 1) {
    if (!seed[start] || labels[start] >= 0) {
      continue;
    }
    let head = 0;
    let tail = 0;
    labels[start] = 1;
    queue[tail] = start;
    tail += 1;
    const cells = [start];
    while (head < tail) {
      const index = queue[head] ?? 0;
      head += 1;
      const x = index % width;
      const y = (index / width) | 0;
      const neighbors = [
        x > 0 ? index - 1 : -1,
        x + 1 < width ? index + 1 : -1,
        y > 0 ? index - width : -1,
        y + 1 < height ? index + width : -1,
      ];
      for (const next of neighbors) {
        if (next < 0 || !seed[next] || labels[next] >= 0) {
          continue;
        }
        labels[next] = 1;
        queue[tail] = next;
        tail += 1;
        cells.push(next);
      }
    }
    if (cells.length >= minArea && cells.length <= maxArea) {
      for (const index of cells) {
        kept[index] = 1;
      }
    }
  }
  return kept;
}

function planeRim(seed: Uint8Array, width: number, height: number) {
  const rim = new Uint8Array(seed.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      if (!seed[pixel]) {
        continue;
      }
      const neighbors = [
        x > 0 ? pixel - 1 : -1,
        x + 1 < width ? pixel + 1 : -1,
        y > 0 ? pixel - width : -1,
        y + 1 < height ? pixel + width : -1,
      ];
      for (const next of neighbors) {
        if (next < 0 || !seed[next]) {
          rim[pixel] = 1;
          break;
        }
      }
    }
  }
  return rim;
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
  const portrait = faceLike(src, mask);
  const smooth = bilateral(src, width, height, portrait ? 4 : 3, portrait ? 2.2 : 1.8, portrait ? 32 : 26);
  const prepared = portrait ? medianSmooth(smooth, width, height, 3, mask) : smooth;
  const planes = portrait ? portraitPlanes(prepared, width, height, mask) : null;
  const cloth = portrait ? clothFill(prepared, mask) : null;
  const painted = new Uint8ClampedArray(src.length);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const index = pixel * 4;
    let r = prepared[index] ?? 0;
    let g = prepared[index + 1] ?? 0;
    let b = prepared[index + 2] ?? 0;
    if (planes?.[pixel]) {
      [r, g, b] = oklabToRgb(0.34, 0.045, 0.05);
    } else if (portrait && cloth) {
      const [L, a, bLab] = rgbToOklab(r, g, b);
      const chroma = Math.hypot(a, bLab);
      const hue = (Math.atan2(bLab, a) * 180) / Math.PI;
      if (isHeadwrap(L, chroma, hue) && cloth.wrap) {
        [r, g, b] = cloth.wrap;
      } else if (isScarf(L, chroma, hue) && cloth.scarf) {
        [r, g, b] = cloth.scarf;
      } else if (!isHeadwrap(L, chroma, hue) && !isScarf(L, chroma, hue)) {
        [r, g, b] = oklabToRgb(0.84, 0.028, 0.04);
      }
    }
    [r, g, b] = posterKeepHue(r, g, b, 5);
    painted[index] = r;
    painted[index + 1] = g;
    painted[index + 2] = b;
    painted[index + 3] = 255;
  }
  const voted = majorityFilter(painted, width, height, 2, mask);
  const flat = portrait ? coalesceRegions(voted, width, height, mask, Math.max(70, Math.round(shortSide * 0.28))) : voted;
  const ink = portrait
    ? chamfer(planeRim(planes ?? new Uint8Array(mask.length), width, height), width, height)
    : featureInk(smooth, width, height, mask, 78, Math.max(18, Math.round(shortSide * 0.055)));
  clearFruitInteriorInk(ink, flat, mask, width, height);
  const stroke = portrait ? 2.6 : 2.2;
  const ring = Math.max(4.4, Math.min(6, shortSide * 0.016));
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

/** A light paper fill. A red subject stays light red so the contour still reads as the fruit. */
function lightOutlineFill(r: number, g: number, b: number, portrait: boolean): [number, number, number] {
  const [L, a, bLab] = rgbToOklab(r, g, b);
  const chroma = Math.hypot(a, bLab);
  const hue = (Math.atan2(bLab, a) * 180) / Math.PI;
  if (portrait) {
    if (isHeadwrap(L, chroma, hue)) {
      return oklabToRgb(0.92, 0.015, 0.11);
    }
    if (isScarf(L, chroma, hue)) {
      return oklabToRgb(0.88, 0.05, 0.07);
    }
    return oklabToRgb(0.9, 0.02, 0.028);
  }
  if (chroma > 0.06 && hue > 5 && hue < 55) {
    return oklabToRgb(Math.min(0.74, Math.max(0.56, L + 0.14)), a, bLab);
  }
  return oklabToRgb(Math.min(0.93, 0.8 + L * 0.1), a * 0.65, bLab * 0.65);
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
  const portrait = faceLike(src, mask);
  const fruit = !portrait && mostlyRedFruit(src, mask);
  const smooth = bilateral(src, width, height, 3, 2.6, 40);
  const prepared = portrait ? medianSmooth(smooth, width, height, 2, mask) : smooth;
  const marks = portrait ? portraitPlanes(prepared, width, height, mask) : null;
  const ink = portrait
    ? chamfer(planeRim(marks ?? new Uint8Array(mask.length), width, height), width, height)
    : fruit
      ? new Float32Array(mask.length).fill(INF)
      : featureInk(smooth, width, height, mask, 74, Math.max(36, Math.round(shortSide * 0.11)));
  const stroke = 2.6;
  const ring = Math.max(3.4, Math.min(5.6, shortSide * 0.018));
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
    const [r, g, b] = fruit
      ? oklabToRgb(0.64, 0.13, 0.09)
      : lightOutlineFill(prepared[index] ?? 0, prepared[index + 1] ?? 0, prepared[index + 2] ?? 0, portrait);
    writePixel(dst, index, r, g, b);
  }
}

function paintName(dst: Uint8ClampedArray, width: number, height: number, mask: Uint8Array, label: string) {
  const glyphs: Record<string, string[]> = {
    A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
    E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    M: ["10001", "11011", "10101", "10001", "10001", "10001", "10001"],
    N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    W: ["10001", "10001", "10001", "10101", "10101", "01010", "01010"],
    X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  };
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
  const text = label.toUpperCase();
  const glyphW = 5;
  const glyphH = 7;
  const gap = 1;
  const units = text.length * (glyphW + gap) - gap;
  const scale = Math.max(2, Math.floor(Math.min((maxX - minX) * 0.72 / units, (maxY - minY) * 0.22 / glyphH)));
  const wordW = units * scale;
  const wordH = glyphH * scale;
  const originX = Math.round((minX + maxX) / 2 - wordW / 2);
  const originY = Math.round((minY + maxY) / 2 - wordH / 2);
  for (let index = 0; index < mask.length; index += 1) {
    if (!mask[index]) {
      continue;
    }
    writePixel(dst, index * 4, 236, 228, 214);
  }
  text.split("").forEach((letter, letterIndex) => {
    const rows = glyphs[letter];
    if (!rows) {
      return;
    }
    rows.forEach((row, rowIndex) => {
      for (let col = 0; col < glyphW; col += 1) {
        if (row[col] !== "1") {
          continue;
        }
        const x0 = originX + letterIndex * (glyphW + gap) * scale + col * scale;
        const y0 = originY + rowIndex * scale;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            const x = x0 + dx;
            const y = y0 + dy;
            if (x < 0 || y < 0 || x >= width || y >= height || !mask[y * width + x]) {
              continue;
            }
            writePixel(dst, (y * width + x) * 4, 36, 28, 26);
          }
        }
      }
    });
  });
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
  const portrait = faceLike(src, mask);
  const fruit = !portrait && mostlyRedFruit(src, mask);
  const base = portrait
    ? medianSmooth(bilateral(src, width, height, 4, 2.2, 32), width, height, 3, mask)
    : bilateral(src, width, height, fruit ? 4 : 2, fruit ? 2.6 : 1.5, fruit ? 36 : 20);
  const planes = portrait ? portraitPlanes(base, width, height, mask) : null;
  const cloth = portrait ? clothFill(base, mask) : null;
  const flat = new Uint8ClampedArray(src.length);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    if (!paintMask[pixel]) {
      continue;
    }
    const index = pixel * 4;
    let r = base[index] ?? 0;
    let g = base[index + 1] ?? 0;
    let b = base[index + 2] ?? 0;
    if (planes?.[pixel]) {
      [r, g, b] = oklabToRgb(0.36, 0.046, 0.052);
    } else if (portrait && cloth) {
      const [L, a, bLab] = rgbToOklab(r, g, b);
      const chroma = Math.hypot(a, bLab);
      const hue = (Math.atan2(bLab, a) * 180) / Math.PI;
      if (isHeadwrap(L, chroma, hue) && cloth.wrap) {
        [r, g, b] = cloth.wrap;
      } else if (isScarf(L, chroma, hue) && cloth.scarf) {
        [r, g, b] = cloth.scarf;
      } else if (!isHeadwrap(L, chroma, hue) && !isScarf(L, chroma, hue)) {
        [r, g, b] = oklabToRgb(0.58, 0.04, 0.056);
      }
    }
    [r, g, b] = posterKeepHue(r, g, b, portrait ? 4 : 3);
    flat[index] = r;
    flat[index + 1] = g;
    flat[index + 2] = b;
    flat[index + 3] = 255;
  }
  const voted = majorityFilter(flat, width, height, portrait ? 2 : 3, paintMask);
  const cleaned = voted;
  const bloom = boxBlur(
    cleaned,
    width,
    height,
    Math.max(8, Math.round(shortSide * (portrait ? 0.02 : fruit ? 0.04 : 0.055))),
  );
  const cell = Math.max(40, Math.round(shortSide / 3.2));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      if (!paintMask[pixel]) {
        continue;
      }
      const index = pixel * 4;
      const flatWeight = portrait ? 0.74 : fruit ? 0.4 : 0.32;
      let r = (cleaned[index] ?? 0) * flatWeight + (bloom[index] ?? 0) * (1 - flatWeight);
      let g = (cleaned[index + 1] ?? 0) * flatWeight + (bloom[index + 1] ?? 0) * (1 - flatWeight);
      let b = (cleaned[index + 2] ?? 0) * flatWeight + (bloom[index + 2] ?? 0) * (1 - flatWeight);
      const pool = valueNoise(x, y, cell);
      if (pool > 0.52) {
        const lift = (pool - 0.52) * (portrait ? 0.18 : 0.55);
        r += (236 - r) * lift;
        g += (226 - g) * lift;
        b += (208 - b) * lift;
      }
      const edgeDist = contour[pixel] ?? INF;
      const rim = portrait ? 9 : 18;
      if (!mask[pixel] || (edgeDist > 0 && edgeDist < rim)) {
        const shade = mask[pixel] ? 0.58 + edgeDist * 0.04 : 0.42;
        r *= shade;
        g *= shade;
        b *= shade * 0.9;
      }
      const grain = portrait ? 0.94 + hash2(x, y) * 0.12 : 0.86 + hash2(x, y) * 0.32;
      const fiber = 0.94 + hash2(x * 3 + 2, y * 5 + 1) * 0.12;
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

function namedStandIn(style: StickerStyle, src: Uint8ClampedArray, mask: Uint8Array, width: number, height: number) {
  if (Math.min(width, height) <= 160) {
    return null;
  }
  if (style === "kawaii" || style === "anime" || style === "clay" || style === "pixel-art") {
    return style === "pixel-art" ? "Pixel Art" : style === "kawaii" ? "Kawaii" : style === "anime" ? "Anime" : "Clay";
  }
  if (style === "watercolor" && !faceLike(src, mask)) {
    return "Watercolor";
  }
  if (style === "outline" && mostlyRedFruit(src, mask)) {
    return "Outline";
  }
  return null;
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
  const standIn = namedStandIn(style, src, mask, width, height);
  if (standIn) {
    paintName(dst, width, height, paintMask, standIn);
    return { pixels: dst, paintMask };
  }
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
 * Original photo as a sticker: subject only, even white die-cut, clear outside the border.
 * Uses the same mask as the free preview. No model.
 */
export function renderCutoutSticker(pixels: Uint8ClampedArray, width: number, height: number): RgbaImage {
  return compositeDieCut(pixels, width, height, printMask(pixels, width, height));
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
