import { connection } from "next/server";
import { printedTestEnabled } from "@/lib/printed-test/gate";

/** Records whether the proof picture painted. The order id is the only field kept. */
export async function POST(request: Request) {
  await connection();
  if (!printedTestEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  let orderId = "";
  let ok = false;
  try {
    const body = (await request.json()) as { orderId?: unknown; ok?: unknown };
    orderId = typeof body.orderId === "string" ? body.orderId : "";
    ok = body.ok === true;
  } catch {
    return Response.json({ ok: false }, { status: 400, headers: { "cache-control": "no-store" } });
  }
  console.info("printed-test proof display", { orderId, ok });
  return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
}
