import { connection } from "next/server";
import { openDownloadContext, guardDownload } from "@/lib/download-context";
import { isPurchaseId, signDownloadToken } from "@/lib/download-secret";
import { DOWNLOADS_UNAVAILABLE, PACK_OFFER_BODY, PACK_OFFER_TITLE } from "@/lib/pack-copy";

export const preferredRegion = "dub1";

function json(body: Record<string, unknown>, status: number) {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function GET(request: Request) {
  await connection();
  const ctx = await openDownloadContext(request);
  if (!ctx.ok) {
    return json({ error: ctx.error }, ctx.status);
  }
  const balance = await ctx.store.balance(ctx.identity, Date.now());
  if (!balance) {
    return json({ error: DOWNLOADS_UNAVAILABLE }, 503);
  }
  return json(balance, 200);
}

export async function POST(request: Request) {
  await connection();
  const blocked = await guardDownload(request);
  if (blocked) {
    return blocked;
  }
  const ctx = await openDownloadContext(request);
  if (!ctx.ok) {
    return json({ error: ctx.error }, ctx.status);
  }

  let sheetRef: string | null = null;
  try {
    const body = (await request.json()) as { sheetId?: unknown };
    if (typeof body.sheetId === "string" && isPurchaseId(body.sheetId)) {
      sheetRef = body.sheetId.toLowerCase();
    }
  } catch {
    sheetRef = null;
  }

  const claim = await ctx.store.claim(ctx.identity, sheetRef, Date.now());
  if (!claim) {
    return json({ error: DOWNLOADS_UNAVAILABLE }, 503);
  }
  if (!claim.allowed) {
    return json(
      {
        code: "paywall",
        error: PACK_OFFER_TITLE,
        offer: PACK_OFFER_BODY,
        freeRemaining: 0,
        packRemaining: 0,
      },
      402,
    );
  }

  const token = signDownloadToken({
    grantId: claim.grantId,
    deviceId: ctx.identity.deviceId,
    secret: ctx.secret,
    nowMs: Date.now(),
  });
  return json(
    {
      token,
      freeRemaining: claim.freeRemaining,
      packRemaining: claim.packRemaining,
    },
    200,
  );
}
