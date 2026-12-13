import type { UsAddress } from "@/lib/printed-test/address";
import { PRINTED_CURRENCY, PRINTED_PRICE_USD } from "@/lib/printed-test/spec";
import {
  PAYPAL_LIVE_API,
  PAYPAL_SANDBOX_API,
  approveUrlFromOrder,
  capturesAgree,
  paypalApiBase,
  type CaptureAssessment,
  type CaptureNotice,
  type PayPalCredentials,
} from "@/lib/paypal";
import { paypalAccessToken, paypalCaptureOrder, paypalGetOrder } from "@/lib/paypal-api";
import type { Env } from "@/lib/download-secret";
import { printedLaunchEnabled } from "@/lib/printed-test/gate";

/**
 * Same Orders v2 wallet path as the pack, forced onto the sandbox host.
 * Live credentials and the live API are refused. Missing keys are unavailable, not invented.
 */
export function printedPaypalCredentials(env: Env): PayPalCredentials | null {
  const launch = printedLaunchEnabled(env);
  const wantsLive = (env.PAYPAL_ENV ?? "").trim().toLowerCase() === "live";
  if (env.VERCEL_ENV === "production" && !launch) {
    return null;
  }
  if (wantsLive && !launch) {
    return null;
  }
  if (launch && wantsLive) {
    const clientId = env.PAYPAL_CLIENT_ID?.trim() ?? "";
    const secret = env.PAYPAL_CLIENT_SECRET?.trim() ?? "";
    if (!clientId || !secret) {
      return null;
    }
    return { clientId, secret, base: PAYPAL_LIVE_API };
  }
  if (env.VERCEL_ENV === "production") {
    return null;
  }
  const base = paypalApiBase(env);
  if (!base || base === PAYPAL_LIVE_API) {
    return null;
  }
  if (base !== PAYPAL_SANDBOX_API && !base.startsWith("http://127.0.0.1") && !base.startsWith("http://localhost")) {
    return null;
  }
  const clientId = env.PAYPAL_CLIENT_ID?.trim() ?? "";
  const secret = env.PAYPAL_CLIENT_SECRET?.trim() ?? "";
  if (!clientId || !secret) {
    return null;
  }
  return { clientId, secret, base };
}

export function printedCheckoutBody(input: {
  purchaseId: string;
  returnUrl: string;
  cancelUrl: string;
  address: UsAddress;
}) {
  return {
    intent: "CAPTURE" as const,
    purchase_units: [
      {
        custom_id: input.purchaseId,
        description: "Printed sticker sheet test",
        amount: { currency_code: PRINTED_CURRENCY, value: PRINTED_PRICE_USD },
        shipping: {
          name: { full_name: input.address.fullName },
          address: {
            address_line_1: input.address.line1,
            address_line_2: input.address.line2 || undefined,
            admin_area_2: input.address.city,
            admin_area_1: input.address.state,
            postal_code: input.address.postalCode,
            country_code: "US" as const,
          },
        },
      },
    ],
    payment_source: {
      paypal: {
        experience_context: {
          return_url: input.returnUrl,
          cancel_url: input.cancelUrl,
          shipping_preference: "SET_PROVIDED_ADDRESS",
          user_action: "PAY_NOW",
          landing_page: "LOGIN",
          payment_method_preference: "IMMEDIATE_PAYMENT_REQUIRED",
        },
      },
    },
  };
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

/** Server-side check. Requires COMPLETED, 19.99 USD, and our order id. */
export function assessPrintedPayPalOrder(
  order: unknown,
  expected: { orderId: string; customId: string },
): CaptureAssessment {
  if (!order || typeof order !== "object") {
    return { ok: false, reason: "missing" };
  }
  const record = order as { id?: unknown; status?: unknown; purchase_units?: unknown };
  if (typeof record.id !== "string" || record.id !== expected.orderId) {
    return { ok: false, reason: record.id === expected.orderId ? "missing" : "order" };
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
  const purchase = unit as { custom_id?: unknown; amount?: unknown; payments?: { captures?: unknown } };
  if (purchase.custom_id !== expected.customId) {
    return { ok: false, reason: "custom_id" };
  }
  const unitMoney = readMoney(purchase.amount);
  if (!unitMoney) {
    return { ok: false, reason: "missing" };
  }
  if (unitMoney.currency !== PRINTED_CURRENCY) {
    return { ok: false, reason: "currency" };
  }
  if (unitMoney.value !== PRINTED_PRICE_USD) {
    return { ok: false, reason: "amount" };
  }
  const captures = purchase.payments?.captures;
  if (!Array.isArray(captures) || captures.length === 0) {
    return { ok: false, reason: "missing" };
  }
  const matched: string[] = [];
  for (const capture of captures) {
    if (!capture || typeof capture !== "object") {
      continue;
    }
    const row = capture as { id?: unknown; status?: unknown; custom_id?: unknown; amount?: unknown };
    if (row.status !== "COMPLETED" || typeof row.id !== "string" || !row.id) {
      continue;
    }
    if (row.custom_id !== undefined && row.custom_id !== expected.customId) {
      return { ok: false, reason: "custom_id" };
    }
    const money = readMoney(row.amount);
    if (!money || money.currency !== PRINTED_CURRENCY || money.value !== PRINTED_PRICE_USD) {
      return { ok: false, reason: money && money.currency !== PRINTED_CURRENCY ? "currency" : "amount" };
    }
    matched.push(row.id);
  }
  if (matched.length !== 1) {
    return { ok: false, reason: "missing" };
  }
  return { ok: true, captureId: matched[0], orderId: record.id };
}

/**
 * The webhook body is not enough. The PayPal GET has to be a completed
 * 19.99 USD capture for this order, and it has to match the notice.
 */
export function printedCaptureFromNotice(input: {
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
  if (input.notice.currency !== PRINTED_CURRENCY) {
    return { ok: false, reason: "currency" };
  }
  if (input.notice.amount !== PRINTED_PRICE_USD) {
    return { ok: false, reason: "amount" };
  }
  const assessed = assessPrintedPayPalOrder(input.order, {
    orderId: input.notice.orderId,
    customId: input.expectedCustomId,
  });
  if (!assessed.ok) {
    return { ok: false, reason: assessed.reason };
  }
  if (assessed.captureId !== input.notice.captureId) {
    return { ok: false, reason: "replay" };
  }
  return { ok: true, orderId: assessed.orderId, captureId: assessed.captureId };
}

export function verifyPrintedCapture(input: {
  fetched: unknown;
  captured: unknown | null;
  alreadyCaptured: boolean;
  orderId: string;
  customId: string;
}): { ok: true; captureId: string } | { ok: false } {
  const expected = { orderId: input.orderId, customId: input.customId };
  const fromGet = assessPrintedPayPalOrder(input.fetched, expected);
  if (!fromGet.ok) {
    return { ok: false };
  }
  if (!input.alreadyCaptured) {
    const fromCapture = assessPrintedPayPalOrder(input.captured, expected);
    if (!capturesAgree(fromCapture, fromGet)) {
      return { ok: false };
    }
  }
  return { ok: true, captureId: fromGet.captureId };
}

export async function createPrintedPayPalOrder(input: {
  env: Env;
  purchaseId: string;
  returnUrl: string;
  cancelUrl: string;
  address: UsAddress;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<{ orderId: string; approveUrl: string } | null> {
  const creds = printedPaypalCredentials(input.env);
  if (!creds) {
    return null;
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const token = await paypalAccessToken(creds, fetchImpl, input.nowMs ?? Date.now());
  if (!token) {
    return null;
  }
  let response: Response;
  try {
    response = await fetchImpl(`${creds.base}/v2/checkout/orders`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(
        printedCheckoutBody({
          purchaseId: input.purchaseId,
          returnUrl: input.returnUrl,
          cancelUrl: input.cancelUrl,
          address: input.address,
        }),
      ),
      cache: "no-store",
    });
  } catch {
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }
  const orderId = payload && typeof payload === "object" ? (payload as { id?: unknown }).id : null;
  const approveUrl = approveUrlFromOrder(payload, input.env);
  if (typeof orderId !== "string" || !approveUrl) {
    return null;
  }
  return { orderId, approveUrl };
}

export async function capturePrintedPayPalOrder(input: {
  env: Env;
  paypalOrderId: string;
  customId: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<{ ok: true; captureId: string } | { ok: false }> {
  const creds = printedPaypalCredentials(input.env);
  if (!creds) {
    return { ok: false };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const token = await paypalAccessToken(creds, fetchImpl, input.nowMs ?? Date.now());
  if (!token) {
    return { ok: false };
  }
  const captured = await paypalCaptureOrder({ creds, token, orderId: input.paypalOrderId, fetchImpl });
  if (!captured) {
    return { ok: false };
  }
  const fetched = captured.alreadyCaptured
    ? await paypalGetOrder({ creds, token, orderId: input.paypalOrderId, fetchImpl })
    : captured.order;
  const gotten = captured.alreadyCaptured
    ? fetched
    : await paypalGetOrder({ creds, token, orderId: input.paypalOrderId, fetchImpl });
  if (!gotten) {
    return { ok: false };
  }
  return verifyPrintedCapture({
    fetched: gotten,
    captured: captured.alreadyCaptured ? null : captured.order,
    alreadyCaptured: captured.alreadyCaptured,
    orderId: input.paypalOrderId,
    customId: input.customId,
  });
}
