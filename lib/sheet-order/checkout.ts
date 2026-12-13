import { parseUsAddress } from "@/lib/printed-test/address";
import { isPrintedLook } from "@/lib/printed-test/order";
import type { UsAddress } from "@/lib/printed-test/address";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type OrderSheetInput = {
  email: string;
  look: string;
  address: UsAddress;
};

/** Customer checkout fields. Payment is a later step and is not started here. */
export function parseOrderSheetBody(body: unknown): OrderSheetInput | null {
  if (!body || typeof body !== "object") {
    return null;
  }
  const record = body as { email?: unknown; look?: unknown; address?: unknown };
  const email = typeof record.email === "string" ? record.email.trim().toLowerCase() : "";
  const look = typeof record.look === "string" ? record.look : "";
  const address = record.address && typeof record.address === "object" ? parseUsAddress(record.address) : { ok: false as const };
  if (!EMAIL.test(email) || !isPrintedLook(look) || !address.ok) {
    return null;
  }
  return { email, look, address: address.address };
}
