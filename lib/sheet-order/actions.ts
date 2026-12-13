import type { Env } from "@/lib/download-secret";
import { PRINTED_TEST_INBOX, printedOrderHref } from "@/lib/printed-test/email";
import type { PrintedOrder } from "@/lib/printed-test/order";
import { readFalImage } from "@/lib/printed-test/proof-file";
import { readAiCalls, runStyledProof, writeAiCalls, type ProofRunner } from "@/lib/printed-test/proof";
import { sheetOfferLine, sheetOrderIdLine, SHEET_OFFER } from "@/lib/printed-test/offer";
import { nextApproved, nextRedo, offerOf, statusRank, type SheetOrder } from "@/lib/sheet-order/record";
import { orderProofPath, orderSourcePath, type OrderStore } from "@/lib/sheet-order/store";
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
  orderLine: string;
  offerLine: string;
};

function viewCopy(order: SheetOrder, proofHref: string | null): SheetView {
  const shared = {
    proofHref,
    redoUsed: order.redoUsed,
    orderLine: sheetOrderIdLine(order.id),
    offerLine: sheetOfferLine(offerOf(order)),
  };
  if (order.status === "paid") {
    return {
      ...shared,
      status: "paid",
      heading: "Payment received",
      note: "We received your payment. The proof is not ready yet.",
      proofHref: null,
      canApprove: false,
      canRedo: false,
    };
  }
  if (order.status === "proof_ready") {
    return {
      ...shared,
      status: "proof_ready",
      heading: "Proof ready",
      note: "Your proof is ready. You can approve it, or use the one free redo and then approve.",
      canApprove: true,
      canRedo: !order.redoUsed,
    };
  }
  if (order.status === "shipped") {
    return {
      ...shared,
      status: "shipped",
      heading: "Shipped",
      note: "The printed sheet has shipped.",
      canApprove: false,
      canRedo: false,
    };
  }
  return {
    ...shared,
    status: "in_review",
    heading: "In review",
    note: "You approved the proof. A person will review the sheet. It is not sent to print.",
    canApprove: false,
    canRedo: false,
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

export async function redoSheet(
  store: OrderStore,
  token: string,
  env: Env,
  nowMs = Date.now(),
  hooks?: { runner?: ProofRunner; readImage?: (url: string) => Promise<Buffer | null> },
) {
  const opened = readSheetToken(token, env, nowMs);
  if (!opened) {
    return { ok: false as const, status: 404 };
  }
  const current = await store.get(opened.orderId);
  if (!current) {
    return { ok: false as const, status: 404 };
  }
  if (current.order.redoUsed) {
    return { ok: true as const, status: 200, changed: false, order: current.order };
  }
  if (current.order.status !== "proof_ready" || current.order.proofAttempts !== 1 || !current.order.proofPath || !current.order.sourcePath) {
    return { ok: false as const, status: 400 };
  }
  const source = await store.readBytes(current.order.sourcePath);
  if (!source) {
    return { ok: false as const, status: 503 };
  }
  let bytes: Buffer | null = null;
  if (current.order.look === "photo") {
    bytes = source;
  } else {
    const proof = await runStyledProof({
      env,
      look: current.order.look,
      bytes: source,
      usedCalls: readAiCalls(),
      runner: hooks?.runner,
    });
    if (!proof.ok) {
      if (proof.reason !== "cap" && proof.reason !== "photo" && proof.reason !== "unavailable") {
        writeAiCalls(proof.calls);
      }
      return { ok: false as const, status: proof.reason === "cap" ? 429 : 503 };
    }
    writeAiCalls(proof.calls);
    const readImage = hooks?.readImage ?? readFalImage;
    bytes = await readImage(proof.url);
  }
  if (!bytes) {
    return { ok: false as const, status: 502 };
  }
  const written = await store.writeBytes(current.order.proofPath, bytes);
  const kept = written ? await store.readBytes(current.order.proofPath) : null;
  if (!kept || kept.length < 32) {
    return { ok: false as const, status: 503 };
  }
  return saveTransition(store, opened.orderId, nextRedo, nowMs);
}

export function sheetLink(env: Env, orderId: string, requestUrl?: string, nowMs = Date.now()): string | null {
  return printedOrderHref(env, orderId, requestUrl, nowMs);
}

export async function persistPrintedSheet(
  store: OrderStore,
  order: PrintedOrder,
  options?: { nowMs?: number; sourcePath?: string | null; email?: string | null; ship?: SheetOrder["ship"] },
): Promise<boolean> {
  const nowMs = options?.nowMs ?? Date.now();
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
    draftOpenedAt: existing?.order.draftOpenedAt ?? null,
    reviewedAt: existing?.order.reviewedAt ?? null,
    shippedAt: existing?.order.shippedAt ?? null,
    proofPath: order.proofAttempts > 0 ? (existing?.order.proofPath ?? orderProofPath(order.id)) : null,
    sourcePath: options?.sourcePath ?? existing?.order.sourcePath ?? null,
    item: existing?.order.item ?? SHEET_OFFER.item,
    priceUsd: existing?.order.priceUsd ?? SHEET_OFFER.priceUsd,
    country: existing?.order.country ?? SHEET_OFFER.country,
    buyerEmail: options?.email ?? existing?.order.buyerEmail ?? null,
    ship: options?.ship ?? existing?.order.ship ?? null,
    paypalOrderId: order.paypalOrderId ?? existing?.order.paypalOrderId ?? null,
    paypalCaptureId: order.paypalCaptureId ?? existing?.order.paypalCaptureId ?? null,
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
    const sourcePath = orderSourcePath(id);
    const proofWritten = await input.store.writeBytes(proofPath, input.sourceBytes);
    const sourceWritten = await input.store.writeBytes(sourcePath, input.sourceBytes);
    if (!proofWritten || !sourceWritten) {
      return { status: 503, body: { error: "The test order could not be saved." } };
    }
    const order: SheetOrder = {
      id,
      status: "proof_ready",
      look: "cartoon",
      linkGeneration: 1,
      proofAttempts: 1,
      redoUsed: false,
      approvedAt: null,
      draftOpenedAt: null,
      reviewedAt: null,
      shippedAt: null,
      proofPath,
      sourcePath,
      item: SHEET_OFFER.item,
      priceUsd: SHEET_OFFER.priceUsd,
      country: SHEET_OFFER.country,
      buyerEmail: PRINTED_TEST_INBOX,
      ship: null,
      paypalOrderId: null,
      paypalCaptureId: null,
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
