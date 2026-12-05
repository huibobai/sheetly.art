import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { DEVICE_COOKIE_SECONDS, DOWNLOAD_TOKEN_TTL_SECONDS } from "@/lib/download-policy";

/**
 * Server-only key for download tokens and the IP hash.
 *
 * DOWNLOAD_SIGNING_SECRET is the key when it is set.
 * On a non-production deploy (local, or Vercel Preview where VERCEL_ENV=preview),
 * a missing key falls back to HMAC-SHA256(key = "sheetly-download-v1", message = WAITLIST_SIGNING_SECRET).
 * That derived key is not the waitlist secret itself.
 * A production deploy (VERCEL_ENV=production, or NODE_ENV=production with no Vercel env)
 * fails closed when DOWNLOAD_SIGNING_SECRET is absent. No token is issued.
 */

export type Env = Record<string, string | undefined>;

const DERIVE_LABEL = "sheetly-download-v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isProductionDeploy(env: Env): boolean {
  if (env.VERCEL_ENV === "production") {
    return true;
  }
  if (env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "development") {
    return false;
  }
  return env.NODE_ENV === "production";
}

export function deriveDownloadSecret(waitlistSecret: string): string {
  return createHmac("sha256", DERIVE_LABEL).update(waitlistSecret).digest("hex");
}

export function downloadSigningSecret(env: Env): string | null {
  const dedicated = env.DOWNLOAD_SIGNING_SECRET?.trim() ?? "";
  if (dedicated) {
    return dedicated;
  }
  if (isProductionDeploy(env)) {
    return null;
  }
  const waitlist = env.WAITLIST_SIGNING_SECRET?.trim() ?? "";
  if (!waitlist) {
    return null;
  }
  return deriveDownloadSecret(waitlist);
}

export function hashClientIp(ip: string, secret: string): string {
  return createHmac("sha256", secret).update(`ip|${ip}`).digest("hex");
}

export function mintDeviceId(): string {
  return randomBytes(16).toString("hex");
}

export function isDeviceId(value: string | undefined | null): value is string {
  return typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
}

export function deviceCookieOptions(env: Env) {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: DEVICE_COOKIE_SECONDS,
  };
}

export function isPurchaseId(value: string | undefined | null): value is string {
  return typeof value === "string" && UUID.test(value);
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/** Short-lived proof that this device may fetch print-resolution artwork. Bound to the device id. */
export function signDownloadToken(input: {
  grantId: string;
  deviceId: string;
  secret: string;
  nowMs: number;
  ttlSeconds?: number;
}): string {
  const ttl = input.ttlSeconds ?? DOWNLOAD_TOKEN_TTL_SECONDS;
  const exp = Math.floor(input.nowMs / 1000) + ttl;
  const grantId = input.grantId.toLowerCase();
  const payload = `v1|${exp}|${grantId}|${input.deviceId}`;
  return `v1.${exp}.${grantId}.${sign(payload, input.secret)}`;
}

export function verifyDownloadToken(
  token: string,
  deviceId: string,
  secret: string,
  nowMs: number,
): { grantId: string } | null {
  if (!secret || !isDeviceId(deviceId) || typeof token !== "string") {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") {
    return null;
  }
  const expRaw = parts[1] ?? "";
  const grantId = (parts[2] ?? "").toLowerCase();
  const signature = parts[3] ?? "";
  if (!/^\d+$/.test(expRaw) || !UUID.test(grantId) || !signature) {
    return null;
  }
  const exp = Number(expRaw);
  const payload = `v1|${exp}|${grantId}|${deviceId}`;
  const expected = sign(payload, secret);
  if (!safeEqual(signature, expected)) {
    return null;
  }
  if (nowMs > exp * 1000) {
    return null;
  }
  return { grantId };
}

export type FullResDecision = "full" | "preview" | "denied" | "unavailable";

/** A missing `dl` token is the preview. A bad token is refused. A missing key refuses the print file. */
export function fullResDecision(input: {
  token: string | null;
  deviceId: string | null;
  secret: string | null;
  nowMs: number;
}): FullResDecision {
  if (!input.token) {
    return "preview";
  }
  if (!input.secret) {
    return "unavailable";
  }
  if (!input.deviceId) {
    return "denied";
  }
  return verifyDownloadToken(input.token, input.deviceId, input.secret, input.nowMs) ? "full" : "denied";
}
