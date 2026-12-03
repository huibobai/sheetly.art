import { fal } from "@fal-ai/client";
import { connection } from "next/server";
import { abuseHeaders, abuseMessage, abuseStatus } from "@/lib/abuse-quota";
import { consumeAbuseQuota } from "@/lib/abuse-guard";
import { BLOCKLIST_MESSAGE, blockedTermIn, rejectionForGenerateBody } from "@/lib/content-blocklist";
import { NSFW_BLOCKED_MESSAGE, outputHasNsfwConcepts } from "@/lib/generate-screening";
import { generateSourceFor, isFalMediaHost, type StorageRef } from "@/lib/image-source";
import { isStickerStyle, STYLE_PROMPTS } from "@/lib/sticker-styles";
import { createClient } from "@/lib/supabase/server";
import { supabaseUrl } from "@/lib/supabase/env";

export const maxDuration = 60;

// Dublin, next to Supabase. Next.js 16 still forwards this export and warns that it is deprecated.
// vercel.json also sets this route's region, which is what Vercel uses for Node.js functions.
export const preferredRegion = "dub1";

/** fal fetches the photo through this signed URL, so it only needs to live for one generation. */
const SIGNED_URL_SECONDS = 600;

const GENERIC_ERROR = "We couldn't style this photo. Please try again.";
const UNAVAILABLE_ERROR = "AI styles aren't available right now. Please try again later, or use the Photo style.";

type GenerateBody = {
  imageUrl?: unknown;
  style?: unknown;
};

function json(body: Record<string, unknown>, status: number, headers?: Record<string, string>) {
  return Response.json(body, { status, headers });
}

function isFalOutputUrl(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" && isFalMediaHost(url.hostname);
  } catch {
    return false;
  }
}

async function urlForFal(
  supabase: Awaited<ReturnType<typeof createClient>>,
  source: StorageRef,
): Promise<string | null> {
  if (source.kind === "legacy-public") {
    // Uploaded before PR1 to the public bucket; the object is already publicly readable.
    return supabase.storage.from(source.bucket).getPublicUrl(source.path).data.publicUrl;
  }
  // Signed with the caller's session, so the storage policy also checks ownership.
  const { data, error } = await supabase.storage.from(source.bucket).createSignedUrl(source.path, SIGNED_URL_SECONDS);
  if (error || !data?.signedUrl) {
    console.error("generate: could not sign upload", error?.message);
    return null;
  }
  return data.signedUrl;
}

export async function POST(request: Request) {
  await connection();

  // A session is still required so the private upload can be signed for this caller.
  // The browser opens an anonymous session on its own. This is not a sign-in wall:
  // there is no account step, and a missing session is asked to retry once.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return json({ error: "We couldn't style this photo. Please try again.", code: "auth_required" }, 401);
  }

  let body: GenerateBody;
  try {
    body = (await request.json()) as GenerateBody;
  } catch {
    return json({ error: "Pick an uploaded photo and a sticker style." }, 400);
  }

  // Rights and the name blocklist are ordinary validation. They do not use a quota slot
  // and they do not call fal. A safety block later is different: quota is already taken.
  const rejection = rejectionForGenerateBody(body);
  if (rejection) {
    return json({ error: rejection.error }, rejection.status);
  }

  const imageUrl = typeof body.imageUrl === "string" ? body.imageUrl.trim() : "";
  const style = typeof body.style === "string" ? body.style : "";

  // 2. Only this project's storage: the caller's own private upload, or a legacy public upload.
  const source = imageUrl ? generateSourceFor(imageUrl, supabaseUrl(), user.id) : null;
  if (!source || !isStickerStyle(style)) {
    return json({ error: "Pick an uploaded photo and a sticker style." }, 400);
  }

  // Preset text is ours, not the visitor's. Still refuse it if a future preset names a brand.
  if (blockedTermIn(STYLE_PROMPTS[style])) {
    console.error("generate: style prompt is on the blocklist", style);
    return json({ error: BLOCKLIST_MESSAGE }, 400);
  }

  const falKey = process.env.FAL_KEY;
  if (!falKey) {
    console.error("generate: FAL_KEY is not set");
    return json({ error: UNAVAILABLE_ERROR }, 503);
  }

  // Sign the upload before taking a quota slot, so a missing photo does not count.
  const falImageUrl = await urlForFal(supabase, source);
  if (!falImageUrl) {
    return json({ error: "We can't find that photo. Remove it and add it again." }, 400);
  }

  // Per-IP hour, per-IP day, and a global day cap. If the counter is down, stop.
  // Nothing below this line runs unless the slot was counted.
  const decision = await consumeAbuseQuota("generate", request);
  if (!decision.allowed) {
    return json(
      { error: abuseMessage("generate", decision), code: decision.reason === "unavailable" ? "unavailable" : "rate_limited" },
      abuseStatus(decision),
      abuseHeaders(decision),
    );
  }

  fal.config({ credentials: falKey });

  try {
    const result = await fal.subscribe("fal-ai/flux-pro/kontext", {
      input: {
        prompt: STYLE_PROMPTS[style],
        image_url: falImageUrl,
        num_images: 1,
        output_format: "png",
        enhance_prompt: false,
        guidance_scale: 4,
        // Leave the model's default safety level in place. Do not pass a more permissive setting.
      },
      // Do not keep inputs/outputs in fal's request history (default is 90 days).
      // https://fal.ai/docs/documentation/model-apis/media-expiration
      // X-Fal-Object-Lifecycle-Preference is intentionally NOT set yet: saved sheets still point at the
      // fal CDN URL, so a short expiry would break them. Set it once results are copied to our own bucket.
      headers: { "X-Fal-Store-IO": "0" },
      // Poll the queue every 200 ms instead of the client default of 500 ms, so a finished
      // image is picked up sooner (about 150 ms saved on average, same model and inputs).
      pollInterval: 200,
    });

    const data: unknown = result.data;
    // Quota was consumed above, before this check. A safety block still counts
    // toward the quota so a flagged picture cannot be retried for free.
    // The URL is not returned and is not written to the database.
    if (outputHasNsfwConcepts(data)) {
      console.error("generate: dropped fal output flagged has_nsfw_concepts");
      return json({ error: NSFW_BLOCKED_MESSAGE }, 422);
    }

    const generatedUrl =
      data && typeof data === "object" && Array.isArray((data as { images?: unknown }).images)
        ? (data as { images: { url?: unknown }[] }).images[0]?.url
        : undefined;
    if (!isFalOutputUrl(generatedUrl)) {
      console.error("generate: fal returned no image or an unexpected host");
      return json({ error: GENERIC_ERROR }, 502);
    }

    return json({ imageUrl: generatedUrl }, 200);
  } catch (error) {
    // Log the provider detail on the server only; users get a neutral message.
    const status = error && typeof error === "object" && "status" in error ? (error as { status?: unknown }).status : undefined;
    const detail =
      error && typeof error === "object" && "body" in error
        ? (error as { body?: { detail?: unknown } }).body?.detail
        : undefined;
    console.error("generate: fal request failed", { status, detail });

    if (typeof detail === "string" && /exhausted balance|insufficient|billing/i.test(detail)) {
      return json({ error: UNAVAILABLE_ERROR }, 503);
    }
    return json({ error: GENERIC_ERROR }, 502);
  }
}
