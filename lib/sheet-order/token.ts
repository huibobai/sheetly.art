import { createHmac, timingSafeEqual } from "node:crypto";
import type { Env } from "@/lib/download-secret";

/** Domain separator so this mac cannot be reused as a download token. */
export const SHEET_ORDER_PURPOSE = "sheet-order-v1";

/** Buyer links stay valid for 90 days. */
export const SHEET_ORDER_TTL_SECONDS = 90 * 24 * 60 * 60;

export type SheetToken = {
  orderId: string;
  exp: number;
  generation: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sheetSecret(env: Env): string | null {
  const secret = env.DOWNLOAD_SIGNING_SECRET?.trim() ?? "";
  return secret || null;
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(`${SHEET_ORDER_PURPOSE}.${payload}`).digest("base64url");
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

export function mintSheetToken(env: Env, orderId: string, generation: number, nowMs = Date.now()): string | null {
  const secret = sheetSecret(env);
  if (!secret || !UUID.test(orderId) || !Number.isInteger(generation) || generation < 1) {
    return null;
  }
  const exp = Math.floor(nowMs / 1000) + SHEET_ORDER_TTL_SECONDS;
  const payload = Buffer.from(
    JSON.stringify({ v: 1, purpose: SHEET_ORDER_PURPOSE, oid: orderId, exp, gen: generation }),
    "utf8",
  ).toString("base64url");
  return `${payload}~${sign(payload, secret)}`;
}

export function readSheetToken(token: string, env: Env, nowMs = Date.now()): SheetToken | null {
  const secret = sheetSecret(env);
  if (!secret || typeof token !== "string" || token.length < 20 || token.length > 2000) {
    return null;
  }
  const split = token.split("~");
  if (split.length !== 2) {
    return null;
  }
  const [payload, mac] = split;
  if (!payload || !mac || !same(sign(payload, secret), mac)) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  const record = parsed as { v?: unknown; purpose?: unknown; oid?: unknown; exp?: unknown; gen?: unknown };
  if (record.v !== 1 || record.purpose !== SHEET_ORDER_PURPOSE || typeof record.oid !== "string" || !UUID.test(record.oid)) {
    return null;
  }
  if (typeof record.exp !== "number" || !Number.isFinite(record.exp) || typeof record.gen !== "number" || !Number.isInteger(record.gen)) {
    return null;
  }
  if (nowMs >= record.exp * 1000) {
    return null;
  }
  return { orderId: record.oid, exp: record.exp, generation: record.gen };
}
