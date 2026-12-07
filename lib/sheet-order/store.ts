import type { SheetOrder, StoredOrder } from "@/lib/sheet-order/record";

export type PutResult = { ok: true; etag: string } | { ok: false; conflict: boolean };

export type OrderStore = {
  get(id: string): Promise<StoredOrder | null>;
  put(order: SheetOrder, etag: string | null): Promise<PutResult>;
  readBytes(pathname: string): Promise<Buffer | null>;
  writeBytes(pathname: string, bytes: Buffer): Promise<boolean>;
  readSeedCount(): Promise<{ count: number; etag: string | null }>;
  writeSeedCount(count: number, etag: string | null): Promise<PutResult>;
};

export function orderJsonPath(id: string): string {
  return `sheet-orders/${id}.json`;
}

export function orderProofPath(id: string): string {
  return `sheet-orders/${id}/proof.jpg`;
}

export function orderSourcePath(id: string): string {
  return `sheet-orders/${id}/source.jpg`;
}
