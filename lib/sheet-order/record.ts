import { SHEET_OFFER, type SheetOffer } from "@/lib/printed-test/offer";
import type { UsAddress } from "@/lib/printed-test/address";
import type { PrintedStatus } from "@/lib/printed-test/order";

export type SheetOrder = {
  id: string;
  status: PrintedStatus;
  look: string;
  linkGeneration: number;
  proofAttempts: number;
  redoUsed: boolean;
  approvedAt: string | null;
  draftOpenedAt: string | null;
  reviewedAt: string | null;
  shippedAt: string | null;
  proofPath: string | null;
  sourcePath: string | null;
  item: string;
  priceUsd: string;
  country: string;
  buyerEmail: string | null;
  ship: UsAddress | null;
  paypalOrderId: string | null;
  paypalCaptureId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type StoredOrder = {
  order: SheetOrder;
  etag: string;
};

const STATUSES = new Set<PrintedStatus>(["awaiting_payment", "paid", "proof_ready", "in_review", "shipped"]);

export function parseSheetOrder(raw: unknown): SheetOrder | null {
  if (!raw || typeof raw !== "object") {
    return null;
  }
  const row = raw as Partial<SheetOrder>;
  if (typeof row.id !== "string" || !STATUSES.has(row.status as PrintedStatus)) {
    return null;
  }
  if (typeof row.look !== "string" || typeof row.createdAt !== "string" || typeof row.updatedAt !== "string") {
    return null;
  }
  if (!Number.isInteger(row.linkGeneration) || (row.linkGeneration ?? 0) < 1) {
    return null;
  }
  if (!Number.isInteger(row.proofAttempts) || (row.proofAttempts ?? -1) < 0) {
    return null;
  }
  if (typeof row.redoUsed !== "boolean") {
    return null;
  }
  if (row.proofPath !== null && typeof row.proofPath !== "string") {
    return null;
  }
  if (row.sourcePath !== null && typeof row.sourcePath !== "string") {
    return null;
  }
  if (row.approvedAt !== null && typeof row.approvedAt !== "string") {
    return null;
  }
  return {
    id: row.id,
    status: row.status as PrintedStatus,
    look: row.look,
    linkGeneration: row.linkGeneration as number,
    proofAttempts: row.proofAttempts as number,
    redoUsed: row.redoUsed,
    approvedAt: row.approvedAt ?? null,
    draftOpenedAt: parseTime(row.draftOpenedAt),
    reviewedAt: parseTime(row.reviewedAt),
    shippedAt: parseTime(row.shippedAt),
    proofPath: pathOrNull(row.proofPath),
    sourcePath: pathOrNull(row.sourcePath),
    item: textOr(row.item, SHEET_OFFER.item),
    priceUsd: textOr(row.priceUsd, SHEET_OFFER.priceUsd),
    country: textOr(row.country, SHEET_OFFER.country),
    buyerEmail: parseEmail(row.buyerEmail),
    ship: parseShip(row.ship),
    paypalOrderId: parsePayPalId(row.paypalOrderId),
    paypalCaptureId: parsePayPalId(row.paypalCaptureId),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function parsePayPalId(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseEmail(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const email = value.trim().toLowerCase();
  return EMAIL.test(email) ? email : null;
}

function parseShip(value: unknown): UsAddress | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as Partial<UsAddress>;
  if (row.country !== "US" || typeof row.fullName !== "string" || typeof row.line1 !== "string") {
    return null;
  }
  return {
    fullName: row.fullName,
    line1: row.line1,
    line2: typeof row.line2 === "string" ? row.line2 : "",
    city: typeof row.city === "string" ? row.city : "",
    state: typeof row.state === "string" ? row.state : "",
    postalCode: typeof row.postalCode === "string" ? row.postalCode : "",
    country: "US",
  };
}

function parseTime(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function textOr(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

export function offerOf(order: SheetOffer): SheetOffer {
  return { item: order.item, priceUsd: order.priceUsd, country: order.country };
}

function pathOrNull(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  if (value.includes("://") || value.startsWith("/") || value.includes("..")) {
    return null;
  }
  return value;
}

const RANK: Record<PrintedStatus, number> = {
  awaiting_payment: 0,
  paid: 1,
  proof_ready: 2,
  in_review: 3,
  shipped: 4,
};

export function statusRank(status: PrintedStatus): number {
  return RANK[status];
}

/** Approve parks the order. A second call is the same review state and does not print. */
export function nextApproved(order: SheetOrder, nowIso: string): SheetOrder | "already" | null {
  if (order.status === "in_review") {
    return "already";
  }
  if (order.status !== "proof_ready") {
    return null;
  }
  return { ...order, status: "in_review", approvedAt: nowIso, updatedAt: nowIso };
}

/** Claim the one redo before any model call. A second claim is refused. */
export function nextRedo(order: SheetOrder, nowIso: string): SheetOrder | "already" | null {
  if (order.redoUsed) {
    return "already";
  }
  if (order.status !== "proof_ready" || order.proofAttempts !== 1 || !order.proofPath) {
    return null;
  }
  return {
    ...order,
    redoUsed: true,
    proofAttempts: order.proofAttempts + 1,
    updatedAt: nowIso,
  };
}

/** A person marks the sheet shipped. Buyers cannot call this. */
export function nextShipped(order: SheetOrder, nowIso: string): SheetOrder | "already" | null {
  if (order.status === "shipped") {
    return "already";
  }
  if (order.status !== "in_review" || !order.draftOpenedAt) {
    return null;
  }
  return { ...order, status: "shipped", shippedAt: nowIso, updatedAt: nowIso };
}
