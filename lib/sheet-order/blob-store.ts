import { get, put } from "@vercel/blob";
import type { Env } from "@/lib/download-secret";
import { parseSheetOrder, type SheetOrder } from "@/lib/sheet-order/record";
import { orderJsonPath, type OrderStore, type PutResult } from "@/lib/sheet-order/store";

const SEED_COUNT_PATH = "sheet-orders/_seed-count.json";
const JSON_CAP = 64_000;
const BYTE_CAP = 8_000_000;

function token(env: Env): string {
  return env.BLOB_READ_WRITE_TOKEN?.trim() ?? "";
}

async function readPrivate(pathname: string, blobToken: string): Promise<{ bytes: Buffer; etag: string } | null> {
  const result = await get(pathname, { access: "private", token: blobToken, useCache: false });
  if (!result || result.statusCode !== 200 || !result.stream) {
    return null;
  }
  const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
  return { bytes, etag: result.blob.etag };
}

async function writePrivate(pathname: string, body: Buffer | string, contentType: string, blobToken: string, etag: string | null): Promise<PutResult> {
  const overwrite = etag === "overwrite";
  try {
    const saved = await put(pathname, body, {
      access: "private",
      token: blobToken,
      contentType,
      addRandomSuffix: false,
      allowOverwrite: overwrite || etag !== null,
      cacheControlMaxAge: 60,
      ...(etag && !overwrite ? { ifMatch: etag } : {}),
    });
    return { ok: true, etag: saved.etag };
  } catch (error) {
    const status = error && typeof error === "object" && "status" in error ? Number((error as { status?: number }).status) : 0;
    if (status === 412 || status === 409) {
      return { ok: false, conflict: true };
    }
    console.error("sheet-order write failed", { status });
    return { ok: false, conflict: false };
  }
}

export function blobOrderStore(env: Env): OrderStore | null {
  const blobToken = token(env);
  if (!blobToken) {
    return null;
  }
  return {
    async get(id) {
      const file = await readPrivate(orderJsonPath(id), blobToken);
      if (!file || file.bytes.length > JSON_CAP) {
        return null;
      }
      try {
        const order = parseSheetOrder(JSON.parse(file.bytes.toString("utf8")));
        return order ? { order, etag: file.etag } : null;
      } catch {
        return null;
      }
    },
    async put(order, etag) {
      return writePrivate(orderJsonPath(order.id), JSON.stringify(order), "application/json", blobToken, etag);
    },
    async readBytes(pathname) {
      if (pathname.includes("://")) {
        return null;
      }
      const file = await readPrivate(pathname, blobToken);
      if (!file || file.bytes.length < 32 || file.bytes.length > BYTE_CAP) {
        return null;
      }
      return file.bytes;
    },
    async writeBytes(pathname, bytes) {
      if (pathname.includes("://") || bytes.length > BYTE_CAP) {
        return false;
      }
      const saved = await writePrivate(pathname, bytes, "image/jpeg", blobToken, "overwrite");
      return saved.ok;
    },
    async readSeedCount() {
      const file = await readPrivate(SEED_COUNT_PATH, blobToken);
      if (!file) {
        return { count: 0, etag: null };
      }
      try {
        const parsed = JSON.parse(file.bytes.toString("utf8")) as { count?: unknown };
        const count = typeof parsed.count === "number" && Number.isInteger(parsed.count) && parsed.count >= 0 ? parsed.count : 0;
        return { count, etag: file.etag };
      } catch {
        return { count: 0, etag: file.etag };
      }
    },
    async writeSeedCount(count, etag) {
      return writePrivate(SEED_COUNT_PATH, JSON.stringify({ count }), "application/json", blobToken, etag);
    },
  };
}

export function sheetRecordIsPrivate(order: SheetOrder): boolean {
  return !JSON.stringify(order).includes("://");
}
