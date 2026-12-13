import { randomUUID } from "node:crypto";
import type { UsAddress } from "@/lib/printed-test/address";
import { PRINTED_TEST_TAG } from "@/lib/printed-test/spec";
import { isStickerStyle } from "@/lib/sticker-styles";

export type PrintedStatus = "awaiting_payment" | "paid" | "proof_ready" | "in_review" | "shipped";

export type PrintedOrder = {
  id: string;
  testTag: typeof PRINTED_TEST_TAG;
  status: PrintedStatus;
  look: string;
  address: UsAddress;
  paypalOrderId: string | null;
  paypalCaptureId: string | null;
  proofAttempts: number;
  redoUsed: boolean;
  proofUrl: string | null;
  approvedAt: string | null;
  createdAt: string;
};

export function isPrintedLook(value: string): boolean {
  return value === "photo" || isStickerStyle(value);
}

export function createPrintedOrder(input: { look: string; address: UsAddress; now?: Date }): PrintedOrder {
  return {
    id: randomUUID(),
    testTag: PRINTED_TEST_TAG,
    status: "awaiting_payment",
    look: input.look,
    address: input.address,
    paypalOrderId: null,
    paypalCaptureId: null,
    proofAttempts: 0,
    redoUsed: false,
    proofUrl: null,
    approvedAt: null,
    createdAt: (input.now ?? new Date()).toISOString(),
  };
}

/** A verified capture marks the order paid. The same capture again is a replay and does not call the model. */
export function markPaid(
  order: PrintedOrder,
  input: { paypalOrderId: string; captureId: string },
): { order: PrintedOrder; replay: boolean } | null {
  if (order.paypalCaptureId && order.paypalCaptureId === input.captureId && order.paypalOrderId === input.paypalOrderId) {
    return { order, replay: true };
  }
  if (order.status !== "awaiting_payment" || order.paypalCaptureId) {
    return null;
  }
  if (order.paypalOrderId && order.paypalOrderId !== input.paypalOrderId) {
    return null;
  }
  return {
    replay: false,
    order: {
      ...order,
      status: "paid",
      paypalOrderId: input.paypalOrderId,
      paypalCaptureId: input.captureId,
    },
  };
}

export function proofStep(order: PrintedOrder, action: "generate" | "redo"): "generate" | "redo" | null {
  if (!order.paypalCaptureId || order.status === "awaiting_payment" || order.status === "in_review") {
    return null;
  }
  if (action === "generate" && order.status === "paid" && order.proofAttempts === 0) {
    return "generate";
  }
  if (action === "redo" && order.status === "proof_ready" && !order.redoUsed && order.proofAttempts === 1) {
    return "redo";
  }
  return null;
}

export function markProofReady(order: PrintedOrder, input: { proofUrl: string | null; redo: boolean }): PrintedOrder {
  return {
    ...order,
    status: "proof_ready",
    proofAttempts: order.proofAttempts + 1,
    redoUsed: order.redoUsed || input.redo,
    proofUrl: input.proofUrl,
  };
}

/** Approval parks the order for a person. It never submits the sheet for fulfilment. */
export function approveForReview(order: PrintedOrder, now: Date = new Date()): PrintedOrder | null {
  if (order.status !== "proof_ready") {
    return null;
  }
  return {
    ...order,
    status: "in_review",
    approvedAt: now.toISOString(),
  };
}

export function maySubmitForFulfilment(): false {
  return false;
}
