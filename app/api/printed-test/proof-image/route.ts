import { connection } from "next/server";
import { printedFlowEnabled } from "@/lib/printed-test/gate";
import { putProofJpeg, readFalImage, readProofJpeg } from "@/lib/printed-test/proof-file";
import { loadPrintedOrders } from "@/lib/printed-test/session";
import { findPrintedOrder } from "@/lib/sheet-order/customer";
import { orderProofPath } from "@/lib/sheet-order/store";

export const maxDuration = 30;

/** Same-origin proof picture. If the order still has a fal CDN address, copy those bytes once. */
export async function GET(request: Request) {
  await connection();
  if (!printedFlowEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const orderId = new URL(request.url).searchParams.get("order") ?? "";
  const env = process.env;
  const orders = await loadPrintedOrders(env);
  const found = await findPrintedOrder(env, orderId, orders);
  const order = found.order;
  if (!order || order.proofAttempts < 1) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  let bytes = found.store ? await found.store.readBytes(orderProofPath(orderId)) : null;
  if (!bytes) {
    bytes = await readProofJpeg(env, orderId);
  }
  if (!bytes && order.proofUrl) {
    bytes = await readFalImage(order.proofUrl);
    console.info("printed-test proof download", { orderId, ok: Boolean(bytes), bytes: bytes?.length ?? 0 });
    if (bytes) {
      await putProofJpeg(env, orderId, bytes);
    }
  }
  console.info("printed-test proof route", { orderId, ok: Boolean(bytes), bytes: bytes?.length ?? 0, status: bytes ? 200 : 404 });
  if (!bytes) {
    return new Response("The proof was made, but the picture was not kept.", {
      status: 404,
      headers: { "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
    });
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
