import { assessPayPalOrder, capturesAgree, paypalCredentials, planCaptureGrant, type PayPalCredentials } from "@/lib/paypal";
import { paypalAccessToken, paypalCaptureOrder, paypalGetOrder } from "@/lib/paypal-api";
import type { DownloadStore, PurchaseRecord } from "@/lib/download-store";
import type { Env } from "@/lib/download-secret";

export type FulfillResult =
  | { ok: true; replay: boolean }
  | { ok: false; reason: "unavailable" | "mismatch" | "verify" | "device" };

/**
 * Capture the PayPal order, then GET it and check both bodies.
 * Credits are written once. A repeat call with the same capture is a replay.
 */
export async function fulfillPackPurchase(input: {
  env: Env;
  store: DownloadStore;
  purchase: PurchaseRecord;
  paypalOrderId: string;
  deviceId: string | null;
  requireDevice: boolean;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<FulfillResult> {
  if (input.requireDevice && input.purchase.deviceId !== input.deviceId) {
    return { ok: false, reason: "device" };
  }
  if (input.purchase.paypalOrderId && input.purchase.paypalOrderId !== input.paypalOrderId) {
    return { ok: false, reason: "mismatch" };
  }
  const creds = paypalCredentials(input.env);
  if (!creds) {
    return { ok: false, reason: "unavailable" };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const token = await paypalAccessToken(creds, fetchImpl, input.nowMs ?? Date.now());
  if (!token) {
    return { ok: false, reason: "unavailable" };
  }
  const captured = await paypalCaptureOrder({
    creds,
    token,
    orderId: input.paypalOrderId,
    fetchImpl,
  });
  if (!captured) {
    return { ok: false, reason: "verify" };
  }
  const fetched = await paypalGetOrder({
    creds,
    token,
    orderId: input.paypalOrderId,
    fetchImpl,
  });
  if (!fetched) {
    return { ok: false, reason: "verify" };
  }
  const expected = { orderId: input.paypalOrderId, customId: input.purchase.id };
  const fromGet = assessPayPalOrder(fetched, expected);
  if (!fromGet.ok) {
    return { ok: false, reason: "verify" };
  }
  if (!captured.alreadyCaptured) {
    const fromCapture = assessPayPalOrder(captured.order, expected);
    if (!capturesAgree(fromCapture, fromGet)) {
      return { ok: false, reason: "verify" };
    }
  }
  const plan = planCaptureGrant({
    status: input.purchase.status,
    storedCaptureId: input.purchase.paypalCaptureId,
    storedOrderId: input.purchase.paypalOrderId,
    verifiedCaptureId: fromGet.captureId,
    verifiedOrderId: fromGet.orderId,
  });
  if (plan.action === "reject") {
    return { ok: false, reason: plan.reason === "order" ? "mismatch" : "verify" };
  }
  const written = await input.store.completePurchase({
    purchaseId: input.purchase.id,
    deviceId: input.purchase.deviceId,
    orderId: fromGet.orderId,
    captureId: fromGet.captureId,
    requireDevice: input.requireDevice,
  });
  if (!written) {
    return { ok: false, reason: "unavailable" };
  }
  if (!written.ok) {
    return { ok: false, reason: written.reason === "device" ? "device" : "verify" };
  }
  return { ok: true, replay: plan.action === "replay" || written.replay };
}

export function paypalReady(env: Env): PayPalCredentials | null {
  return paypalCredentials(env);
}
