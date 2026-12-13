import { connection } from "next/server";
import { sendSheetActionMails } from "@/lib/printed-test/email";
import { printedFlowEnabled } from "@/lib/printed-test/gate";
import { decodeImage } from "@/lib/printed-test/image";
import { approveForReview, markProofReady, proofStep } from "@/lib/printed-test/order";
import { readAiCalls, runStyledProof, writeAiCalls } from "@/lib/printed-test/proof";
import { proofImageHref, putProofJpeg, readFalImage } from "@/lib/printed-test/proof-file";
import { loadPrintedOrders, savePrintedOrders, upsertOrder } from "@/lib/printed-test/session";
import { persistPrintedSheet } from "@/lib/sheet-order/actions";
import { findPrintedOrder, orderWasKept, proofPictureKept } from "@/lib/sheet-order/customer";
import { orderProofPath } from "@/lib/sheet-order/store";

export const maxDuration = 60;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** The model runs only after proofStep sees a verified capture. Approval does not submit a print. */
export async function POST(request: Request) {
  await connection();
  if (!printedFlowEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  let action = "";
  let orderId = "";
  let image: Buffer | null = null;
  try {
    const body = (await request.json()) as { action?: unknown; orderId?: unknown; image?: unknown };
    action = typeof body.action === "string" ? body.action : "";
    orderId = typeof body.orderId === "string" ? body.orderId : "";
    image = decodeImage(body.image);
  } catch {
    return json({ error: "That proof could not be updated." }, 400);
  }
  const env = process.env;
  const orders = await loadPrintedOrders(env);
  const found = await findPrintedOrder(env, orderId, orders);
  const current = found.order;
  if (!current) {
    return json({ error: "That proof could not be updated." }, 400);
  }

  async function keep(next: typeof current) {
    if (!next) {
      return false;
    }
    const cookieSaved = found.cookieOrders ? await savePrintedOrders(upsertOrder(found.cookieOrders, next), env) : false;
    const storeSaved = found.store ? await persistPrintedSheet(found.store, next) : false;
    return orderWasKept({ cookie: cookieSaved, store: storeSaved });
  }

  async function buyerEmail() {
    if (!found.store) {
      return null;
    }
    return (await found.store.get(orderId))?.order.buyerEmail ?? null;
  }

  if (action === "approve") {
    const next = approveForReview(current);
    if (!next) {
      return json({ error: "Approve the proof after it is ready." }, 400);
    }
    if (!(await keep(next))) {
      return json({ error: "That proof could not be updated." }, 503);
    }
    await sendSheetActionMails({
      action: "approve",
      orderId: next.id,
      env,
      requestUrl: request.url,
      email: await buyerEmail(),
    });
    return json({ ok: true, status: next.status }, 200);
  }

  if (action !== "generate" && action !== "redo") {
    return json({ error: "That proof could not be updated." }, 400);
  }
  const step = proofStep(current, action);
  if (!step) {
    return json({ error: "The model proof runs only after the sandbox payment is confirmed." }, 400);
  }
  if (!found.store) {
    return json({ error: "The proof could not be kept.", step: "bucket" }, 503);
  }
  if (!image && found.store) {
    const stored = await found.store.get(orderId);
    image = stored?.order.sourcePath ? await found.store.readBytes(stored.order.sourcePath) : null;
  }
  if (!image) {
    return json({ error: "Add the photo again so the proof can be made." }, 400);
  }

  let proofUrl: string | null = null;
  let proofBytes: Buffer | null = current.look === "photo" ? image : null;
  if (current.look !== "photo") {
    const used = readAiCalls();
    const proof = await runStyledProof({ env, look: current.look, bytes: image, usedCalls: used });
    if (!proof.ok) {
      if (proof.reason === "failed" || proof.calls !== used) {
        writeAiCalls(proof.calls);
      }
      const message =
        proof.reason === "cap"
          ? "The test proof limit has been reached."
          : "The proof could not be made. You can try again if a redo is still open.";
      return json({ error: message, code: proof.reason }, proof.reason === "cap" ? 429 : 503);
    }
    writeAiCalls(proof.calls);
    const bytes = await readFalImage(proof.url);
    console.info("printed-test proof download", { orderId, ok: Boolean(bytes), bytes: bytes?.length ?? 0 });
    if (!bytes) {
      return json({ error: "The proof was made, but the picture was not kept. The download failed.", step: "download" }, 502);
    }
    proofBytes = bytes;
  }
  if (!proofBytes) {
    return json({ error: "The proof was made, but the picture was not kept." }, 502);
  }
  await putProofJpeg(env, orderId, proofBytes);
  let blobWritten = false;
  if (found.store) {
    const proofPath = orderProofPath(orderId);
    const written = await found.store.writeBytes(proofPath, proofBytes);
    const kept = written ? await found.store.readBytes(proofPath) : null;
    blobWritten = Boolean(kept && kept.length >= 32);
  }
  if (!proofPictureKept({ store: Boolean(found.store), blobWritten })) {
    return json({ error: "The proof was made, but the picture was not kept. The bucket write failed.", step: "bucket" }, 502);
  }
  proofUrl = proofImageHref(orderId);

  const next = markProofReady(current, { proofUrl, redo: step === "redo" });
  if (!(await keep(next))) {
    return json({ error: "That proof could not be updated." }, 503);
  }
  await sendSheetActionMails({
    action: step,
    orderId: next.id,
    env,
    requestUrl: request.url,
    email: await buyerEmail(),
  });
  return json(
    {
      ok: true,
      status: next.status,
      proofHref: next.proofUrl,
      redoUsed: next.redoUsed,
    },
    200,
  );
}
