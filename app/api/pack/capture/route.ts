import { connection } from "next/server";
import { openDownloadContext, guardDownload } from "@/lib/download-context";
import { isPurchaseId } from "@/lib/download-secret";
import { PAYMENTS_UNAVAILABLE } from "@/lib/pack-copy";
import { isPayPalOrderId } from "@/lib/paypal";
import { fulfillPackPurchase } from "@/lib/pack-purchase";

export const preferredRegion = "dub1";
export const maxDuration = 30;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** The browser sends only our purchase id. Amount and status come from PayPal. */
export async function POST(request: Request) {
  await connection();
  const blocked = await guardDownload(request);
  if (blocked) {
    return blocked;
  }
  const ctx = await openDownloadContext(request);
  if (!ctx.ok) {
    return json({ error: PAYMENTS_UNAVAILABLE, code: "payments_unavailable" }, 503);
  }

  let purchaseId = "";
  try {
    const body = (await request.json()) as { purchaseId?: unknown };
    purchaseId = typeof body.purchaseId === "string" ? body.purchaseId : "";
  } catch {
    purchaseId = "";
  }
  if (!isPurchaseId(purchaseId)) {
    return json({ error: "That payment could not be confirmed." }, 400);
  }

  const purchase = await ctx.store.getPurchase(purchaseId);
  if (!purchase || purchase.deviceId !== ctx.identity.deviceId || !isPayPalOrderId(purchase.paypalOrderId)) {
    return json({ error: "That payment could not be confirmed." }, 400);
  }

  const result = await fulfillPackPurchase({
    env: process.env,
    store: ctx.store,
    purchase,
    paypalOrderId: purchase.paypalOrderId,
    deviceId: ctx.identity.deviceId,
    requireDevice: true,
  });
  if (!result.ok) {
    const status = result.reason === "unavailable" ? 503 : 402;
    return json({ error: PAYMENTS_UNAVAILABLE, code: result.reason }, status);
  }
  return json({ ok: true, replay: result.replay }, 200);
}
