import { connection } from "next/server";
import { buildPrintSheet } from "@/lib/printed-test/print-file";
import { printedFlowEnabled } from "@/lib/printed-test/gate";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";
import { readSheetToken } from "@/lib/sheet-order/token";

export const maxDuration = 60;

function missed(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}

/** A5 300 DPI print file for a signed sheet link. Printful gets this, not the proof picture. */
export async function GET(_request: Request, context: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await context.params;
  const env = process.env;
  const opened = readSheetToken(token, env);
  const store = blobOrderStore(env);
  if (!printedFlowEnabled(env) || !opened || !store) {
    return missed();
  }
  const stored = await store.get(opened.orderId);
  if (!stored || stored.order.linkGeneration !== opened.generation || !stored.order.proofPath) {
    return missed();
  }
  const proof = await store.readBytes(stored.order.proofPath);
  if (!proof) {
    return missed();
  }
  try {
    const png = await buildPrintSheet(proof);
    return new Response(new Uint8Array(png), {
      headers: {
        "content-type": "image/png",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch {
    return missed();
  }
}
