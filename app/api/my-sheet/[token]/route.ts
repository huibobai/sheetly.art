import { connection } from "next/server";
import { sendSheetActionMails } from "@/lib/printed-test/email";
import { printedFlowEnabled } from "@/lib/printed-test/gate";
import { approveSheet, redoSheet } from "@/lib/sheet-order/actions";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";

export const maxDuration = 30;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

async function readAction(request: Request): Promise<string> {
  const type = request.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      const body = (await request.json()) as { action?: unknown };
      return typeof body.action === "string" ? body.action : "";
    }
    const form = await request.formData();
    const value = form.get("action");
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}

/** Approve or use the one free redo. Approval does not send the sheet to print. */
export async function POST(request: Request, context: { params: Promise<{ token: string }> }) {
  await connection();
  if (!printedFlowEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  const { token } = await context.params;
  const store = blobOrderStore(process.env);
  if (!store) {
    return json({ error: "That order could not be updated." }, 503);
  }
  const action = await readAction(request);
  const result =
    action === "approve"
      ? await approveSheet(store, token, process.env)
      : action === "redo"
        ? await redoSheet(store, token, process.env)
        : { ok: false as const, status: 400 };
  if (result.ok && (action === "approve" || action === "redo")) {
    await sendSheetActionMails({
      action,
      orderId: result.order.id,
      env: process.env,
      requestUrl: request.url,
      changed: result.changed,
      email: result.order.buyerEmail,
    });
  }
  const form = !(request.headers.get("content-type") ?? "").includes("application/json");
  if (form && result.status !== 404) {
    return new Response(null, {
      status: 303,
      headers: {
        location: `/my-sheet/${encodeURIComponent(token)}`,
        "cache-control": "private, no-store",
      },
    });
  }
  if (!result.ok) {
    return result.status === 404
      ? new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } })
      : json({ error: "That order could not be updated." }, result.status);
  }
  return json({ ok: true, status: result.order.status, changed: result.changed, redoUsed: result.order.redoUsed }, 200);
}
