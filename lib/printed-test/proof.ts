import { readFileSync, writeFileSync } from "node:fs";
import type { Env } from "@/lib/download-secret";
import { isFalMediaHost } from "@/lib/image-source";
import { printedLaunchEnabled } from "@/lib/printed-test/gate";
import { PROOF_CALL_CAP, PROOF_MODEL, PROOF_SPEND_CAP, PROOF_USD } from "@/lib/printed-test/spec";
import { STYLE_PROMPTS, isStickerStyle } from "@/lib/sticker-styles";

const LEDGER = "/tmp/sheetly-printed-ai.json";

function ledgerFile(): string {
  const custom = process.env.SHEETLY_PROOF_LEDGER?.trim() ?? "";
  return custom || LEDGER;
}

export function proofSpend(calls: number): number {
  return Number((calls * PROOF_USD).toFixed(2));
}

/** The next Kontext image is allowed only while both caps still have room. */
export function reserveProofCall(usedCalls: number): { ok: true; calls: number; spendUsd: number } | { ok: false } {
  if (!Number.isInteger(usedCalls) || usedCalls < 0) {
    return { ok: false };
  }
  const calls = usedCalls + 1;
  const spendUsd = proofSpend(calls);
  if (calls > PROOF_CALL_CAP || spendUsd > PROOF_SPEND_CAP) {
    return { ok: false };
  }
  return { ok: true, calls, spendUsd };
}

export function readAiCalls(): number {
  try {
    const parsed = JSON.parse(readFileSync(ledgerFile(), "utf8")) as { calls?: unknown };
    return typeof parsed.calls === "number" && Number.isInteger(parsed.calls) && parsed.calls >= 0 ? parsed.calls : 0;
  } catch {
    return 0;
  }
}

export function writeAiCalls(calls: number) {
  writeFileSync(ledgerFile(), JSON.stringify({ calls }));
}

export type ProofImage = { url: string };

export type ProofRunner = (input: { bytes: Uint8Array; prompt: string; env: Env }) => Promise<ProofImage | null>;

function falUrl(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" && isFalMediaHost(url.hostname) ? value : null;
  } catch {
    return null;
  }
}

/** One Kontext Pro image. Counted only when the model request is actually sent. */
export async function defaultProofRunner(input: { bytes: Uint8Array; prompt: string; env: Env }): Promise<ProofImage | null> {
  const key = input.env.FAL_KEY?.trim() ?? "";
  if (!key) {
    return null;
  }
  const { fal } = await import("@fal-ai/client");
  fal.config({ credentials: key });
  const blob = new Blob([new Uint8Array(input.bytes)], { type: "image/jpeg" });
  const imageUrl = await fal.storage.upload(blob, { lifecycle: { expiresIn: "1d" } });
  const result = await fal.subscribe(PROOF_MODEL, {
    input: {
      prompt: input.prompt,
      image_url: imageUrl,
      num_images: 1,
      output_format: "jpeg",
      enhance_prompt: false,
      guidance_scale: 4,
    },
    headers: { "X-Fal-Store-IO": "0" },
    pollInterval: 200,
  });
  const data: unknown = result.data;
  const generated =
    data && typeof data === "object" && Array.isArray((data as { images?: unknown }).images)
      ? (data as { images: { url?: unknown }[] }).images[0]?.url
      : undefined;
  const url = falUrl(generated);
  return url ? { url } : null;
}

/**
 * Runs only after the route has verified a sandbox capture.
 * A photo look does not use the model. A missing key does not count as a call.
 */
export async function runStyledProof(input: {
  env: Env;
  look: string;
  bytes: Uint8Array;
  usedCalls: number;
  runner?: ProofRunner;
}): Promise<
  | { ok: true; url: string; calls: number; spendUsd: number; counted: boolean }
  | { ok: false; reason: "photo" | "cap" | "unavailable" | "failed"; calls: number; spendUsd: number }
> {
  const calls = input.usedCalls;
  const spendUsd = proofSpend(calls);
  if (input.look === "photo" || !isStickerStyle(input.look)) {
    return { ok: false, reason: "photo", calls, spendUsd };
  }
  const reserved = printedLaunchEnabled(input.env)
    ? { ok: true as const, calls: calls + 1, spendUsd: proofSpend(calls + 1) }
    : reserveProofCall(calls);
  if (!reserved.ok) {
    return { ok: false, reason: "cap", calls, spendUsd };
  }
  const runner = input.runner ?? defaultProofRunner;
  if (!input.runner && !input.env.FAL_KEY?.trim()) {
    return { ok: false, reason: "unavailable", calls, spendUsd };
  }
  try {
    const image = await runner({ bytes: input.bytes, prompt: STYLE_PROMPTS[input.look], env: input.env });
    if (!image) {
      return { ok: false, reason: "failed", calls: reserved.calls, spendUsd: reserved.spendUsd };
    }
    return { ok: true, url: image.url, calls: reserved.calls, spendUsd: reserved.spendUsd, counted: true };
  } catch {
    return { ok: false, reason: "failed", calls: reserved.calls, spendUsd: reserved.spendUsd };
  }
}
