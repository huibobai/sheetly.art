import { connection } from "next/server";
import { sendSheetActionMails } from "@/lib/printed-test/email";
import { persistPrintedSheet } from "@/lib/sheet-order/actions";
import { findPrintedOrder, orderWasKept } from "@/lib/sheet-order/customer";
import { printedFlowEnabled } from "@/lib/printed-test/gate";
import { decodeImage } from "@/lib/printed-test/image";
import { markPaid } from "@/lib/printed-test/order";
import { orderSourcePath } from "@/lib/sheet-order/store";
import { capturePrintedPayPalOrder } from "@/lib/printed-test/paypal";
import { loadPrintedOrders, savePrintedOrders, upsertOrder } from "@/lib/printed-test/session";
import { isPayPalOrderId } from "@/lib/paypal";

export const maxDuration = 30;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** Confirms the sandbox capture. Does not call the model and does not submit a print order. */
export async function POST(request: Request) {
  await connection();
  if (!printedFlowEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  let orderId = "";
  let source: Buffer | null = null;
  try {
    const body = (await request.json()) as { orderId?: unknown; image?: unknown };
    orderId = typeof body.orderId === "string" ? body.orderId : "";
    source = decodeImage(body.image);
  } catch {
    orderId = "";
  }
  const env = process.env;
  const orders = await loadPrintedOrders(env);
  const found = await findPrintedOrder(env, orderId, orders);
  const current = found.order;
  if (!current || !isPayPalOrderId(current.paypalOrderId)) {
    return json({ error: "That payment could not be confirmed." }, 400);
  }
  const verified = await capturePrintedPayPalOrder({
    env,
    paypalOrderId: current.paypalOrderId,
    customId: current.id,
  });
  if (!verified.ok) {
    return json({ error: "That payment could not be confirmed." }, 402);
  }
  const paid = markPaid(current, { paypalOrderId: current.paypalOrderId, captureId: verified.captureId });
  if (!paid) {
    return json({ error: "That payment could not be confirmed." }, 402);
  }
  const cookieSaved = found.cookieOrders ? await savePrintedOrders(upsertOrder(found.cookieOrders, paid.order), env) : false;
  let buyerEmail: string | null = null;
  let storeSaved = false;
  if (found.store) {
    let sourcePath: string | null = null;
    if (source) {
      sourcePath = orderSourcePath(paid.order.id);
      const kept = await found.store.writeBytes(sourcePath, source);
      if (!kept) {
        sourcePath = null;
      }
    }
    storeSaved = await persistPrintedSheet(found.store, paid.order, { sourcePath });
    buyerEmail = (await found.store.get(paid.order.id))?.order.buyerEmail ?? null;
  }
  if (!orderWasKept({ cookie: cookieSaved, store: storeSaved })) {
    return json({ error: "That payment could not be confirmed." }, 503);
  }
  if (!paid.replay) {
    await sendSheetActionMails({
      action: "paid",
      orderId: paid.order.id,
      env,
      requestUrl: request.url,
      email: buyerEmail,
    });
  }
  return json({ ok: true, status: paid.order.status, replay: paid.replay }, 200);
}
