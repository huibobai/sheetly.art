import { createHmac, timingSafeEqual } from "node:crypto";
import type { Env } from "@/lib/download-secret";
import { createUnconfirmedDraft, printfulDraftPayload } from "@/lib/printed-test/printful";
import { nextShipped, type SheetOrder } from "@/lib/sheet-order/record";
import type { OrderStore } from "@/lib/sheet-order/store";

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

/** Draft only. confirm stays false, and this never calls a confirm endpoint. */
export async function reviewDraft(input: {
  order: SheetOrder;
  fileUrl: string;
  token?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; confirm: false }> {
  if (input.order.status !== "in_review" || !input.order.ship) {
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
  const draft = await createUnconfirmedDraft({ token: input.token, payload, fetchImpl: input.fetchImpl });
  if (input.token && !draft.id && draft.httpStatus === 0) {
    return { ok: false, confirm: false };
  }
  return { ok: true, confirm: false };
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
