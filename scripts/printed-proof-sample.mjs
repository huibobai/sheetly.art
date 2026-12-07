/**
 * One-off proof harness. Not the buyer path and not the capture gate.
 * Reads FAL_KEY from the environment, or from a JSON file path in argv, then deletes that file.
 * Prints counts and file sizes only.
 */
import { mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { fal } from "@fal-ai/client";
import { buildPrintPreviewJpeg, buildPrintSheet, buildProofJpeg, readPrintSpec } from "../lib/printed-test/print-file.ts";
import { PROOF_MODEL, PROOF_USD } from "../lib/printed-test/spec.ts";
import { STYLE_PROMPTS } from "../lib/sticker-styles.ts";

const LEDGER = "/tmp/sheetly-printed-ai.json";
const OUT = "/opt/cursor/artifacts";
const PHOTO = "/cursor/stores/bot/sheetly-raw/pet.jpg";

function findKey(node) {
  const found = [];
  function walk(item) {
    if (!item || typeof item !== "object") {
      return;
    }
    if (item.key === "FAL_KEY" && typeof item.value === "string" && item.value.trim()) {
      const target = Array.isArray(item.target) ? item.target : [];
      found.push({ value: item.value.trim(), target });
    }
    const list = Array.isArray(item) ? item : Object.values(item);
    for (const child of list) {
      walk(child);
    }
  }
  walk(node);
  const preview = found.find((item) => item.target.includes("preview") && !item.target.includes("production"));
  return preview ? preview.value : "";
}

function loadKey() {
  const fromEnv = process.env.FAL_KEY?.trim() ?? "";
  if (fromEnv) {
    return fromEnv;
  }
  const file = process.argv[2];
  if (!file) {
    return "";
  }
  const raw = readFileSync(file, "utf8");
  unlinkSync(file);
  return findKey(JSON.parse(raw));
}

function readLedger() {
  try {
    const parsed = JSON.parse(readFileSync(LEDGER, "utf8"));
    const calls = Number(parsed.calls) || 0;
    return { calls, spendUsd: Number(parsed.spendUsd) || calls * PROOF_USD };
  } catch {
    return { calls: 0, spendUsd: 0 };
  }
}

const key = loadKey();
if (!key) {
  console.log(JSON.stringify({ ok: false, reason: "no_key" }));
  process.exit(2);
}

const ledger = readLedger();
const allowRedo = process.env.ALLOW_REDO === "1";
if (ledger.calls >= 1 && !allowRedo) {
  console.log(JSON.stringify({ ok: false, reason: "already_called", ...ledger }));
  process.exit(3);
}
if (ledger.calls >= 2 || ledger.spendUsd + PROOF_USD > 0.4) {
  console.log(JSON.stringify({ ok: false, reason: "cap", ...ledger }));
  process.exit(4);
}

const photo = readFileSync(PHOTO);
fal.config({ credentials: key });
const blob = new Blob([photo], { type: "image/jpeg" });
const imageUrl = await fal.storage.upload(blob, { lifecycle: { expiresIn: "1d" } });
const result = await fal.subscribe(PROOF_MODEL, {
  input: {
    prompt: STYLE_PROMPTS.cartoon,
    image_url: imageUrl,
    num_images: 1,
    output_format: "jpeg",
    enhance_prompt: false,
    guidance_scale: 4,
  },
  headers: { "X-Fal-Store-IO": "0" },
  pollInterval: 200,
});
const remote = result?.data?.images?.[0]?.url;
if (typeof remote !== "string" || !remote.startsWith("https://")) {
  console.log(JSON.stringify({ ok: false, reason: "no_image", calls: ledger.calls }));
  process.exit(5);
}
const response = await fetch(remote);
if (!response.ok) {
  console.log(JSON.stringify({ ok: false, reason: "download", status: response.status }));
  process.exit(6);
}
const original = Buffer.from(await response.arrayBuffer());
const calls = ledger.calls + 1;
const spendUsd = Number((calls * PROOF_USD).toFixed(2));
writeFileSync(LEDGER, JSON.stringify({ calls, spendUsd, model: PROOF_MODEL }));

mkdirSync(OUT, { recursive: true });
const proof = await buildProofJpeg(original);
const sheet = await buildPrintSheet(original);
const preview = await buildPrintPreviewJpeg(sheet);
const spec = await readPrintSpec(sheet);
const proofPath = `${OUT}/printed-test-proof.jpg`;
const printPath = `${OUT}/printed-test-print.png`;
const previewPath = `${OUT}/printed-test-print-preview.jpg`;
writeFileSync(proofPath, proof);
writeFileSync(printPath, sheet);
writeFileSync(previewPath, preview);
mkdirSync("public/samples", { recursive: true });
writeFileSync("public/samples/cartoon-proof.jpg", proof);

console.log(
  JSON.stringify({
    ok: true,
    model: PROOF_MODEL,
    calls,
    usdPerCall: PROOF_USD,
    spendUsd,
    cutoutCalls: 0,
    proofBytes: statSync(proofPath).size,
    printBytes: statSync(printPath).size,
    previewBytes: statSync(previewPath).size,
    spec,
  }),
);
