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

function smoothMask(mask: Uint8Array, width: number, height: number) {
  const radius = Math.max(2, Math.round(Math.min(width, height) * 0.007));
  const src = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < mask.length; index += 1) {
    const value = mask[index] ? 255 : 0;
    const offset = index * 4;
    src[offset] = value;
    src[offset + 1] = value;
    src[offset + 2] = value;
    src[offset + 3] = 255;
  }
  const blurred = boxBlur(src, width, height, radius);
  const out = new Uint8Array(mask.length);
  for (let index = 0; index < out.length; index += 1) {
    out[index] = (blurred[index * 4] ?? 0) >= 132 ? 1 : 0;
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
    if (!mask[index] || (inside[index] ?? INF) > 12) {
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
    const nearBackdrop = dr * dr + dg * dg + db * db < limit;
    const greyFringe = saturation < 0.16 && dr * dr + dg * dg + db * db < 120 * 120;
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

/** Subject mask from the original photo, or a rounded-rect die-cut when the frame is the subject. */
export function previewMask(pixels: Uint8ClampedArray, width: number, height: number) {
  const cut = trimEdgeFringe(pixels, smoothMask(subjectMask(pixels, width, height), width, height), width, height);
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

function posterFlat(r: number, g: number, b: number) {
  const lift = (value: number) => 78 + (value / 255) * 177;
  const saturated = saturate(lift(r), lift(g), lift(b), 1.8);
  return [posterize(saturated[0], 6), posterize(saturated[1], 6), posterize(saturated[2], 6)];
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

function paintCartoon(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  contour: Float32Array,
) {
  const shortSide = Math.min(width, height);
  const color = boxBlur(src, width, height, Math.max(3, Math.round(shortSide * 0.024)));
  const form = boxBlur(src, width, height, Math.max(4, Math.round(shortSide * 0.032)));
  const edges = sobel(luminance(form, width, height), width, height);
  const inkSeed = new Uint8Array(width * height);
  for (let index = 0; index < inkSeed.length; index += 1) {
    if (mask[index] && (edges[index] ?? 0) > 72) {
      inkSeed[index] = 1;
    }
  }
  const ink = chamfer(keepLongStrokes(inkSeed, width, height, Math.max(18, Math.round(shortSide * 0.35))), width, height);
  const stroke = Math.max(1.6, shortSide * 0.004);
  const ring = Math.max(3.4, shortSide * 0.012);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    if (!mask[pixel]) {
      continue;
    }
    const index = pixel * 4;
    const [r, g, b] = posterFlat(color[index] ?? 0, color[index + 1] ?? 0, color[index + 2] ?? 0);
    const line = ink[pixel] <= stroke || ((contour[pixel] ?? INF) > 0 && (contour[pixel] ?? INF) <= ring);
    if (line) {
      writePixel(dst, index, 18, 16, 20);
      continue;
    }
    writePixel(dst, index, r, g, b);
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
  const form = boxBlur(src, width, height, Math.max(6, Math.round(shortSide * 0.05)));
  const detail = boxBlur(src, width, height, Math.max(2, Math.round(shortSide * 0.012)));
  const edges = sobel(luminance(detail, width, height), width, height);
  const inkSeed = new Uint8Array(width * height);
  let subject = 0;
  for (let index = 0; index < inkSeed.length; index += 1) {
    if (mask[index]) {
      subject += 1;
    }
    if (mask[index] && (edges[index] ?? 0) > 64) {
      inkSeed[index] = 1;
    }
  }
  const ink = chamfer(
    keepLongStrokes(inkSeed, width, height, Math.max(36, Math.round(subject * 0.006))),
    width,
    height,
  );
  const stroke = Math.min(3.2, Math.max(1.7, shortSide * 0.006));
  const ring = Math.min(8, Math.max(3.2, shortSide * 0.02));
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    if (!mask[pixel]) {
      continue;
    }
    const index = pixel * 4;
    const line = ink[pixel] <= stroke || ((contour[pixel] ?? INF) > 0 && (contour[pixel] ?? INF) <= ring);
    if (line) {
      writePixel(dst, index, 12, 10, 14);
      continue;
    }
    const r = (form[index] ?? 0) * 0.62 + 86;
    const g = (form[index + 1] ?? 0) * 0.62 + 86;
    const b = (form[index + 2] ?? 0) * 0.62 + 86;
    writePixel(dst, index, r, g, b);
  }
}

function paintWatercolor(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  paintMask: Uint8Array,
  edges: Uint8Array,
  contour: Float32Array,
) {
  const shortSide = Math.min(width, height);
  const tight = boxBlur(src, width, height, Math.max(4, shortSide * 0.03));
  const wide = boxBlur(src, width, height, Math.max(7, shortSide * 0.055));
  const cell = Math.max(16, Math.round(shortSide / 9));
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      if (!paintMask[pixel]) {
        continue;
      }
      const index = pixel * 4;
      const bled = !mask[pixel];
      const wash = bled ? wide : tight;
      const srcR = src[index] ?? 0;
      const srcG = src[index + 1] ?? 0;
      const srcB = src[index + 2] ?? 0;
      const mix = bled ? 0.06 : 0.34;
      let r = (wash[index] ?? 0) * (1 - mix) + srcR * mix;
      let g = (wash[index + 1] ?? 0) * (1 - mix) + srcG * mix;
      let b = (wash[index + 2] ?? 0) * (1 - mix) + srcB * mix;
      const lum = luminanceOf(clampByte(r), clampByte(g), clampByte(b));
      if (lum < 48) {
        const open = (48 - lum) * 0.45;
        r += open;
        g += open;
        b += open;
      }
      [r, g, b] = saturate(r, g, b, 1.32);
      const pigment = (valueNoise(x, y, cell) - 0.5) * 16;
      r += pigment;
      g += pigment;
      b += pigment;
      const grain = 0.9 + hash2(x, y) * 0.16;
      r *= grain;
      g *= grain;
      b *= grain;
      const edge = edges[pixel] ?? 0;
      if (!bled && edge > 110) {
        const ink = Math.min(0.18, (edge - 110) / 500);
        r *= 1 - ink;
        g *= 1 - ink;
        b *= 1 - ink;
      }
      const edgeDist = contour[pixel] ?? INF;
      if (!bled && edgeDist > 0 && edgeDist <= 1.5) {
        r *= 0.7;
        g *= 0.7;
        b *= 0.7;
      }
      writePixel(dst, index, r, g, b);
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
    paintWatercolor(field, dst, width, height, mask, paintMask, edges, contour);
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
        out[index] = styled[source] ?? 0;
        out[index + 1] = styled[source + 1] ?? 0;
        out[index + 2] = styled[source + 2] ?? 0;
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
