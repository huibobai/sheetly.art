import { createHmac, timingSafeEqual } from "node:crypto";
import type { Env } from "@/lib/download-secret";
import { DEFAULT_SITE_ORIGIN } from "@/lib/launch";
import { createUnconfirmedDraft, printfulDraftPayload } from "@/lib/printed-test/printful";
import { nextShipped, type SheetOrder } from "@/lib/sheet-order/record";
import type { OrderStore } from "@/lib/sheet-order/store";
import { mintSheetToken } from "@/lib/sheet-order/token";

export const REVIEW_PURPOSE = "sheet-review-v1";

function reviewSecret(env: Env): string | null {
  const secret = env.DOWNLOAD_SIGNING_SECRET?.trim() ?? "";
  return secret || null;
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`${REVIEW_PURPOSE}.${payload}`).digest("base64url");
}

function same(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

export function mintReviewToken(env: Env, orderId: string, nowMs = Date.now()): string | null {
  const secret = reviewSecret(env);
  if (!secret) {
    return null;
  }
  const exp = Math.floor(nowMs / 1000) + 60 * 60 * 24 * 14;
  const payload = Buffer.from(JSON.stringify({ v: 1, purpose: REVIEW_PURPOSE, oid: orderId, exp }), "utf8").toString("base64url");
  return `${payload}~${sign(payload, secret)}`;
}

export function readReviewToken(token: string, env: Env, nowMs = Date.now()): { orderId: string } | null {
  const secret = reviewSecret(env);
  if (!secret || !token.includes("~")) {
    return null;
  }
  const [payload, mac] = token.split("~");
  if (!payload || !mac || !same(sign(payload, secret), mac)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { purpose?: unknown; oid?: unknown; exp?: unknown };
    if (parsed.purpose !== REVIEW_PURPOSE || typeof parsed.oid !== "string" || typeof parsed.exp !== "number") {
      return null;
    }
    if (nowMs >= parsed.exp * 1000) {
      return null;
    }
    return { orderId: parsed.oid };
  } catch {
    return null;
  }
}

/** A file Printful's servers can GET. Preview hosts sit behind Vercel sign-in, so they are refused. */
export function printfulCanFetchFile(fileUrl: string): boolean {
  let url: URL;
  try {
    url = new URL(fileUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host === "vercel.app" || host.endsWith(".vercel.app")) {
    return false;
  }
  return true;
}

/** Draft only. confirm stays false, and this never calls a confirm endpoint. A missing token does not count as a draft. */
export async function reviewDraft(input: {
  order: SheetOrder;
  fileUrl: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; confirm: false }> {
  const token = input.token?.trim() ?? "";
  if (input.order.status !== "in_review" || !input.order.ship || !token || !printfulCanFetchFile(input.fileUrl)) {
    return { ok: false, confirm: false };
  }
  const payload = printfulDraftPayload({
    orderId: input.order.id.replaceAll("-", "").slice(0, 16),
    address: input.order.ship,
    fileUrl: input.fileUrl,
  });
  if (payload.confirm !== false) {
    return { ok: false, confirm: false };
  }
  const draft = await createUnconfirmedDraft({ token, payload, fetchImpl: input.fetchImpl });
  if (!draft.id || draft.status !== "draft") {
    return { ok: false, confirm: false };
  }
  return { ok: true, confirm: false };
}

/** Records that a person opened a draft. confirm stays false. */
export async function recordReviewDraft(store: OrderStore, orderId: string, nowMs = Date.now()) {
  const nowIso = new Date(nowMs).toISOString();
  const current = await store.get(orderId);
  if (!current || current.order.status !== "in_review") {
    return { ok: false as const, status: 400, changed: false };
  }
  if (current.order.draftOpenedAt) {
    return { ok: true as const, status: 200, changed: false, order: current.order };
  }
  const next: SheetOrder = {
    ...current.order,
    draftOpenedAt: nowIso,
    reviewedAt: nowIso,
    updatedAt: nowIso,
  };
  const saved = await store.put(next, current.etag);
  if (!saved.ok) {
    return { ok: false as const, status: saved.conflict ? 409 : 503, changed: false };
  }
  return { ok: true as const, status: 200, changed: true, order: next };
}

/**
 * Signed proof URL on the public site. The request body is never used.
 * www.sheetly.art does not serve this path until this branch is live, and the preview blob is not on production.
 */
export function draftProofFileUrl(env: Env, order: SheetOrder, nowMs = Date.now()): string | null {
  if (!order.proofPath) {
    return null;
  }
  const sheetToken = mintSheetToken(env, order.id, order.linkGeneration, nowMs);
  if (!sheetToken) {
    return null;
  }
  const url = new URL(`/api/my-sheet/${encodeURIComponent(sheetToken)}/proof`, DEFAULT_SITE_ORIGIN);
  url.search = "";
  url.hash = "";
  if (url.origin !== DEFAULT_SITE_ORIGIN || !printfulCanFetchFile(url.toString())) {
    return null;
  }
  return url.toString();
}

/** Creates the unconfirmed draft, then records the time. Shipped stays closed until that record exists. */
export async function openReviewDraft(input: {
  store: OrderStore;
  orderId: string;
  env: Env;
  token?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}) {
  const nowMs = input.nowMs ?? Date.now();
  const current = await input.store.get(input.orderId);
  if (!current || current.order.status !== "in_review") {
    return { ok: false as const, status: 400, changed: false, confirm: false as const };
  }
  if (current.order.draftOpenedAt) {
    return { ok: true as const, status: 200, changed: false, confirm: false as const, order: current.order };
  }
  const proofPath = current.order.proofPath;
  const proofBytes = proofPath ? await input.store.readBytes(proofPath) : null;
  const fileUrl = proofBytes && proofBytes.length > 0 ? draftProofFileUrl(input.env, current.order, nowMs) : null;
  if (!fileUrl) {
    return { ok: false as const, status: 400, changed: false, confirm: false as const };
  }
  const draft = await reviewDraft({
    order: current.order,
    fileUrl,
    token: input.token,
    fetchImpl: input.fetchImpl,
  });
  if (!draft.ok || draft.confirm !== false) {
    return { ok: false as const, status: 400, changed: false, confirm: false as const };
  }
  const recorded = await recordReviewDraft(input.store, input.orderId, nowMs);
  if (!recorded.ok) {
    return { ok: false as const, status: recorded.status, changed: false, confirm: false as const };
  }
  return { ok: true as const, status: 200, changed: recorded.changed, confirm: false as const, order: recorded.order };
}

export async function reviewShip(store: OrderStore, orderId: string, nowMs = Date.now()) {
  const nowIso = new Date(nowMs).toISOString();
  const current = await store.get(orderId);
  if (!current) {
    return { ok: false as const, status: 404, changed: false };
  }
  const next = nextShipped(current.order, nowIso);
  if (next === "already") {
    return { ok: true as const, status: 200, changed: false, order: current.order };
  }
  if (!next) {
    return { ok: false as const, status: 400, changed: false };
  }
  const saved = await store.put(next, current.etag);
  if (!saved.ok) {
    return { ok: false as const, status: saved.conflict ? 409 : 503, changed: false };
  }
  return { ok: true as const, status: 200, changed: true, order: next };
}
