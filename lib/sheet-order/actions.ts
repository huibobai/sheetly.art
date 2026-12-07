import type { Env } from "@/lib/download-secret";
import { PRINTED_TEST_INBOX, printedOrderHref } from "@/lib/printed-test/email";
import type { PrintedOrder } from "@/lib/printed-test/order";
import { proofObjectPath } from "@/lib/printed-test/proof-file";
import { nextApproved, nextRedo, statusRank, type SheetOrder } from "@/lib/sheet-order/record";
import { orderProofPath, type OrderStore } from "@/lib/sheet-order/store";
import { readSheetToken } from "@/lib/sheet-order/token";

export const SEED_SOURCE_ORDER_ID = "8acdf235-980a-48b2-b9c3-b200003f671e";
export const SEED_CAP = 5;

export type SheetView = {
  status: SheetOrder["status"];
  heading: string;
  note: string;
  proofHref: string | null;
  canApprove: boolean;
  canRedo: boolean;
  redoUsed: boolean;
};

function viewCopy(order: SheetOrder, proofHref: string | null): SheetView {
  if (order.status === "paid") {
    return {
      status: "paid",
      heading: "Payment received",
      note: "We received your payment. The proof is not ready yet.",
      proofHref: null,
      canApprove: false,
      canRedo: false,
      redoUsed: order.redoUsed,
    };
  }
  if (order.status === "proof_ready") {
    return {
      status: "proof_ready",
      heading: "Proof ready",
      note: "Your proof is ready. You can approve it, or use the one free redo and then approve.",
      proofHref,
      canApprove: true,
      canRedo: !order.redoUsed,
      redoUsed: order.redoUsed,
    };
  }
  return {
    status: "in_review",
    heading: "In review",
    note: "You approved the proof. A person will review the sheet. It is not sent to print.",
    proofHref,
    canApprove: false,
    canRedo: false,
    redoUsed: order.redoUsed,
  };
}

export async function loadSheetView(store: OrderStore, token: string, env: Env, nowMs = Date.now()): Promise<{ view: SheetView; token: string } | null> {
  const opened = readSheetToken(token, env, nowMs);
  if (!opened) {
    return null;
  }
  const stored = await store.get(opened.orderId);
  if (!stored || stored.order.linkGeneration !== opened.generation) {
    return null;
  }
  const proofHref = stored.order.proofPath ? `/api/my-sheet/${encodeURIComponent(token)}/proof` : null;
  return { view: viewCopy(stored.order, proofHref), token };
}

async function saveTransition(store: OrderStore, id: string, next: (order: SheetOrder, nowIso: string) => SheetOrder | "already" | null, nowMs: number) {
  const nowIso = new Date(nowMs).toISOString();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const current = await store.get(id);
    if (!current) {
      return { ok: false as const, status: 404 };
    }
    const stepped = next(current.order, nowIso);
    if (stepped === "already") {
      return { ok: true as const, status: 200, changed: false, order: current.order };
    }
    if (!stepped) {
      return { ok: false as const, status: 400 };
    }
    const saved = await store.put(stepped, current.etag);
    if (saved.ok) {
      return { ok: true as const, status: 200, changed: true, order: stepped };
    }
    if (!saved.conflict) {
      return { ok: false as const, status: 503 };
    }
  }
  return { ok: false as const, status: 409 };
}

export async function approveSheet(store: OrderStore, token: string, env: Env, nowMs = Date.now()) {
  const opened = readSheetToken(token, env, nowMs);
  if (!opened) {
    return { ok: false as const, status: 404 };
  }
  return saveTransition(store, opened.orderId, nextApproved, nowMs);
}

export async function redoSheet(store: OrderStore, token: string, env: Env, nowMs = Date.now()) {
  const opened = readSheetToken(token, env, nowMs);
  if (!opened) {
    return { ok: false as const, status: 404 };
  }
  return saveTransition(store, opened.orderId, nextRedo, nowMs);
}

export function sheetLink(env: Env, orderId: string, requestUrl?: string, nowMs = Date.now()): string | null {
  return printedOrderHref(env, orderId, requestUrl, nowMs);
}

export async function persistPrintedSheet(store: OrderStore, order: PrintedOrder, nowMs = Date.now()): Promise<boolean> {
  const existing = await store.get(order.id);
  if (existing && statusRank(existing.order.status) > statusRank(order.status)) {
    return true;
  }
  const next: SheetOrder = {
    id: order.id,
    status: order.status,
    look: order.look,
    linkGeneration: existing?.order.linkGeneration ?? 1,
    proofAttempts: order.proofAttempts,
    redoUsed: order.redoUsed,
    approvedAt: order.approvedAt,
    proofPath: order.proofAttempts > 0 ? (existing?.order.proofPath ?? proofObjectPath(order.id)) : null,
    sourcePath: existing?.order.sourcePath ?? null,
    buyerEmail: PRINTED_TEST_INBOX,
    createdAt: order.createdAt,
    updatedAt: new Date(nowMs).toISOString(),
  };
  const saved = await store.put(next, existing?.etag ?? null);
  console.info("sheet-order saved", { orderId: order.id, ok: saved.ok });
  return saved.ok;
}

export async function seedSheetOrder(input: {
  store: OrderStore;
  env: Env;
  sourceBytes: Buffer | null;
  requestUrl?: string;
  nowMs?: number;
  orderId?: string;
}): Promise<{ status: number; body: { error?: string; orderId?: string; mySheetLink?: string } }> {
  if (!input.sourceBytes || input.sourceBytes.length < 32) {
    return { status: 404, body: { error: "That proof was not kept." } };
  }
  const nowMs = input.nowMs ?? Date.now();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const slot = await input.store.readSeedCount();
    if (slot.count >= SEED_CAP) {
      return { status: 429, body: { error: "The preview seed limit has been reached." } };
    }
    const taken = await input.store.writeSeedCount(slot.count + 1, slot.etag);
    if (!taken.ok && taken.conflict) {
      continue;
    }
    if (!taken.ok) {
      return { status: 503, body: { error: "The test order could not be saved." } };
    }
    const id = input.orderId ?? crypto.randomUUID();
    const proofPath = orderProofPath(id);
    const written = await input.store.writeBytes(proofPath, input.sourceBytes);
    if (!written) {
      return { status: 503, body: { error: "The test order could not be saved." } };
    }
    const order: SheetOrder = {
      id,
      status: "proof_ready",
      look: "photo",
      linkGeneration: 1,
      proofAttempts: 1,
      redoUsed: false,
      approvedAt: null,
      proofPath,
      sourcePath: null,
      buyerEmail: PRINTED_TEST_INBOX,
      createdAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
    };
    const saved = await input.store.put(order, null);
    if (!saved.ok) {
      return { status: 503, body: { error: "The test order could not be saved." } };
    }
    const mySheetLink = sheetLink(input.env, id, input.requestUrl, nowMs);
    if (!mySheetLink) {
      return { status: 503, body: { error: "The test order could not be saved." } };
    }
    console.info("printed-test seed", { orderId: id, ok: true });
    return { status: 200, body: { orderId: id, mySheetLink } };
  }
  return { status: 503, body: { error: "The test order could not be saved." } };
}
