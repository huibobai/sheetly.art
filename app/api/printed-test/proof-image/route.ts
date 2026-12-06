import { connection } from "next/server";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { putProofJpeg, readFalImage, readProofJpeg } from "@/lib/printed-test/proof-file";
import { loadPrintedOrders } from "@/lib/printed-test/session";

export const maxDuration = 30;

/** Same-origin proof picture. If the order still has a fal CDN address, copy those bytes once. */
export async function GET(request: Request) {
  await connection();
  if (!printedTestEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const orderId = new URL(request.url).searchParams.get("order") ?? "";
  const orders = await loadPrintedOrders();
  const order = orders?.find((item) => item.id === orderId) ?? null;
  if (!order || order.proofAttempts < 1) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const env = process.env;
  let bytes = await readProofJpeg(env, orderId);
  if (!bytes && order.proofUrl) {
    bytes = await readFalImage(order.proofUrl);
    if (bytes) {
      const stored = await putProofJpeg(env, orderId, bytes);
      console.info("printed-test proof copied", { orderId, bytes: bytes.length, stored });
    }
  }
  if (!bytes) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
