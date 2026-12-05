import { PACK_CURRENCY, PACK_PRICE_USD } from "@/lib/download-policy";
import type { Env } from "@/lib/download-secret";
import { siteOrigin } from "@/lib/launch";

/**
 * PayPal Orders v2, wallet redirect only.
 * No card fields and no client SDK. The buyer approves on PayPal, then this server captures.
 * The live API host is refused unless PAYPAL_ENV=live.
 */

export const PAYPAL_SANDBOX_API = "https://api-m.sandbox.paypal.com";
export const PAYPAL_LIVE_API = "https://api-m.paypal.com";

const SANDBOX_APPROVE_HOSTS = new Set(["www.sandbox.paypal.com", "sandbox.paypal.com"]);
const LIVE_APPROVE_HOSTS = new Set(["www.paypal.com", "paypal.com"]);

export type PayPalCredentials = {
  clientId: string;
  secret: string;
  base: string;
};

export function paypalApiBase(env: Env): string | null {
  const raw = (env.PAYPAL_API_BASE?.trim() || PAYPAL_SANDBOX_API).replace(/\/+$/, "");
  if (raw === PAYPAL_SANDBOX_API) {
    return raw;
  }
  if (isLiveApiBase(raw)) {
    return env.PAYPAL_ENV === "live" ? raw : null;
  }
  if (env.NODE_ENV !== "production" && isLoopbackBase(raw)) {
    return raw;
  }
  return null;
}

export function requestOrigin(request: Request, env: Env): string {
  const url = new URL(request.url);
  const host = url.hostname.toLowerCase();
  if (url.protocol === "https:") {
    return url.origin;
  }
  if (url.protocol === "http:" && (host === "localhost" || host === "127.0.0.1")) {
    return url.origin;
  }
  return siteOrigin(env);
}

export function paypalCredentials(env: Env): PayPalCredentials | null {
  const base = paypalApiBase(env);
  const clientId = env.PAYPAL_CLIENT_ID?.trim() ?? "";
  const secret = env.PAYPAL_CLIENT_SECRET?.trim() ?? "";
  if (!base || !clientId || !secret) {
    return null;
  }
  return { clientId, secret, base };
}

export function webhookConfigured(env: Env): boolean {
  return Boolean(env.PAYPAL_WEBHOOK_ID?.trim());
}

export function isPayPalOrderId(value: string | undefined | null): value is string {
  return typeof value === "string" && /^[0-9A-Za-z]{10,36}$/.test(value);
}

export function approveUrlAllowed(href: string, env: Env): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (url.username || url.password) {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol === "https:" && SANDBOX_APPROVE_HOSTS.has(host)) {
    return true;
  }
  if (url.protocol === "https:" && LIVE_APPROVE_HOSTS.has(host)) {
    return env.PAYPAL_ENV === "live";
  }
  const base = paypalApiBase(env);
  if (base && isLoopbackBase(base) && url.protocol === "http:" && (host === "127.0.0.1" || host === "localhost")) {
    return true;
  }
  return false;
}

export function approveUrlFromOrder(order: unknown, env: Env): string | null {
  if (!order || typeof order !== "object") {
    return null;
  }
  const links = (order as { links?: unknown }).links;
  if (!Array.isArray(links)) {
    return null;
  }
  for (const rel of ["payer-action", "approve"]) {
    for (const link of links) {
      if (!link || typeof link !== "object") {
        continue;
      }
      const record = link as { rel?: unknown; href?: unknown };
      if (record.rel !== rel || typeof record.href !== "string") {
        continue;
      }
      if (approveUrlAllowed(record.href, env)) {
        return record.href;
      }
    }
  }
  return null;
}

export type CaptureAssessment =
  | { ok: true; captureId: string; orderId: string }
  | { ok: false; reason: "status" | "amount" | "currency" | "custom_id" | "order" | "missing" };

/**
 * Server-side check of a PayPal order. The client is not consulted.
 * Requires COMPLETED, 3.99 USD, and our purchase id in custom_id.
 */
export function assessPayPalOrder(
  order: unknown,
  expected: { orderId: string; customId: string },
): CaptureAssessment {
  if (!order || typeof order !== "object") {
    return { ok: false, reason: "missing" };
  }
  const record = order as {
    id?: unknown;
    status?: unknown;
    purchase_units?: unknown;
  };
  if (typeof record.id !== "string" || !record.id) {
    return { ok: false, reason: "missing" };
  }
  if (record.id !== expected.orderId) {
    return { ok: false, reason: "order" };
  }
  if (record.status !== "COMPLETED") {
    return { ok: false, reason: "status" };
  }
  if (!Array.isArray(record.purchase_units) || record.purchase_units.length !== 1) {
    return { ok: false, reason: "missing" };
  }
  const unit = record.purchase_units[0];
  if (!unit || typeof unit !== "object") {
    return { ok: false, reason: "missing" };
  }
  const purchase = unit as {
    custom_id?: unknown;
    amount?: unknown;
    payments?: { captures?: unknown };
  };
  if (purchase.custom_id !== expected.customId) {
    return { ok: false, reason: "custom_id" };
  }
  const unitMoney = readMoney(purchase.amount);
  if (!unitMoney) {
    return { ok: false, reason: "missing" };
  }
  if (unitMoney.currency !== PACK_CURRENCY) {
    return { ok: false, reason: "currency" };
  }
  if (unitMoney.value !== PACK_PRICE_USD) {
    return { ok: false, reason: "amount" };
  }
  const captures = purchase.payments?.captures;
  if (!Array.isArray(captures) || captures.length === 0) {
    return { ok: false, reason: "missing" };
  }
  const matched: string[] = [];
  let sawPending = false;
  for (const capture of captures) {
    if (!capture || typeof capture !== "object") {
      continue;
    }
    const row = capture as { id?: unknown; status?: unknown; custom_id?: unknown; amount?: unknown };
    if (row.status === "PENDING" || row.status === "PENDING_REVIEW") {
      sawPending = true;
    }
    if (row.status !== "COMPLETED" || typeof row.id !== "string" || !row.id) {
      continue;
    }
    if (row.custom_id !== undefined && row.custom_id !== expected.customId) {
      return { ok: false, reason: "custom_id" };
    }
    const money = readMoney(row.amount);
    if (!money) {
      return { ok: false, reason: "missing" };
    }
    if (money.currency !== PACK_CURRENCY) {
      return { ok: false, reason: "currency" };
    }
    if (money.value !== PACK_PRICE_USD) {
      return { ok: false, reason: "amount" };
    }
    matched.push(row.id);
  }
  if (matched.length !== 1) {
    return { ok: false, reason: sawPending ? "status" : "missing" };
  }
  return { ok: true, captureId: matched[0], orderId: record.id };
}

export function capturesAgree(left: CaptureAssessment, right: CaptureAssessment): boolean {
  return left.ok && right.ok && left.captureId === right.captureId && left.orderId === right.orderId;
}

export type CaptureGrantPlan =
  | { action: "grant" }
  | { action: "replay" }
  | { action: "reject"; reason: "replay" | "cancelled" | "order" | "status" };

/** A second return with the same capture does not grant again. */
export function planCaptureGrant(input: {
  status: "pending" | "completed" | "cancelled";
  storedCaptureId: string | null;
  storedOrderId: string | null;
  verifiedCaptureId: string;
  verifiedOrderId: string;
}): CaptureGrantPlan {
  if (input.storedOrderId && input.storedOrderId !== input.verifiedOrderId) {
    return { action: "reject", reason: "order" };
  }
  if (input.status === "cancelled") {
    return { action: "reject", reason: "cancelled" };
  }
  if (input.status === "completed") {
    if (input.storedCaptureId === input.verifiedCaptureId) {
      return { action: "replay" };
    }
    return { action: "reject", reason: "replay" };
  }
  if (input.status === "pending") {
    return { action: "grant" };
  }
  return { action: "reject", reason: "status" };
}

export type CaptureNotice =
  | { relevant: false }
  | { relevant: true; incomplete: true }
  | {
      relevant: true;
      incomplete: false;
      orderId: string;
      captureId: string;
      customId: string;
      amount: string;
      currency: string;
      status: string;
    };

/** PAYMENT.CAPTURE.COMPLETED only. Other events, including ORDER.APPROVED, do not grant. */
export function paypalCaptureNotice(event: unknown): CaptureNotice {
  if (!event || typeof event !== "object") {
    return { relevant: false };
  }
  const type = (event as { event_type?: unknown }).event_type;
  if (type !== "PAYMENT.CAPTURE.COMPLETED") {
    return { relevant: false };
  }
  const resource = (event as { resource?: unknown }).resource;
  if (!resource || typeof resource !== "object") {
    return { relevant: true, incomplete: true };
  }
  const row = resource as {
    id?: unknown;
    status?: unknown;
    custom_id?: unknown;
    amount?: unknown;
    supplementary_data?: { related_ids?: { order_id?: unknown } };
  };
  const orderId = row.supplementary_data?.related_ids?.order_id;
  const money = readMoney(row.amount);
  if (typeof row.id !== "string" || typeof row.status !== "string" || typeof row.custom_id !== "string" || typeof orderId !== "string" || !money) {
    return { relevant: true, incomplete: true };
  }
  return {
    relevant: true,
    incomplete: false,
    orderId,
    captureId: row.id,
    customId: row.custom_id,
    amount: money.value,
    currency: money.currency,
    status: row.status,
  };
}

/**
 * The webhook body is not enough. The PayPal GET of the order has to agree,
 * and the notice itself has to be a completed 3.99 USD capture for our id.
 */
export function grantFromVerifiedCapture(input: {
  notice: CaptureNotice;
  order: unknown;
  expectedCustomId: string;
}): { ok: true; orderId: string; captureId: string } | { ok: false; reason: string } {
  if (!input.notice.relevant || input.notice.incomplete) {
    return { ok: false, reason: input.notice.relevant ? "incomplete" : "ignored" };
  }
  if (input.notice.customId !== input.expectedCustomId) {
    return { ok: false, reason: "custom_id" };
  }
  if (input.notice.status !== "COMPLETED") {
    return { ok: false, reason: "status" };
  }
  if (input.notice.currency !== PACK_CURRENCY) {
    return { ok: false, reason: "currency" };
  }
  if (input.notice.amount !== PACK_PRICE_USD) {
    return { ok: false, reason: "amount" };
  }
  const assessed = assessPayPalOrder(input.order, {
    orderId: input.notice.orderId,
    customId: input.expectedCustomId,
  });
  if (!assessed.ok) {
    return assessed;
  }
  if (assessed.captureId !== input.notice.captureId) {
    return { ok: false, reason: "replay" };
  }
  return { ok: true, orderId: assessed.orderId, captureId: assessed.captureId };
}

export type WebhookHeaders = {
  authAlgo: string;
  certUrl: string;
  transmissionId: string;
  transmissionSig: string;
  transmissionTime: string;
};

export function readWebhookHeaders(headers: Headers): WebhookHeaders | null {
  const authAlgo = headers.get("paypal-auth-algo")?.trim() ?? "";
  const certUrl = headers.get("paypal-cert-url")?.trim() ?? "";
  const transmissionId = headers.get("paypal-transmission-id")?.trim() ?? "";
  const transmissionSig = headers.get("paypal-transmission-sig")?.trim() ?? "";
  const transmissionTime = headers.get("paypal-transmission-time")?.trim() ?? "";
  if (!authAlgo || !certUrl || !transmissionId || !transmissionSig || !transmissionTime) {
    return null;
  }
  return { authAlgo, certUrl, transmissionId, transmissionSig, transmissionTime };
}

/** PayPal fetches this URL. Only their hosts are forwarded to the verify API. */
export function paypalCertUrlAllowed(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return host === "paypal.com" || host.endsWith(".paypal.com");
}

export type WebhookCheck = { ok: true } | { ok: false; reason: "inactive" | "headers" | "cert" | "verify" | "http" };

export async function verifyWebhookSignature(input: {
  webhookId: string | undefined;
  apiBase: string;
  accessToken: string;
  headers: Headers;
  event: unknown;
  fetchImpl?: typeof fetch;
}): Promise<WebhookCheck> {
  const webhookId = input.webhookId?.trim() ?? "";
  if (!webhookId) {
    return { ok: false, reason: "inactive" };
  }
  const transmitted = readWebhookHeaders(input.headers);
  if (!transmitted) {
    return { ok: false, reason: "headers" };
  }
  if (!paypalCertUrlAllowed(transmitted.certUrl)) {
    return { ok: false, reason: "cert" };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${input.apiBase}/v1/notifications/verify-webhook-signature`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        auth_algo: transmitted.authAlgo,
        cert_url: transmitted.certUrl,
        transmission_id: transmitted.transmissionId,
        transmission_sig: transmitted.transmissionSig,
        transmission_time: transmitted.transmissionTime,
        webhook_id: webhookId,
        webhook_event: input.event,
      }),
      cache: "no-store",
    });
  } catch {
    return { ok: false, reason: "http" };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, reason: "http" };
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, reason: "verify" };
  }
  const status = payload && typeof payload === "object" ? (payload as { verification_status?: unknown }).verification_status : null;
  return status === "SUCCESS" ? { ok: true } : { ok: false, reason: "verify" };
}

function readMoney(value: unknown): { currency: string; value: string } | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as { currency_code?: unknown; value?: unknown };
  if (typeof row.currency_code !== "string" || typeof row.value !== "string") {
    return null;
  }
  return { currency: row.currency_code, value: row.value };
}

function isLiveApiBase(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") {
    return false;
  }
  const host = url.hostname.toLowerCase();
  if (host.includes("sandbox")) {
    return false;
  }
  return host === "api-m.paypal.com" || host === "api.paypal.com" || host.endsWith(".paypal.com");
}

function isLoopbackBase(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  return url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost");
}
