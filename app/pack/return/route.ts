import { connection } from "next/server";
import { NextResponse } from "next/server";
import { openDownloadContext } from "@/lib/download-context";
import { isPurchaseId } from "@/lib/download-secret";
import { isPayPalOrderId, requestOrigin } from "@/lib/paypal";
import { fulfillPackPurchase } from "@/lib/pack-purchase";

export const preferredRegion = "dub1";
export const maxDuration = 30;

function go(request: Request, pack: "ready" | "cancel" | "error") {
  const origin = requestOrigin(request, process.env);
  return NextResponse.redirect(`${origin}/?pack=${pack}#sheet-options`, 303);
}

/**
 * PayPal returns the buyer here. This server captures and checks the order.
 * Cancel does not grant. A second visit with the same capture does not grant again.
 */
export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const purchaseId = url.searchParams.get("purchase") ?? "";
  if (!isPurchaseId(purchaseId)) {
    return go(request, "error");
  }

  const ctx = await openDownloadContext(request);
  if (!ctx.ok) {
    return go(request, "error");
  }

  if (url.searchParams.get("cancel") === "1") {
    await ctx.store.cancelPurchase({ purchaseId, deviceId: ctx.identity.deviceId });
    return go(request, "cancel");
  }

  const paypalOrderId = url.searchParams.get("token") ?? "";
  const purchase = await ctx.store.getPurchase(purchaseId);
  if (!purchase || purchase.deviceId !== ctx.identity.deviceId || !isPayPalOrderId(paypalOrderId)) {
    return go(request, "error");
  }
  if (purchase.paypalOrderId && purchase.paypalOrderId !== paypalOrderId) {
    return go(request, "error");
  }

  const result = await fulfillPackPurchase({
    env: process.env,
    store: ctx.store,
    purchase,
    paypalOrderId,
    deviceId: ctx.identity.deviceId,
    requireDevice: true,
  });
  return go(request, result.ok ? "ready" : "error");
}
