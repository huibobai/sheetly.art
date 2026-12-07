import type { Env } from "@/lib/download-secret";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import type { OrderStore } from "@/lib/sheet-order/store";
import { readSheetToken } from "@/lib/sheet-order/token";

function missed(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

/** Bytes for a signed link. A bad token is a real 404. The store URL is never returned. */
export async function proofImageResponse(token: string, env: Env, store: OrderStore | null, nowMs = Date.now()): Promise<Response> {
  const opened = readSheetToken(token, env, nowMs);
  if (!printedTestEnabled(env) || !opened || !store) {
    return missed();
  }
  const stored = await store.get(opened.orderId);
  if (!stored || stored.order.linkGeneration !== opened.generation || !stored.order.proofPath) {
    return missed();
  }
  const bytes = await store.readBytes(stored.order.proofPath);
  if (!bytes) {
    return missed();
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
