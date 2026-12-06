import { cookies } from "next/headers";
import { connection } from "next/server";
import { abuseHeaders, abuseMessage, abuseStatus } from "@/lib/abuse-quota";
import { consumeAbuseQuota } from "@/lib/abuse-guard";
import { DEVICE_COOKIE } from "@/lib/download-policy";
import { downloadSigningSecret, fullResDecision, isDeviceId } from "@/lib/download-secret";
import { classifyProxyImageUrl } from "@/lib/image-source";
import { downscalePreview } from "@/lib/preview-image";
import { BodyTooLargeError, readBodyWithLimit } from "@/lib/read-limited";
import { createClient } from "@/lib/supabase/server";
import { supabaseUrl } from "@/lib/supabase/env";

const MAX_BYTES = 20 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 15_000;

// Dublin, next to Supabase. Next.js 16 still forwards this export and warns that it is deprecated.
// vercel.json also sets this route's region, which is what Vercel uses for Node.js functions.
export const preferredRegion = "dub1";

function imageResponse(bytes: Uint8Array | ArrayBuffer, contentType: string, cacheControl: string) {
  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": contentType,
      "Cache-Control": cacheControl,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function releaseImage(bytes: Uint8Array, contentType: string, fullRes: boolean) {
  if (fullRes) {
    return imageResponse(bytes, contentType, "private, no-store");
  }
  const preview = await downscalePreview(bytes);
  if (!preview) {
    return Response.json({ error: "We couldn't load that image just now. Please try again later." }, { status: 503 });
  }
  return imageResponse(preview === bytes ? bytes : preview, preview === bytes ? contentType : "image/png", "private, max-age=3600");
}

/** Print-resolution bytes require a short-lived token bound to the device cookie. */
async function artworkAccess(request: Request): Promise<"full" | "preview" | Response> {
  const token = new URL(request.url).searchParams.get("dl");
  const jar = await cookies();
  const device = jar.get(DEVICE_COOKIE)?.value;
  const decision = fullResDecision({
    token,
    deviceId: isDeviceId(device) ? device : null,
    secret: downloadSigningSecret(process.env),
    nowMs: Date.now(),
  });
  if (decision === "denied") {
    return Response.json({ error: "That download expired. Please try the button again." }, { status: 401 });
  }
  if (decision === "unavailable") {
    return Response.json({ error: "Downloads aren't available right now. Please try again later." }, { status: 503 });
  }
  return decision;
}

function baseContentType(value: string | null | undefined) {
  return (value ?? "").split(";")[0].trim().toLowerCase();
}

/**
 * Same-origin image loader for the sheet canvas (avoids CORS taint) and for private uploads.
 * Any session can call it, including an anonymous guest. Private objects are still
 * downloaded with that session, so storage policies only allow the owner's folder.
 * Preview responses are scaled down. A print-resolution response needs a download token.
 */
export async function GET(request: Request) {
  await connection();

  const access = await artworkAccess(request);
  if (access instanceof Response) {
    return access;
  }
  const fullRes = access === "full";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return Response.json({ error: "We couldn't load that image. Please try again." }, { status: 401 });
  }

  const imageUrl = new URL(request.url).searchParams.get("url");
  if (!imageUrl) {
    return Response.json({ error: "Missing image URL." }, { status: 400 });
  }

  const source = classifyProxyImageUrl(imageUrl, supabaseUrl());
  if (!source) {
    return Response.json({ error: "This image cannot be added to a sheet." }, { status: 400 });
  }

  const decision = await consumeAbuseQuota("sheet", request);
  if (!decision.allowed) {
    return Response.json(
      { error: abuseMessage("sheet", decision) },
      { status: abuseStatus(decision), headers: abuseHeaders(decision) },
    );
  }

  // Private uploads: download with the caller's session, so the storage policy only allows their own folder.
  if (source.kind === "private") {
    const { data, error } = await supabase.storage.from(source.bucket).download(source.path);
    if (error || !data) {
      return Response.json({ error: "Could not load the sticker image." }, { status: 404 });
    }
    const contentType = baseContentType(data.type);
    if (!contentType.startsWith("image/")) {
      return Response.json({ error: "Could not load the sticker image." }, { status: 415 });
    }
    if (data.size > MAX_BYTES) {
      return Response.json({ error: "That image is too large for a sheet." }, { status: 413 });
    }
    return releaseImage(new Uint8Array(await data.arrayBuffer()), contentType, fullRes);
  }

  // Legacy public uploads (rebuilt from our own base URL) and fal CDN results.
  const target =
    source.kind === "legacy-public"
      ? supabase.storage.from(source.bucket).getPublicUrl(source.path).data.publicUrl
      : source.url.toString();

  try {
    const upstream = await fetch(target, {
      redirect: "manual", // never follow redirects to hosts we did not check
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: "no-store",
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      await upstream.body?.cancel().catch(() => undefined);
      console.error("sheet-image: upstream redirect refused", new URL(target).hostname, upstream.status);
      return Response.json({ error: "Could not load the sticker image." }, { status: 502 });
    }
    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => undefined);
      return Response.json({ error: "Could not load the sticker image." }, { status: 502 });
    }

    const contentType = baseContentType(upstream.headers.get("content-type"));
    if (!contentType.startsWith("image/") || contentType === "image/svg+xml") {
      await upstream.body?.cancel().catch(() => undefined);
      return Response.json({ error: "Could not load the sticker image." }, { status: 415 });
    }

    const bytes = await readBodyWithLimit(upstream.body, MAX_BYTES, upstream.headers.get("content-length"));
    return releaseImage(bytes, contentType, fullRes);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return Response.json({ error: "That image is too large for a sheet." }, { status: 413 });
    }
    return Response.json({ error: "Could not load the sticker image." }, { status: 502 });
  }
}
