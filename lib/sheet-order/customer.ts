import type { Env } from "@/lib/download-secret";
import { markPaid, type PrintedOrder } from "@/lib/printed-test/order";
import { PRINTED_TEST_TAG } from "@/lib/printed-test/spec";
import type { UsAddress } from "@/lib/printed-test/address";
import { blobOrderStore } from "@/lib/sheet-order/blob-store";
import { persistPrintedSheet } from "@/lib/sheet-order/actions";
import type { SheetOrder } from "@/lib/sheet-order/record";
import type { OrderStore } from "@/lib/sheet-order/store";

const BLANK_ADDRESS: UsAddress = {
  fullName: "",
  line1: "",
  line2: "",
  city: "",
  state: "",
  postalCode: "",
  country: "US",
};

export function printedFromSheet(order: SheetOrder): PrintedOrder {
  return {
    id: order.id,
    testTag: PRINTED_TEST_TAG,
    status: order.status,
    look: order.look,
    address: order.ship ?? BLANK_ADDRESS,
    paypalOrderId: order.paypalOrderId ?? null,
    paypalCaptureId: order.paypalCaptureId ?? null,
    proofAttempts: order.proofAttempts,
    redoUsed: order.redoUsed,
    proofUrl: order.proofAttempts > 0 ? `/api/printed-test/proof-image?order=${encodeURIComponent(order.id)}` : null,
    approvedAt: order.approvedAt,
    createdAt: order.createdAt,
  };
}

export async function findPrintedOrder(
  env: Env,
  orderId: string,
  cookieOrders: PrintedOrder[] | null,
): Promise<{ order: PrintedOrder | null; store: OrderStore | null; cookieOrders: PrintedOrder[] | null }> {
  const store = blobOrderStore(env);
  const fromCookie = cookieOrders?.find((item) => item.id === orderId) ?? null;
  if (fromCookie) {
    return { order: fromCookie, store, cookieOrders };
  }
  if (!store || !orderId) {
    return { order: null, store, cookieOrders };
  }
  const stored = await store.get(orderId);
  if (!stored) {
    return { order: null, store, cookieOrders };
  }
  return { order: printedFromSheet(stored.order), store, cookieOrders: cookieOrders ?? [] };
}

/** The order is kept when the store or the cookie accepted it. Production can save with no cookie. */
export function orderWasKept(input: { cookie: boolean; store: boolean }): boolean {
  return input.cookie || input.store;
}

/**
 * The signed sheet link and the print file read the order-store proof.
 * A legacy jpeg does not stand in for that write.
 */
export function proofPictureKept(input: { store: boolean; blobWritten: boolean; legacyOk: boolean }): boolean {
  if (input.store) {
    return input.blobWritten;
  }
  return input.legacyOk;
}

export async function settleStoredCapture(
  store: OrderStore,
  input: { orderId: string; paypalOrderId: string; captureId: string },
): Promise<"saved" | "missing" | "rejected" | "failed"> {
  const current = await store.get(input.orderId);
  if (!current) {
    return "missing";
  }
  const paid = markPaid(printedFromSheet(current.order), {
    paypalOrderId: input.paypalOrderId,
    captureId: input.captureId,
  });
  if (!paid) {
    return "rejected";
  }
  const saved = await persistPrintedSheet(store, paid.order);
  return saved ? "saved" : "failed";
}
