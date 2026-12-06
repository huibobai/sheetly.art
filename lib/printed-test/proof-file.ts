import { put, get, del } from "@vercel/blob";
import { isFalMediaHost, PRIVATE_UPLOADS_BUCKET } from "@/lib/image-source";
import type { Env } from "@/lib/download-secret";
import { printedDatabaseBlocked } from "@/lib/printed-test/gate";
import { createServiceClient, serviceRoleKey } from "@/lib/supabase/service";

const memory = new Map<string, Buffer>();

/** One public JPEG. The test route refuses every other address, and it never calls a model. */
export const PUBLIC_TEST_IMAGE_URL = "https://fastly.picsum.photos/id/40/320/240.jpg?hmac=0Mn4HN84OyOpnV4Fsu65oltDDjz9nZdNE5nKZMJXrM8";

export type ProofStoreReport = {
  ok: boolean;
  supabase: "ok" | "blocked" | "unset" | "failed";
  blob: "ok" | "unset" | "failed" | "skipped";
  detail: string;
};

export function proofImageHref(orderId: string) {
  return `/api/printed-test/proof-image?order=${encodeURIComponent(orderId)}`;
}

export function proofObjectPath(orderId: string) {
  return `printed-test/${orderId}.jpg`;
}

export function publicTestImageAllowed(env: Env, url: string): boolean {
  if (env.VERCEL_ENV === "production" || env.NODE_ENV === "production") {
    return false;
  }
  if (env.SHEETLY_PRINTED_TEST?.trim() !== "1") {
    return false;
  }
  return url === PUBLIC_TEST_IMAGE_URL;
}

function safeDetail(message: string): string {
  return message
    .replace(/bearer\s+\S+/gi, "bearer redacted")
    .replace(/eyJ[\w-]{8,}/g, "redacted")
    .replace(/vercel_blob_rw_[\w]+/g, "redacted")
    .slice(0, 160);
}

function storageClient(env: Env) {
  if (printedDatabaseBlocked(env.NEXT_PUBLIC_SUPABASE_URL)) {
    return null;
  }
  if (!serviceRoleKey(env)) {
    return null;
  }
  try {
    return createServiceClient(env);
  } catch {
    return null;
  }
}

function blobToken(env: Env): string {
  return env.BLOB_READ_WRITE_TOKEN?.trim() ?? "";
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
    console.info("printed-test proof download", { ok: false, status: response.status });
    return null;
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 32 || bytes.length > 8_000_000) {
    console.info("printed-test proof download", { ok: false, bytes: bytes.length });
    return null;
  }
  return bytes;
}

/** Download the one allowlisted public JPEG. Redirects and other hosts are refused. */
export async function readPublicTestImage(env: Env, url: string, fetchImpl: typeof fetch = fetch): Promise<Buffer | null> {
  if (!publicTestImageAllowed(env, url)) {
    return null;
  }
  let response: Response;
  try {
    response = await fetchImpl(url, {
      redirect: "manual",
      headers: { accept: "image/jpeg", "user-agent": "SheetlyPrintedTest/1.0" },
    });
  } catch (error) {
    console.info("printed-test proof download", { ok: false, detail: safeDetail(error instanceof Error ? error.message : "fetch failed") });
    return null;
  }
  if (response.status !== 200) {
    console.info("printed-test proof download", { ok: false, status: response.status });
    return null;
  }
  const type = response.headers.get("content-type") ?? "";
  if (!type.toLowerCase().includes("image/jpeg")) {
    console.info("printed-test proof download", { ok: false, detail: "content-type was not image/jpeg" });
    return null;
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 32 || bytes.length > 2_000_000) {
    console.info("printed-test proof download", { ok: false, bytes: bytes.length });
    return null;
  }
  return bytes;
}

/** Keep the jpeg in this process and in the preview blob. The blocked databases are not written. */
export async function putProofJpeg(env: Env, orderId: string, bytes: Buffer): Promise<ProofStoreReport> {
  memory.set(orderId, bytes);
  const report: ProofStoreReport = { ok: false, supabase: "unset", blob: "unset", detail: "" };
  if (printedDatabaseBlocked(env.NEXT_PUBLIC_SUPABASE_URL)) {
    report.supabase = "blocked";
    report.detail = "uploads bucket skipped: preview database is blocked";
  } else if (!serviceRoleKey(env)) {
    report.supabase = "unset";
    report.detail = "SUPABASE_SECRET_KEY unset";
  } else {
    const client = storageClient(env);
    if (!client) {
      report.supabase = "unset";
      report.detail = "SUPABASE_SECRET_KEY unset";
    } else {
      const { error } = await client.storage.from(PRIVATE_UPLOADS_BUCKET).upload(proofObjectPath(orderId), bytes, {
        contentType: "image/jpeg",
        upsert: true,
      });
      if (error) {
        report.supabase = "failed";
        report.detail = safeDetail(error.message || "upload failed");
      } else {
        report.supabase = "ok";
        report.ok = true;
        report.blob = "skipped";
      }
    }
  }
  if (!report.ok) {
    const token = blobToken(env);
    if (!token) {
      report.blob = "unset";
      report.detail = report.detail || "BLOB_READ_WRITE_TOKEN unset";
    } else {
      try {
        await put(proofObjectPath(orderId), bytes, {
          access: "private",
          token,
          contentType: "image/jpeg",
          addRandomSuffix: false,
          allowOverwrite: true,
        });
        report.blob = "ok";
        report.ok = true;
      } catch (error) {
        report.blob = "failed";
        report.detail = safeDetail(error instanceof Error ? error.message : "blob upload failed");
      }
    }
  }
  console.info("printed-test proof bucket", { orderId, ok: report.ok, supabase: report.supabase, blob: report.blob, detail: report.detail });
  return report;
}

export async function readProofJpeg(env: Env, orderId: string): Promise<Buffer | null> {
  const cached = memory.get(orderId);
  if (cached) {
    return cached;
  }
  if (!printedDatabaseBlocked(env.NEXT_PUBLIC_SUPABASE_URL)) {
    const client = storageClient(env);
    if (client) {
      const { data, error } = await client.storage.from(PRIVATE_UPLOADS_BUCKET).download(proofObjectPath(orderId));
      if (!error && data) {
        const bytes = Buffer.from(await data.arrayBuffer());
        if (bytes.length >= 32) {
          memory.set(orderId, bytes);
          return bytes;
        }
      }
    }
  }
  const token = blobToken(env);
  if (!token) {
    return null;
  }
  try {
    const result = await get(proofObjectPath(orderId), { access: "private", token, useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) {
      return null;
    }
    const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
    if (bytes.length < 32) {
      return null;
    }
    memory.set(orderId, bytes);
    return bytes;
  } catch {
    return null;
  }
}

export async function deleteProofObject(env: Env, orderId: string): Promise<{ blob: boolean; supabase: boolean }> {
  memory.delete(orderId);
  const removed = { blob: false, supabase: false };
  const token = blobToken(env);
  if (token) {
    try {
      await del(proofObjectPath(orderId), { token });
      removed.blob = true;
    } catch {
      removed.blob = false;
    }
  }
  if (!printedDatabaseBlocked(env.NEXT_PUBLIC_SUPABASE_URL)) {
    const client = storageClient(env);
    if (client) {
      const { error } = await client.storage.from(PRIVATE_UPLOADS_BUCKET).remove([proofObjectPath(orderId)]);
      removed.supabase = !error;
    }
  }
  console.info("printed-test proof delete", { orderId, blob: removed.blob, supabase: removed.supabase });
  return removed;
}
