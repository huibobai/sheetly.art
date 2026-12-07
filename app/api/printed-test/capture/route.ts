import { connection } from "next/server";
import { printedMessage, sendPrintedMessage } from "@/lib/printed-test/email";
import { persistPrintedSheet } from "@/lib/sheet-order/actions";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";
import { printedTestEnabled } from "@/lib/printed-test/gate";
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
  if (!printedTestEnabled()) {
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
  const current = orders?.find((order) => order.id === orderId) ?? null;
  if (!orders || !current || !isPayPalOrderId(current.paypalOrderId)) {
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
  const saved = await savePrintedOrders(upsertOrder(orders, paid.order), env);
  if (!saved) {
    return json({ error: "That payment could not be confirmed." }, 503);
  }
  if (!paid.replay) {
    const store = blobOrderStore(env);
    if (store) {
      let sourcePath: string | null = null;
      if (source) {
        sourcePath = orderSourcePath(paid.order.id);
        const kept = await store.writeBytes(sourcePath, source);
        if (!kept) {
          sourcePath = null;
        }
      }
      await persistPrintedSheet(store, paid.order, { sourcePath });
    }
    await sendPrintedMessage(printedMessage("paid", paid.order.id, env, request.url), env, fetch, paid.order.id);
  }
  return json({ ok: true, status: paid.order.status, replay: paid.replay }, 200);
}
