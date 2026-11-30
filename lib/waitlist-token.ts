import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizeWaitlistEmail } from "./waitlist";

export const WAITLIST_PROOF_ACTIONS = [
  "state",
  "confirm",
  "unsub",
  "reopen",
  "due",
  "mark",
  "confirm_send",
  "confirm_release",
] as const;
export type WaitlistProofAction = (typeof WAITLIST_PROOF_ACTIONS)[number];

/**
 * Lowercase hex HMAC-SHA256.
 * Key is the secret's UTF-8 bytes. Message is `db|<action>|<subject>` after
 * trim and lower, matching:
 * encode(extensions.hmac('db|' || action || '|' || subject, secret, 'sha256'), 'hex')
 * Subject is the email, a step (`1` or `2` for due), or `<step>|<email>` for mark.
 */
export function waitlistDbProof(action: WaitlistProofAction, subject: string, secret: string): string {
  const normalized = subject.trim().toLowerCase();
  return createHmac("sha256", Buffer.from(secret, "utf8"))
    .update(Buffer.from(`db|${action}|${normalized}`, "utf8"))
    .digest("hex");
}

export const CONFIRM_TTL_SECONDS = 7 * 24 * 60 * 60;

export function clockMs(): number {
  return Date.now();
}

function hmac(payload: string, secret: string): string {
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

/** `exp.signature`, where the signature covers `email|confirm|exp`. Exp is unix seconds. */
export function signConfirmToken(
  email: string,
  secret: string,
  nowMs: number,
  ttlSeconds = CONFIRM_TTL_SECONDS,
): string {
  const exp = Math.floor(nowMs / 1000) + ttlSeconds;
  return `${exp}.${hmac(`${email}|confirm|${exp}`, secret)}`;
}

export function verifyConfirmToken(email: string, token: string, secret: string, nowMs: number): boolean {
  const normalized = normalizeWaitlistEmail(email) ?? "";
  const dot = token.indexOf(".");
  const expRaw = dot > 0 && token.indexOf(".", dot + 1) === -1 ? token.slice(0, dot) : "";
  const signature = dot > 0 && token.indexOf(".", dot + 1) === -1 ? token.slice(dot + 1) : token;
  const exp = /^\d+$/.test(expRaw) ? Number(expRaw) : 0;
  const expected = hmac(`${normalized}|confirm|${exp}`, secret || " ");
  const matches = safeEqual(signature, expected);
  if (!normalized || !secret || !matches || !/^\d+$/.test(expRaw)) {
    return false;
  }
  return nowMs <= exp * 1000;
}

export function signUnsubToken(email: string, secret: string): string {
  return hmac(`${email}|unsub`, secret);
}

export function verifyUnsubToken(email: string, token: string, secret: string): boolean {
  const normalized = normalizeWaitlistEmail(email) ?? "";
  const expected = hmac(`${normalized}|unsub`, secret || " ");
  const matches = safeEqual(token, expected);
  return Boolean(normalized && secret && matches);
}

export function confirmPath(email: string, secret: string, nowMs: number): string {
  const token = signConfirmToken(email, secret, nowMs);
  return `/waitlist/confirm?e=${encodeURIComponent(email)}&t=${encodeURIComponent(token)}`;
}

export function unsubscribePath(email: string, secret: string): string {
  const token = signUnsubToken(email, secret);
  return `/unsubscribe?e=${encodeURIComponent(email)}&t=${encodeURIComponent(token)}`;
}

export function oneClickUnsubscribePath(email: string, secret: string): string {
  const token = signUnsubToken(email, secret);
  return `/api/waitlist/unsubscribe?e=${encodeURIComponent(email)}&t=${encodeURIComponent(token)}`;
}

export function absoluteUrl(origin: string, path: string): string {
  return `${origin.replace(/\/$/, "")}${path}`;
}
