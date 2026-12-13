import { connection } from "next/server";
import { printedFlowEnabled } from "@/lib/printed-test/gate";
import { decodeImage } from "@/lib/printed-test/image";
import { createPrintedOrder } from "@/lib/printed-test/order";
import { createPrintedPayPalOrder } from "@/lib/printed-test/paypal";
import { loadPrintedOrders, savePrintedOrders, upsertOrder } from "@/lib/printed-test/session";
import { isPayPalOrderId, requestOrigin } from "@/lib/paypal";
import { persistPrintedSheet } from "@/lib/sheet-order/actions";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";
import { parseOrderSheetBody } from "@/lib/sheet-order/checkout";
import { orderWasKept } from "@/lib/sheet-order/customer";
import { orderSourcePath } from "@/lib/sheet-order/store";

export const maxDuration = 30;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** Saves the sheet order, then opens PayPal. Preview uses the sandbox. Live PayPal stays behind the launch switch. */
export async function POST(request: Request) {
  await connection();
  if (!printedFlowEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return json({ error: "Check the email and the US address, then try again." }, 400);
  }
  const parsed = parseOrderSheetBody(raw);
  if (!parsed) {
    return json({ error: "Check the email and the US address, then try again." }, 400);
  }
  const env = process.env;
  const order = createPrintedOrder({ look: parsed.look, address: parsed.address });
  const origin = requestOrigin(request, env);
  const paypal = await createPrintedPayPalOrder({
    env,
    purchaseId: order.id,
    returnUrl: `${origin}/order-sheet/return?order=${order.id}`,
    cancelUrl: `${origin}/order-sheet/return?order=${order.id}&cancel=1`,
    address: parsed.address,
  });
  if (!paypal || !isPayPalOrderId(paypal.orderId)) {
    return json({ error: "PayPal did not open. Nothing was charged." }, 503);
  }
  const stored = { ...order, paypalOrderId: paypal.orderId };
  const existing = await loadPrintedOrders(env);
  const cookieSaved = existing ? await savePrintedOrders(upsertOrder(existing, stored), env) : false;
  const store = blobOrderStore(env);
  let storeSaved = false;
  if (store) {
    const image = decodeImage((raw as { image?: unknown }).image);
    let sourcePath: string | null = null;
    if (image) {
      sourcePath = orderSourcePath(order.id);
      const kept = await store.writeBytes(sourcePath, image);
      if (!kept) {
        sourcePath = null;
      }
    }
    storeSaved = await persistPrintedSheet(store, stored, { email: parsed.email, ship: parsed.address, sourcePath });
  }
  if (!orderWasKept({ cookie: cookieSaved, store: storeSaved })) {
    return json({ error: "PayPal did not open. Nothing was charged." }, 503);
  }
  console.info("order-sheet saved", { orderId: stored.id, ok: true });
  return json({ orderId: stored.id, approveUrl: paypal.approveUrl }, 200);
}
