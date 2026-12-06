import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { STICKER_STYLES } from "../lib/sticker-styles.ts";
import { renderStickerPreview } from "../lib/style-preview.ts";

function fill(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = paint(x, y);
      const index = (y * width + x) * 4;
      data[index] = r;
      data[index + 1] = g;
      data[index + 2] = b;
      data[index + 3] = 255;
    }
  }
  return data;
}

/** White field with a red square that gets brighter toward the right. */
function redSubject() {
  const width = 80;
  const height = 80;
  const data = fill(width, height, (x, y) => {
    if (x >= 22 && x < 58 && y >= 20 && y < 60) {
      const t = (x - 22) / 36;
      return [70 + Math.round(t * 170), 30, 36];
    }
    return [246, 246, 248];
  });
  return { data, width, height };
}

function at(image, x, y) {
  const index = (y * image.width + x) * 4;
  return [
    image.data[index] ?? 0,
    image.data[index + 1] ?? 0,
    image.data[index + 2] ?? 0,
    image.data[index + 3] ?? 0,
  ];
}

function subjectPixels(image) {
  const pixels = [];
  for (let index = 0; index < image.data.length; index += 4) {
    const r = image.data[index] ?? 0;
    const g = image.data[index + 1] ?? 0;
    const b = image.data[index + 2] ?? 0;
    const a = image.data[index + 3] ?? 0;
    if (a < 250) {
      continue;
    }
    if (r > 245 && g > 245 && b > 245) {
      continue;
    }
    pixels.push([r, g, b]);
  }
  return pixels;
}

function meanSaturation(pixels) {
  let total = 0;
  for (const [r, g, b] of pixels) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    total += max === 0 ? 0 : (max - min) / max;
  }
  return total / Math.max(1, pixels.length);
}

test("every look is a die-cut sticker and keeps a red subject red", () => {
  const source = redSubject();
  for (const style of STICKER_STYLES) {
    const image = renderStickerPreview(source.data, source.width, source.height, style);
    assert.ok(image.width > source.width, style);
    assert.ok(image.height > source.height, style);
    assert.equal(at(image, 0, 0)[3], 0, `${style} corner stays clear of the die-cut`);
    const pixels = subjectPixels(image);
    assert.ok(pixels.length > 40, style);
    const white = image.data.filter((_, index) => {
      if (index % 4 !== 0) {
        return false;
      }
      return (
        image.data[index] === 255 &&
        image.data[index + 1] === 255 &&
        image.data[index + 2] === 255 &&
        image.data[index + 3] === 255
      );
    }).length;
    assert.ok(white > 30, `${style} has a white border`);
    const red = pixels.filter(([r, g, b]) => r > g + 18 && r > b + 18);
    assert.ok(red.length > pixels.length * 0.25, `${style} keeps the apple red`);
  }
});

test("cartoon posterizes and draws ink, watercolor stays a saturated wash", () => {
  const source = redSubject();
  const cartoon = renderStickerPreview(source.data, source.width, source.height, "cartoon");
  const watercolor = renderStickerPreview(source.data, source.width, source.height, "watercolor");
  const cartoonPixels = subjectPixels(cartoon);
  const washPixels = subjectPixels(watercolor);
  const redLevels = new Set(cartoonPixels.filter(([r, g]) => r > 80 && g < 90).map(([r]) => r));
  assert.ok(redLevels.size > 0 && redLevels.size <= 8);
  const ink = cartoonPixels.filter(([r, g, b]) => r < 45 && g < 45 && b < 45).length;
  assert.ok(ink > 20);
  assert.ok(meanSaturation(washPixels) > 0.28);
  const reds = washPixels.map(([r]) => r);
  const mean = reds.reduce((sum, value) => sum + value, 0) / reds.length;
  const variance = reds.reduce((sum, value) => sum + (value - mean) ** 2, 0) / reds.length;
  assert.ok(Math.sqrt(variance) > 6, "watercolor grain and pigment are visible");
  assert.ok(washPixels.filter(([r]) => r > 210 && r < 235).length < washPixels.length * 0.5);
});

test("outline is bold contour line art with a red fill, not a photo", () => {
  const source = redSubject();
  const image = renderStickerPreview(source.data, source.width, source.height, "outline");
  const pixels = subjectPixels(image);
  const ink = pixels.filter(([r, g, b]) => r < 40 && g < 40 && b < 40).length;
  const tint = pixels.filter(([r, g, b]) => r > 150 && r > g + 12 && r > b + 12);
  assert.ok(ink > pixels.length * 0.08);
  assert.ok(tint.length > pixels.length * 0.2);
});

test("a full-frame photo becomes a rounded sticker instead of an empty cut-out", () => {
  const width = 48;
  const height = 48;
  const data = fill(width, height, () => [190, 40, 36]);
  const image = renderStickerPreview(data, width, height, "cartoon");
  assert.equal(at(image, 0, 0)[3], 0);
  const center = at(image, Math.floor(image.width / 2), Math.floor(image.height / 2));
  assert.ok(center[0] > center[1] + 20);
  assert.equal(center[3], 255);
});

test("the same photo and look render the same pixels", () => {
  const source = redSubject();
  const first = renderStickerPreview(source.data, source.width, source.height, "outline");
  const second = renderStickerPreview(source.data, source.width, source.height, "outline");
  assert.equal(first.width, second.width);
  assert.deepEqual(first.data, second.data);
});

test("preview code does not call the model, and the maker shows the honest label", () => {
  const core = readFileSync(new URL("../lib/style-preview.ts", import.meta.url), "utf8");
  const client = readFileSync(new URL("../lib/style-preview-client.ts", import.meta.url), "utf8");
  const worker = readFileSync(new URL("../lib/style-preview.worker.ts", import.meta.url), "utf8");
  const creator = readFileSync(new URL("../components/StickerCreator.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(`${core}\n${client}\n${worker}`, /fetch\(\s*["'`]\/api\/generate|fal\.subscribe\(/);
  assert.match(creator, /Quick preview, your download is freshly drawn\./);
  assert.match(creator, /renderStylePreview/);
  assert.match(creator, /artworks=\{photos\.map\(browseUrl\)\}/);
  assert.match(creator, /displayUrl: savedDisplayUrl\(photo\)/);
  assert.match(creator, /requestStyledImage/);
  assert.doesNotMatch(creator, /Your photo stays as-is here/);
  assert.doesNotMatch(creator, /className="thumb-sample"/);
});
