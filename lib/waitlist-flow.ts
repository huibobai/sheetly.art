import { resolveGuestIp } from "./client-ip";
import { isPrelaunch, siteOrigin, type Env } from "./launch";
import {
  WAITLIST_BAD_REQUEST,
  WAITLIST_CHECK_INBOX,
  WAITLIST_CLOSED,
  WAITLIST_INVALID_EMAIL,
  WAITLIST_MISSING,
  WAITLIST_NEED_CONSENT,
  WAITLIST_RATE_LIMIT,
  WAITLIST_UNAVAILABLE,
  createWaitlistLimiter,
  honeypotTripped,
  normalizeWaitlistEmail,
  parseWaitlistSource,
  waitlistLimitsFromEnv,
  type WaitlistDecision,
  type WaitlistLimits,
  type WaitlistSource,
} from "./waitlist";
import { confirmMessage, welcomeMessage, type WaitlistOutbound } from "./waitlist-email";
import {
  absoluteUrl,
  confirmPath,
  oneClickUnsubscribePath,
  unsubscribePath,
  verifyConfirmToken,
  verifyUnsubToken,
} from "./waitlist-token";

const MAX_BODY_CHARS = 4_000;

export type WaitlistMembership = "missing" | "unconfirmed" | "confirmed" | "unsubscribed";

export type WaitlistStore = {
  consumeQuota(ip: string, limits: WaitlistLimits): Promise<WaitlistDecision | "missing-function">;
  insert(email: string, source: WaitlistSource): Promise<"inserted" | "duplicate" | "missing-table" | "unavailable">;
  state(email: string): Promise<WaitlistMembership | "missing-function" | "unavailable">;
  reopen(email: string, source: WaitlistSource): Promise<"ok" | "missing-function" | "unavailable">;
  confirm(
    email: string,
  ): Promise<"newly" | "already" | "missing" | "unsubscribed" | "missing-function" | "unavailable">;
  unsubscribe(email: string): Promise<"ok" | "missing" | "missing-function" | "unavailable">;
  /** Stamp confirm_sent_at when an unconfirmed address may be mailed again. Database clock wins in production. */
  claimConfirmSend(
    email: string,
    nowMs: number,
  ): Promise<"send" | "wait" | "missing" | "missing-function" | "unavailable">;
  releaseConfirmSend(email: string): Promise<"ok" | "missing-function" | "unavailable">;
  dueWelcome(
    step: 1 | 2,
    limit: number,
  ): Promise<{ ok: true; emails: string[] } | { ok: false; reason: "missing-function" | "unavailable" }>;
  markWelcomeSent(
    email: string,
    step: 1 | 2,
  ): Promise<"marked" | "already" | "skipped" | "missing-function" | "unavailable">;
};

export type WaitlistDeps = {
  env: Env;
  nowMs: number;
  limiter: ReturnType<typeof createWaitlistLimiter>;
  store: WaitlistStore;
  send: (message: WaitlistOutbound) => Promise<boolean>;
  origin?: string;
};

export type ConfirmResult = "confirmed" | "invalid" | "unavailable";
export type UnsubscribeResult = "done" | "invalid" | "unavailable";

function json(body: Record<string, unknown>, status: number, headers?: Record<string, string>) {
  return Response.json(body, { status, headers });
}

function rateLimited(retryAfterSeconds: number) {
  return json({ ok: false, message: WAITLIST_RATE_LIMIT }, 429, {
    "Retry-After": String(retryAfterSeconds),
  });
}

function checkInbox() {
  return json({ ok: true, message: WAITLIST_CHECK_INBOX }, 200);
}

function mailReady(env: Env): boolean {
  return Boolean(env.RESEND_API_KEY?.trim() && env.WAITLIST_SIGNING_SECRET?.trim());
}

function signingSecret(env: Env): string {
  return env.WAITLIST_SIGNING_SECRET?.trim() ?? "";
}

async function readRecord(request: Request): Promise<Record<string, unknown> | "too-large" | "bad"> {
  const declared = request.headers.get("content-length");
  if (declared && Number(declared) > MAX_BODY_CHARS) {
    return "too-large";
  }
  let text: string;
  try {
    text = await request.text();
  } catch {
    return "bad";
  }
  if (text.length > MAX_BODY_CHARS) {
    return "too-large";
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return "bad";
    }
    return parsed as Record<string, unknown>;
  } catch {
    return "bad";
  }
}

async function finishConfirm(email: string, deps: WaitlistDeps): Promise<Response> {
  const claim = await deps.store.claimConfirmSend(email, deps.nowMs);
  if (claim === "wait") {
    return checkInbox();
  }
  if (claim === "unavailable" || claim === "missing") {
    return json({ ok: false, message: WAITLIST_UNAVAILABLE }, 503);
  }
  const sent = await sendConfirm(email, deps);
  if (sent) {
    return checkInbox();
  }
  if (claim === "send") {
    const released = await deps.store.releaseConfirmSend(email);
    if (released !== "ok") {
      console.error("waitlist: confirm stamp release failed");
    }
  }
  return json({ ok: false, message: WAITLIST_UNAVAILABLE }, 503);
}

async function sendConfirm(email: string, deps: WaitlistDeps): Promise<boolean> {
  const secret = signingSecret(deps.env);
  const origin = deps.origin ?? siteOrigin(deps.env);
  const message = confirmMessage({
    to: email,
    confirmUrl: absoluteUrl(origin, confirmPath(email, secret, deps.nowMs)),
    unsubscribeUrl: absoluteUrl(origin, unsubscribePath(email, secret)),
    oneClickUrl: absoluteUrl(origin, oneClickUnsubscribePath(email, secret)),
    nowMs: deps.nowMs,
  });
  return deps.send(message);
}

export async function handleWaitlistPost(request: Request, deps: WaitlistDeps): Promise<Response> {
  if (!isPrelaunch(deps.env)) {
    return json({ ok: false, message: WAITLIST_CLOSED }, 404);
  }

  const record = await readRecord(request);
  if (record === "too-large") {
    return json({ ok: false, message: WAITLIST_BAD_REQUEST }, 413);
  }
  if (record === "bad") {
    return json({ ok: false, message: WAITLIST_INVALID_EMAIL }, 400);
  }

  const trapped = honeypotTripped(record.fax_number);
  let email = "";
  let source: WaitlistSource = "homepage";
  if (!trapped) {
    const normalized = normalizeWaitlistEmail(record.email);
    if (!normalized) {
      return json({ ok: false, message: WAITLIST_INVALID_EMAIL }, 400);
    }
    if (record.consent !== true) {
      return json({ ok: false, message: WAITLIST_NEED_CONSENT }, 400);
    }
    const parsedSource = parseWaitlistSource(record.source);
    if (!parsedSource) {
      return json({ ok: false, message: WAITLIST_BAD_REQUEST }, 400);
    }
    email = normalized;
    source = parsedSource;
  }

  const ip = resolveGuestIp(request.headers, deps.env.NODE_ENV);
  if (!ip) {
    return trapped ? checkInbox() : json({ ok: false, message: WAITLIST_UNAVAILABLE }, 503);
  }

  if (!trapped && !mailReady(deps.env)) {
    return json({ ok: false, message: WAITLIST_UNAVAILABLE }, 503);
  }

  const limits = waitlistLimitsFromEnv(deps.env);
  const local = deps.limiter.consume(ip, deps.nowMs, limits);
  if (!local.allowed) {
    return trapped ? checkInbox() : rateLimited(local.retryAfterSeconds);
  }

  let quota: WaitlistDecision | "missing-function";
  try {
    quota = await deps.store.consumeQuota(ip, limits);
  } catch (error) {
    console.error("waitlist: quota check failed", error instanceof Error ? error.message : "error");
    return trapped ? checkInbox() : json({ ok: false, message: WAITLIST_UNAVAILABLE }, 503);
  }
  if (quota !== "missing-function") {
    if (!quota.allowed) {
      if (quota.reason === "unavailable") {
        return trapped ? checkInbox() : json({ ok: false, message: WAITLIST_UNAVAILABLE }, 503);
      }
      return trapped ? checkInbox() : rateLimited(quota.retryAfterSeconds);
    }
  }

  if (trapped) {
    return checkInbox();
  }

  const inserted = await deps.store.insert(email, source);
  if (inserted === "missing-table") {
    return json({ ok: false, message: WAITLIST_MISSING }, 503);
  }
  if (inserted === "unavailable") {
    return json({ ok: false, message: WAITLIST_UNAVAILABLE }, 503);
  }

  if (inserted === "inserted") {
    return finishConfirm(email, deps);
  }

  const state = await deps.store.state(email);
  if (state === "confirmed") {
    return checkInbox();
  }
  if (state === "missing-function") {
    return json({ ok: false, message: WAITLIST_MISSING }, 503);
  }
  if (state === "unavailable" || state === "missing") {
    return json({ ok: false, message: WAITLIST_UNAVAILABLE }, 503);
  }

  if (state === "unsubscribed") {
    const reopened = await deps.store.reopen(email, source);
    if (reopened !== "ok") {
      return json(
        { ok: false, message: reopened === "missing-function" ? WAITLIST_MISSING : WAITLIST_UNAVAILABLE },
        503,
      );
    }
  }

  return finishConfirm(email, deps);
}

export async function confirmWaitlistAddress(input: {
  email: string;
  token: string;
  store: WaitlistStore;
  send: (message: WaitlistOutbound) => Promise<boolean>;
  env: Env;
  origin?: string;
  nowMs: number;
}): Promise<ConfirmResult> {
  const secret = signingSecret(input.env);
  const email = normalizeWaitlistEmail(input.email);
  if (!email || !verifyConfirmToken(email, input.token, secret, input.nowMs)) {
    return "invalid";
  }
  const result = await input.store.confirm(email);
  if (result === "missing-function" || result === "unavailable") {
    return "unavailable";
  }
  if (result === "missing" || result === "unsubscribed") {
    return "invalid";
  }
  if (result === "newly") {
    const origin = input.origin ?? siteOrigin(input.env);
    const message = welcomeMessage({
      to: email,
      unsubscribeUrl: absoluteUrl(origin, unsubscribePath(email, secret)),
      oneClickUrl: absoluteUrl(origin, oneClickUnsubscribePath(email, secret)),
    });
    const sent = await input.send(message);
    if (!sent) {
      console.error("waitlist: welcome email failed");
    }
  }
  return "confirmed";
}

export async function unsubscribeWaitlistAddress(input: {
  email: string;
  token: string;
  store: WaitlistStore;
  env: Env;
}): Promise<UnsubscribeResult> {
  const email = normalizeWaitlistEmail(input.email);
  if (!email || !verifyUnsubToken(email, input.token, signingSecret(input.env))) {
    return "invalid";
  }
  const result = await input.store.unsubscribe(email);
  if (result === "missing-function" || result === "unavailable") {
    return "unavailable";
  }
  return "done";
}
