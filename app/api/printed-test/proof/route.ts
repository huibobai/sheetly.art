import { connection } from "next/server";
import { printedMessage, sendPrintedMessage } from "@/lib/printed-test/email";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { decodeImage } from "@/lib/printed-test/image";
import { approveForReview, markProofReady, proofStep } from "@/lib/printed-test/order";
import { readAiCalls, runStyledProof, writeAiCalls } from "@/lib/printed-test/proof";
import { proofImageHref, putProofJpeg, readFalImage } from "@/lib/printed-test/proof-file";
import { loadPrintedOrders, savePrintedOrders, upsertOrder } from "@/lib/printed-test/session";
import { persistPrintedSheet } from "@/lib/sheet-order/actions";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";

export const maxDuration = 60;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** The model runs only after proofStep sees a verified capture. Approval does not submit a print. */
export async function POST(request: Request) {
  await connection();
  if (!printedTestEnabled()) {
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
  const current = orders?.find((order) => order.id === orderId) ?? null;
  if (!orders || !current) {
    return json({ error: "That proof could not be updated." }, 400);
  }

  if (action === "approve") {
    const next = approveForReview(current);
    if (!next) {
      return json({ error: "Approve the proof after it is ready." }, 400);
    }
    const saved = await savePrintedOrders(upsertOrder(orders, next), env);
    if (!saved) {
      return json({ error: "That proof could not be updated." }, 503);
    }
    const store = blobOrderStore(env);
    if (store) {
      await persistPrintedSheet(store, next);
    }
    await sendPrintedMessage(printedMessage("approved", next.id, env, request.url), env, fetch, next.id);
    await sendPrintedMessage(printedMessage("in_review", next.id, env, request.url), env, fetch, next.id);
    return json({ ok: true, status: next.status }, 200);
  }

  if (action !== "generate" && action !== "redo") {
    return json({ error: "That proof could not be updated." }, 400);
  }
  const step = proofStep(current, action);
  if (!step) {
    return json({ error: "The model proof runs only after the sandbox payment is confirmed." }, 400);
  }
  if (!image) {
    return json({ error: "Add the photo again so the proof can be made." }, 400);
  }

  let proofUrl: string | null = null;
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
    const stored = await putProofJpeg(env, orderId, bytes);
    if (!stored.ok) {
      return json({ error: "The proof was made, but the picture was not kept. The bucket write failed.", step: "bucket" }, 502);
    }
    proofUrl = proofImageHref(orderId);
  }

  const next = markProofReady(current, { proofUrl, redo: step === "redo" });
  const saved = await savePrintedOrders(upsertOrder(orders, next), env);
  if (!saved) {
    return json({ error: "That proof could not be updated." }, 503);
  }
  const store = blobOrderStore(env);
  if (store) {
    await persistPrintedSheet(store, next);
  }
  await sendPrintedMessage(printedMessage("proof_ready", next.id, env, request.url), env, fetch, next.id);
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
