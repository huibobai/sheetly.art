import { connection } from "next/server";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { readProofJpeg } from "@/lib/printed-test/proof-file";
import { SEED_SOURCE_ORDER_ID, seedSheetOrder } from "@/lib/sheet-order/actions";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";

export const maxDuration = 30;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

/** Copies one stored proof into a new preview order. No model, PayPal, or print call. */
export async function POST(request: Request) {
  await connection();
  if (!printedTestEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const env = process.env;
  const store = blobOrderStore(env);
  if (!store) {
    return json({ error: "The test order could not be saved." }, 503);
  }
  const sourceBytes = await readProofJpeg(env, SEED_SOURCE_ORDER_ID);
  const result = await seedSheetOrder({ store, env, sourceBytes, requestUrl: request.url });
  return json(result.body, result.status);
}
