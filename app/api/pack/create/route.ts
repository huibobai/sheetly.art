import { connection } from "next/server";
import { openDownloadContext, guardDownload } from "@/lib/download-context";
import { PAYMENTS_UNAVAILABLE } from "@/lib/pack-copy";
import { isPayPalOrderId, paypalCredentials, requestOrigin } from "@/lib/paypal";
import { paypalAccessToken, paypalCreateOrder } from "@/lib/paypal-api";

export const preferredRegion = "dub1";

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function unavailable() {
  return json({ error: PAYMENTS_UNAVAILABLE, code: "payments_unavailable" }, 503);
}

/**
 * Wallet redirect only. The order is CAPTURE, 3.99 USD, and custom_id is our purchase id.
 * There are no card fields. Missing credentials return a friendly unavailable state.
 */
export async function POST(request: Request) {
  await connection();
  const env = process.env;
  const creds = paypalCredentials(env);
  if (!creds) {
    return unavailable();
  }

  const blocked = await guardDownload(request, env);
  if (blocked) {
    return blocked;
  }
  const ctx = await openDownloadContext(request, env);
  if (!ctx.ok) {
    return unavailable();
  }

  const created = await ctx.store.createPurchase(ctx.identity, Date.now());
  if (!created) {
    return unavailable();
  }
  const origin = requestOrigin(request, env);
  const token = await paypalAccessToken(creds, fetch, Date.now());
  if (!token) {
    console.error("pack create: processor refused");
    return unavailable();
  }
  const order = await paypalCreateOrder({
    creds,
    token,
    purchaseId: created.id,
    returnUrl: `${origin}/pack/return?purchase=${created.id}`,
    cancelUrl: `${origin}/pack/return?purchase=${created.id}&cancel=1`,
    fetchImpl: fetch,
    env,
  });
  if (!order || !isPayPalOrderId(order.orderId)) {
    console.error("pack create: processor refused");
    return unavailable();
  }
  const attached = await ctx.store.attachOrder({
    purchaseId: created.id,
    deviceId: ctx.identity.deviceId,
    orderId: order.orderId,
  });
  if (attached !== "ok") {
    console.error("pack create: could not store the order");
    return unavailable();
  }
  return json({ approveUrl: order.approveUrl }, 200);
}
