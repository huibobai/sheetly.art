import { connection } from "next/server";
import { parseUsAddress } from "@/lib/printed-test/address";
import { printedFlowEnabled, printedTestEnabled } from "@/lib/printed-test/gate";
import { createPrintedOrder, isPrintedLook, type PrintedOrder } from "@/lib/printed-test/order";
import { proofImageHref } from "@/lib/printed-test/proof-file";
import { createPrintedPayPalOrder, printedPaypalCredentials } from "@/lib/printed-test/paypal";
import { loadPrintedOrders, savePrintedOrders, upsertOrder } from "@/lib/printed-test/session";
import { findPrintedOrder } from "@/lib/sheet-order/customer";
import { isPayPalOrderId, requestOrigin } from "@/lib/paypal";

export const maxDuration = 30;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

function orderView(order: PrintedOrder) {
  const ready = order.proofAttempts > 0 && (order.status === "proof_ready" || order.status === "in_review");
  return {
    status: order.status,
    redoUsed: order.redoUsed,
    hasProof: ready,
    proofHref: ready ? proofImageHref(order.id) : null,
  };
}

export async function GET(request: Request) {
  await connection();
  if (!printedFlowEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const orderId = new URL(request.url).searchParams.get("order") ?? "";
  const orders = await loadPrintedOrders();
  const found = await findPrintedOrder(process.env, orderId, orders);
  const order = found.order;
  if (!order) {
    return json({ error: "That order was not found." }, 404);
  }
  return json(orderView(order), 200);
}

export async function POST(request: Request) {
  await connection();
  if (!printedTestEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  let body: { look?: unknown; address?: unknown };
  try {
    body = (await request.json()) as { look?: unknown; address?: unknown };
  } catch {
    return json({ error: "Check the US address and try again." }, 400);
  }
  const look = typeof body.look === "string" ? body.look : "";
  const address = body.address && typeof body.address === "object" ? parseUsAddress(body.address) : { ok: false as const };
  if (!isPrintedLook(look) || !address.ok) {
    return json({ error: "Check the US address and try again." }, 400);
  }
  const env = process.env;
  if (!printedPaypalCredentials(env)) {
    console.info("printed-test: sandbox checkout needs preview env names PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET");
    return json({ error: "Sandbox checkout isn't available in this preview yet.", code: "payments_unavailable" }, 503);
  }
  const order = createPrintedOrder({ look, address: address.address });
  const origin = requestOrigin(request, env);
  const paypal = await createPrintedPayPalOrder({
    env,
    purchaseId: order.id,
    returnUrl: `${origin}/printed-test/return?order=${order.id}`,
    cancelUrl: `${origin}/printed-test/return?order=${order.id}&cancel=1`,
    address: address.address,
  });
  if (!paypal || !isPayPalOrderId(paypal.orderId)) {
    console.error("printed-test: sandbox order was refused");
    return json({ error: "Sandbox checkout isn't available in this preview yet.", code: "payments_unavailable" }, 503);
  }
  const stored = { ...order, paypalOrderId: paypal.orderId };
  const existing = await loadPrintedOrders(env);
  if (!existing) {
    return json({ error: "Sandbox checkout isn't available in this preview yet.", code: "payments_unavailable" }, 503);
  }
  const saved = await savePrintedOrders(upsertOrder(existing, stored), env);
  if (!saved) {
    return json({ error: "Sandbox checkout isn't available in this preview yet.", code: "payments_unavailable" }, 503);
  }
  return json({ orderId: stored.id, approveUrl: paypal.approveUrl }, 200);
}
