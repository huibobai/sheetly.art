import { connection } from "next/server";
import { sendSheetActionMails } from "@/lib/printed-test/email";
import { printedFlowEnabled } from "@/lib/printed-test/gate";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";
import { openReviewDraft, readReviewToken, reviewShip } from "@/lib/sheet-order/review";

export const maxDuration = 30;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

/** A person reviews the sheet. A buyer token cannot call this. Drafts stay unconfirmed. */
export async function POST(request: Request) {
  await connection();
  if (!printedFlowEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  let token = "";
  let action = "";
  let fileUrl = "";
  const type = request.headers.get("content-type") ?? "";
  const form = !type.includes("application/json");
  try {
    if (form) {
      const body = await request.formData();
      const tokenValue = body.get("token");
      const actionValue = body.get("action");
      const fileValue = body.get("fileUrl");
      token = typeof tokenValue === "string" ? tokenValue : "";
      action = typeof actionValue === "string" ? actionValue : "";
      fileUrl = typeof fileValue === "string" ? fileValue : "";
    } else {
      const body = (await request.json()) as { token?: unknown; action?: unknown; fileUrl?: unknown };
      token = typeof body.token === "string" ? body.token : "";
      action = typeof body.action === "string" ? body.action : "";
      fileUrl = typeof body.fileUrl === "string" ? body.fileUrl : "";
    }
  } catch {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const opened = readReviewToken(token, process.env);
  const store = blobOrderStore(process.env);
  if (!opened || !store) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const stored = await store.get(opened.orderId);
  if (!stored) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  if (action === "draft") {
    if (!fileUrl.startsWith("https://")) {
      const origin = new URL(request.url).origin;
      fileUrl = origin.startsWith("https://")
        ? `${origin}/api/printed-test/proof-image?order=${encodeURIComponent(opened.orderId)}`
        : "";
    }
    const draft = await openReviewDraft({
      store,
      orderId: opened.orderId,
      fileUrl,
      token: process.env.PRINTFUL_API_TOKEN,
    });
    if (!draft.ok) {
      return json({ error: "That draft was not opened." }, draft.status);
    }
    if (form) {
      return new Response(null, {
        status: 303,
        headers: { location: `/sheet-review/${encodeURIComponent(token)}`, "cache-control": "private, no-store" },
      });
    }
    return json({ ok: true, confirm: false, changed: draft.changed }, 200);
  }
  if (action === "shipped") {
    const shipped = await reviewShip(store, opened.orderId);
    if (shipped.ok && shipped.changed) {
      await sendSheetActionMails({
        action: "shipped",
        orderId: shipped.order.id,
        env: process.env,
        requestUrl: request.url,
        email: shipped.order.buyerEmail,
      });
    }
    if (!shipped.ok) {
      return json({ error: "That order could not be marked shipped." }, shipped.status);
    }
    if (form) {
      return new Response(null, {
        status: 303,
        headers: { location: `/sheet-review/${encodeURIComponent(token)}`, "cache-control": "private, no-store" },
      });
    }
    return json({ ok: true, status: shipped.order.status, changed: shipped.changed }, 200);
  }
  return json({ error: "That review action is not available." }, 400);
}
