import { connection } from "next/server";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { decodeImage } from "@/lib/printed-test/image";
import { buildPrintSheet, readPrintSpec } from "@/lib/printed-test/print-file";
import { createDraftAndDelete, printfulDraftPayload } from "@/lib/printed-test/printful";
import { loadPrintedOrders } from "@/lib/printed-test/session";

export const maxDuration = 30;

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

/** Builds the print file and, without a token, logs a draft payload. Never confirms fulfilment. */
export async function POST(request: Request) {
  await connection();
  if (!printedTestEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  let orderId = "";
  let image: Buffer | null = null;
  try {
    const body = (await request.json()) as { orderId?: unknown; image?: unknown };
    orderId = typeof body.orderId === "string" ? body.orderId : "";
    image = decodeImage(body.image);
  } catch {
    return json({ error: "The print file could not be made." }, 400);
  }
  const orders = await loadPrintedOrders();
  const current = orders?.find((order) => order.id === orderId) ?? null;
  if (!current || current.status !== "in_review" || !image) {
    return json({ error: "The print file waits until the sheet is in review." }, 400);
  }
  const png = await buildPrintSheet(image);
  const spec = await readPrintSpec(png);
  const payload = printfulDraftPayload({
    orderId: current.id,
    address: current.address,
    fileUrl: "https://example.invalid/printed-test.png",
  });
  // The live token is used only by the preview test route, so this step cannot open a second draft.
  const draft = await createDraftAndDelete({ token: "", payload });
  return json({ ok: true, spec, draft, submitted: false }, 200);
}
