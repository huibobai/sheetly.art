import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const creator = readFileSync(new URL("../components/StickerCreator.tsx", import.meta.url), "utf8");
const lookChoices = readFileSync(new URL("../lib/look-choices.ts", import.meta.url), "utf8");
const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
const generate = readFileSync(new URL("../app/api/generate/route.ts", import.meta.url), "utf8");

test("style chips stay the fixed samples, and a picked look does not filter the photo", () => {
  assert.match(lookChoices, /\/styles\/\$\{id\}\.webp/);
  assert.match(lookChoices, /name: "Original"/);
  assert.match(creator, /src=\{displaySrc\(browseUrl\(photo\)\)\}/);
  assert.match(creator, /photo\.error && !styling && !photo\.style/);
  assert.doesNotMatch(creator, /renderStylePreview|style-preview-client|Quick preview, your download is freshly drawn/);
  assert.doesNotMatch(creator, /className="thumb-sample"/);
  assert.doesNotMatch(creator, /Your photo stays as-is here/);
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
