import { cookies } from "next/headers";
import type { Env } from "@/lib/download-secret";
import { printedCookieSecret } from "@/lib/printed-test/cookie-secret";
import type { PrintedOrder } from "@/lib/printed-test/order";
import { openOrders, sealOrders } from "@/lib/printed-test/seal";

export { printedCookieSecret } from "@/lib/printed-test/cookie-secret";

const COOKIE = "sheetly_printed_test";

export async function loadPrintedOrders(env: Env = process.env): Promise<PrintedOrder[] | null> {
  const secret = printedCookieSecret(env);
  if (!secret) {
    return null;
  }
  const jar = await cookies();
  const raw = jar.get(COOKIE)?.value;
  if (!raw) {
    return [];
  }
  return openOrders(raw, secret);
}

export async function savePrintedOrders(orders: PrintedOrder[], env: Env = process.env): Promise<boolean> {
  const secret = printedCookieSecret(env);
  if (!secret) {
    return false;
  }
  const jar = await cookies();
  jar.set(COOKIE, sealOrders(orders.slice(-5), secret), {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 2,
  });
  return true;
}

export function upsertOrder(orders: PrintedOrder[], next: PrintedOrder): PrintedOrder[] {
  const rest = orders.filter((order) => order.id !== next.id);
  rest.push(next);
  return rest.slice(-5);
}
