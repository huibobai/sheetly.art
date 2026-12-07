import { randomBytes } from "node:crypto";
import { connection } from "next/server";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { createUnconfirmedDraft, deleteDraft, printfulDraftPayload, readDraft } from "@/lib/printed-test/printful";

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

function fileUrl(request: Request, orderId: string): string {
  const incoming = new URL(request.url);
  const file = new URL("/api/printed-test/print-file", incoming.origin);
  if (orderId) {
    file.searchParams.set("order", orderId);
  }
  const share = incoming.searchParams.get("_vercel_share");
  if (share) {
    file.searchParams.set("_vercel_share", share);
  }
  const bypass = incoming.searchParams.get("x-vercel-protection-bypass");
  if (bypass) {
    file.searchParams.set("x-vercel-protection-bypass", bypass);
  }
  return file.toString();
}

/**
 * One preview-only Printful draft. confirm stays false.
 * This route has no model client, and it does not submit fulfilment.
 */
export async function POST(request: Request) {
  await connection();
  if (!printedTestEnabled()) {
    return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
  }
  let action = "";
  let id = 0;
  let orderId = "";
  try {
    const body = (await request.json()) as { action?: unknown; id?: unknown; orderId?: unknown };
    action = typeof body.action === "string" ? body.action : "";
    id = typeof body.id === "number" ? body.id : 0;
    orderId = typeof body.orderId === "string" ? body.orderId : "";
  } catch {
    return json({ error: "That draft could not be updated." }, 400);
  }
  const token = process.env.PRINTFUL_API_TOKEN;
  if (action === "create") {
    const payload = printfulDraftPayload({
      orderId: `pt${randomBytes(8).toString("hex")}`,
      address,
      fileUrl: fileUrl(request, orderId),
    });
    const created = await createUnconfirmedDraft({ token, payload });
    if (created.id !== null && created.status !== "draft") {
      await deleteDraft({ token, id: created.id });
      return json({ error: "The draft was not left open.", created, submitted: false }, 409);
    }
    const read = created.id !== null ? await readDraft({ token, id: created.id }) : null;
    return json({ ok: created.status === "draft", created, read, submitted: false }, created.status === "draft" ? 200 : 502);
  }
  if (action === "delete") {
    if (!id) {
      return json({ error: "That draft could not be updated." }, 400);
    }
    const removed = await deleteDraft({ token, id });
    const after = await readDraft({ token, id });
    return json({ ok: after.httpStatus === 404, removed, after, submitted: false }, 200);
  }
  return json({ error: "That draft could not be updated." }, 400);
}
