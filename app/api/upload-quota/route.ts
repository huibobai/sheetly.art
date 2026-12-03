import { connection } from "next/server";
import { abuseHeaders, abuseMessage, abuseStatus } from "@/lib/abuse-quota";
import { consumeAbuseQuota } from "@/lib/abuse-guard";

export const preferredRegion = "dub1";

/**
 * One slot per photo the browser is about to store.
 * If the counter cannot be reached, this refuses the upload (the paid path
 * must not be fed while we cannot count). The local preview can still show.
 */
export async function POST(request: Request) {
  await connection();
  const decision = await consumeAbuseQuota("upload", request);
  if (!decision.allowed) {
    return Response.json(
      { error: abuseMessage("upload", decision) },
      { status: abuseStatus(decision), headers: abuseHeaders(decision) },
    );
  }
  return Response.json({ ok: true });
}
