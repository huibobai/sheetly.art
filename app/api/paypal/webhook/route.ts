import { connection } from "next/server";
import { openDownloadStore } from "@/lib/download-store";
import { isPurchaseId } from "@/lib/download-secret";
import {
  grantFromVerifiedCapture,
  isPayPalOrderId,
  paypalCaptureNotice,
  paypalCredentials,
  verifyWebhookSignature,
  webhookConfigured,
} from "@/lib/paypal";
import { paypalAccessToken, paypalGetOrder } from "@/lib/paypal-api";
import { fulfillPackPurchase } from "@/lib/pack-purchase";
import { printedCaptureFromNotice } from "@/lib/printed-test/paypal";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";
import { settleStoredCapture } from "@/lib/sheet-order/customer";

export const preferredRegion = "dub1";
export const maxDuration = 30;

/**
 * Sheetly's own PayPal webhook. Inert unless PAYPAL_WEBHOOK_ID is set.
 * Signature verification uses PayPal's verify-webhook-signature API.
 * A verified PAYMENT.CAPTURE.COMPLETED still has to match a GET of the order
 * before credits are written. Capture-on-return remains the buyer-facing check.
 */
export async function POST(request: Request) {
  await connection();
  const env = process.env;
  if (!webhookConfigured(env)) {
    return new Response(null, { status: 404 });
  }

  const creds = paypalCredentials(env);
  const store = openDownloadStore(env);
  if (!creds) {
    return Response.json({ error: "Payments aren't available right now." }, { status: 503 });
  }

  let event: unknown;
  try {
    event = JSON.parse(await request.text());
  } catch {
    return Response.json({ error: "Bad request." }, { status: 400 });
  }

  const token = await paypalAccessToken(creds, fetch, Date.now());
  if (!token) {
    return Response.json({ error: "Payments aren't available right now." }, { status: 503 });
  }
  const verified = await verifyWebhookSignature({
    webhookId: env.PAYPAL_WEBHOOK_ID,
    apiBase: creds.base,
    accessToken: token,
    headers: request.headers,
    event,
    fetchImpl: fetch,
  });
  if (!verified.ok) {
    return Response.json({ error: "We couldn't verify that notice." }, { status: 401 });
  }

  const notice = paypalCaptureNotice(event);
  if (!notice.relevant) {
    return Response.json({ ok: true });
  }
  if (notice.incomplete || !isPurchaseId(notice.customId) || !isPayPalOrderId(notice.orderId)) {
    return Response.json({ ok: true });
  }

  const purchase = store ? await store.getPurchase(notice.customId) : null;
  if (!store || !purchase) {
    const orders = blobOrderStore(env);
    if (!orders) {
      return store ? Response.json({ ok: true }) : Response.json({ error: "Payments aren't available right now." }, { status: 503 });
    }
    const fetched = await paypalGetOrder({
      creds,
      token,
      orderId: notice.orderId,
      fetchImpl: fetch,
    });
    const decision = printedCaptureFromNotice({
      notice,
      order: fetched,
      expectedCustomId: notice.customId,
    });
    if (!decision.ok) {
      return Response.json({ ok: true });
    }
    const settled = await settleStoredCapture(orders, {
      orderId: notice.customId,
      paypalOrderId: decision.orderId,
      captureId: decision.captureId,
    });
    if (settled === "failed") {
      return Response.json({ error: "Payments aren't available right now." }, { status: 503 });
    }
    return Response.json({ ok: true });
  }
  const fetched = await paypalGetOrder({
    creds,
    token,
    orderId: notice.orderId,
    fetchImpl: fetch,
  });
  const decision = grantFromVerifiedCapture({
    notice,
    order: fetched,
    expectedCustomId: purchase.id,
  });
  if (!decision.ok) {
    return Response.json({ ok: true });
  }

  const result = await fulfillPackPurchase({
    env,
    store,
    purchase,
    paypalOrderId: decision.orderId,
    deviceId: null,
    requireDevice: false,
    fetchImpl: fetch,
  });
  if (!result.ok) {
    if (result.reason === "unavailable" || result.reason === "verify") {
      return Response.json({ error: "Payments aren't available right now." }, { status: 503 });
    }
    return Response.json({ ok: true });
  }
  return Response.json({ ok: true, replay: result.replay });
}
