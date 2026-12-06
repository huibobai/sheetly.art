import { createHmac, timingSafeEqual } from "node:crypto";
import type { PrintedOrder } from "@/lib/printed-test/order";

function sign(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

function same(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function sealOrders(orders: PrintedOrder[], secret: string): string {
  const body = Buffer.from(JSON.stringify(orders), "utf8").toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

export function openOrders(token: string, secret: string): PrintedOrder[] | null {
  const split = token.split(".");
  if (split.length !== 2) {
    return null;
  }
  const [body, mac] = split;
  if (!body || !mac || !same(sign(body, secret), mac)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as unknown;
    if (!Array.isArray(parsed)) {
      return null;
    }
    return parsed as PrintedOrder[];
  } catch {
    return null;
  }
}
