import { orderJsonPath } from "@/lib/sheet-order/store";
import { parseSheetOrder, type SheetOrder, type StoredOrder } from "@/lib/sheet-order/record";
import type { OrderStore, PutResult } from "@/lib/sheet-order/store";

export function memoryOrderStore(): OrderStore {
  const orders = new Map<string, StoredOrder>();
  const files = new Map<string, Buffer>();
  let seeds: { count: number; etag: string | null } = { count: 0, etag: null };

  return {
    async get(id) {
      return orders.get(id) ?? null;
    },
    async put(order, etag) {
      const current = orders.get(order.id) ?? null;
      if ((current?.etag ?? null) !== etag) {
        return { ok: false, conflict: true };
      }
      const next = String((current ? Number(current.etag) : 0) + 1);
      orders.set(order.id, { order, etag: next });
      files.set(orderJsonPath(order.id), Buffer.from(JSON.stringify(order)));
      return { ok: true, etag: next };
    },
    async readBytes(pathname) {
      return files.get(pathname) ?? null;
    },
    async writeBytes(pathname, bytes) {
      if (pathname.includes("://")) {
        return false;
      }
      files.set(pathname, Buffer.from(bytes));
      return true;
    },
    async readSeedCount() {
      return seeds;
    },
    async writeSeedCount(count, etag) {
      if (seeds.etag !== etag) {
        return { ok: false, conflict: true };
      }
      const next = String((etag === null ? 0 : Number(etag)) + 1);
      seeds = { count, etag: next };
      return { ok: true, etag: next } satisfies PutResult;
    },
  };
}

export function storedFromJson(raw: string, etag: string): StoredOrder | null {
  try {
    const order = parseSheetOrder(JSON.parse(raw));
    return order ? { order, etag } : null;
  } catch {
    return null;
  }
}

export function orderHasPublicUrl(order: SheetOrder): boolean {
  const text = JSON.stringify(order);
  return text.includes("://") || text.includes("blob.vercel-storage.com");
}
