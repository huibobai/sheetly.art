import { connection } from "next/server";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { readSheetToken } from "@/lib/sheet-order/token";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";

export const maxDuration = 30;

/** Proof bytes for a signed sheet link. The store URL is never returned. */
export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  await connection();
  if (!printedTestEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const { token } = await context.params;
  const opened = readSheetToken(token, process.env);
  const store = blobOrderStore(process.env);
  if (!opened || !store) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const stored = await store.get(opened.orderId);
  if (!stored || stored.order.linkGeneration !== opened.generation || !stored.order.proofPath) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const bytes = await store.readBytes(stored.order.proofPath);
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
