import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const creator = readFileSync(new URL("../components/StickerCreator.tsx", import.meta.url), "utf8");
const cache = readFileSync(new URL("../lib/style-cache.ts", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
const generate = readFileSync(new URL("../app/api/generate/route.ts", import.meta.url), "utf8");

test("style chips use the fixed samples and the photo is not filter-styled", () => {
  assert.match(creator, /image: `\/styles\/\$\{id\}\.webp`/);
  assert.doesNotMatch(creator, /style-preview|buildStylePreviews|renderSheetStylePreview/);
  assert.match(creator, /displaySrc\(styledUrl \?\? photo\.previewUrl\)/);
  assert.match(creator, /className="thumb-sample"/);
  assert.match(creator, /makingLookCopy/);
  assert.match(cache, /Your photo stays as-is here/);
  assert.match(cache, /Making your \$\{label\} look/);
  assert.doesNotMatch(page, /Dashed lines show the scissors|cut-map|SHEET_CUT_LINE/);
});

test("download still asks the same image route for a png", () => {
  assert.match(generate, /fal\.subscribe\("fal-ai\/flux-pro\/kontext"/);
  assert.match(generate, /output_format: "png"/);
  assert.match(generate, /guidance_scale: 4/);
  assert.match(generate, /enhance_prompt: false/);
  assert.match(generate, /num_images: 1/);
  assert.doesNotMatch(generate, /image_size|upscale/);
});
