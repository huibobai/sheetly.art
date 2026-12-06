import { isFalMediaHost, PRIVATE_UPLOADS_BUCKET } from "@/lib/image-source";
import { createServiceClient, serviceRoleKey } from "@/lib/supabase/service";
import type { Env } from "@/lib/download-secret";

const memory = new Map<string, Buffer>();

export function proofImageHref(orderId: string) {
  return `/api/printed-test/proof-image?order=${encodeURIComponent(orderId)}`;
}

export function proofObjectPath(orderId: string) {
  return `printed-test/${orderId}.jpg`;
}

/** Download a fal CDN image. This does not start a new model call. Other hosts are refused. */
export async function readFalImage(url: string, fetchImpl: typeof fetch = fetch): Promise<Buffer | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || !isFalMediaHost(parsed.hostname)) {
    return null;
  }
  let response: Response;
  try {
    response = await fetchImpl(parsed.toString(), { redirect: "manual" });
  } catch {
    return null;
  }
  if (!response.ok || response.status >= 300) {
    console.info("printed-test proof fetch failed", response.status);
    return null;
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 32 || bytes.length > 8_000_000) {
    return null;
  }
  return bytes;
}

function storageClient(env: Env) {
  if (!serviceRoleKey(env)) {
    return null;
  }
  try {
    return createServiceClient(env);
  } catch {
    return null;
  }
}

/** Keep the jpeg in this process and, when a service key exists, in the existing uploads bucket. */
export async function putProofJpeg(env: Env, orderId: string, bytes: Buffer): Promise<boolean> {
  memory.set(orderId, bytes);
  const client = storageClient(env);
  if (!client) {
    return false;
  }
  const { error } = await client.storage.from(PRIVATE_UPLOADS_BUCKET).upload(proofObjectPath(orderId), bytes, {
    contentType: "image/jpeg",
    upsert: true,
  });
  if (error) {
    console.info("printed-test proof store failed");
    return false;
  }
  return true;
}

export async function readProofJpeg(env: Env, orderId: string): Promise<Buffer | null> {
  const cached = memory.get(orderId);
  if (cached) {
    return cached;
  }
  const client = storageClient(env);
  if (!client) {
    return null;
  }
  const { data, error } = await client.storage.from(PRIVATE_UPLOADS_BUCKET).download(proofObjectPath(orderId));
  if (error || !data) {
    return null;
  }
  const bytes = Buffer.from(await data.arrayBuffer());
  if (bytes.length < 32) {
    return null;
  }
  memory.set(orderId, bytes);
  return bytes;
}
