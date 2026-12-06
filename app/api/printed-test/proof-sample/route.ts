import { connection } from "next/server";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { createPrintedOrder, markPaid, markProofReady } from "@/lib/printed-test/order";
import { deleteProofObject, proofImageHref, PUBLIC_TEST_IMAGE_URL, putProofJpeg, readPublicTestImage } from "@/lib/printed-test/proof-file";
import { loadPrintedOrders, savePrintedOrders, upsertOrder } from "@/lib/printed-test/session";

export const maxDuration = 30;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

const address = {
  fullName: "Test Buyer",
  line1: "1600 Amphitheatre Pkwy",
  line2: "",
  city: "Mountain View",
  state: "CA",
  postalCode: "94043",
  country: "US" as const,
};

/**
 * Copies one public JPEG into the proof store. The flag is required.
 * This route has no model client.
 */
export async function POST(request: Request) {
  await connection();
  if (!printedTestEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  let source = "";
  try {
    const body = (await request.json()) as { source?: unknown };
    source = typeof body.source === "string" ? body.source : "";
  } catch {
    return json({ error: "That picture could not be copied.", step: "download" }, 400);
  }
  if (source !== PUBLIC_TEST_IMAGE_URL) {
    return json({ error: "That picture source is not allowed.", step: "download" }, 400);
  }
  const env = process.env;
  const created = createPrintedOrder({ look: "cartoon", address });
  const paid = markPaid(created, { paypalOrderId: "public-test", captureId: "public-test" });
  if (!paid) {
    return json({ error: "That picture could not be copied.", step: "download" }, 500);
  }
  const bytes = await readPublicTestImage(env, source);
  console.info("printed-test proof download", { orderId: created.id, ok: Boolean(bytes), bytes: bytes?.length ?? 0 });
  if (!bytes) {
    return json({ error: "The proof picture could not be downloaded.", step: "download" }, 502);
  }
  const stored = await putProofJpeg(env, created.id, bytes);
  if (!stored.ok) {
    return json({ error: "The proof was made, but the picture was not kept. The bucket write failed.", step: "bucket" }, 502);
  }
  const ready = markProofReady(paid.order, { proofUrl: proofImageHref(created.id), redo: false });
  const orders = (await loadPrintedOrders(env)) ?? [];
  const saved = await savePrintedOrders(upsertOrder(orders, ready), env);
  if (!saved) {
    return json({ error: "That picture could not be copied.", step: "bucket" }, 503);
  }
  return json({ ok: true, orderId: ready.id, proofHref: ready.proofUrl, status: ready.status }, 200);
}

/** Removes only a public-test proof object created by this route. */
export async function DELETE(request: Request) {
  await connection();
  if (!printedTestEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const orderId = new URL(request.url).searchParams.get("order") ?? "";
  const orders = await loadPrintedOrders();
  const order = orders?.find((item) => item.id === orderId && item.paypalCaptureId === "public-test") ?? null;
  if (!order) {
    return json({ error: "That test picture was not found." }, 404);
  }
  const removed = await deleteProofObject(process.env, orderId);
  const deleted = Number(removed.blob) + Number(removed.supabase);
  return json({ ok: true, orderId, deleted, blob: removed.blob, supabase: removed.supabase }, 200);
}
