import { connection } from "next/server";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { resendOrderMails } from "@/lib/printed-test/resend-emails";
import { loadPrintedOrders } from "@/lib/printed-test/session";

export const maxDuration = 30;

function json(body: unknown, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** Re-sends the four test mails. No model, PayPal, or print call. */
export async function POST(request: Request) {
  await connection();
  if (!printedTestEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  let orderId = "";
  try {
    const body = (await request.json()) as { orderId?: unknown };
    orderId = typeof body.orderId === "string" ? body.orderId : "";
  } catch {
    return json({ error: "That order id is not valid." }, 400);
  }
  const orders = await loadPrintedOrders();
  const result = await resendOrderMails({ orderId, orders, env: process.env, requestUrl: request.url });
  if (result.status === 404) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  return json(result.body, result.status);
}
