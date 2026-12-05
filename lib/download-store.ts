import { randomUUID } from "node:crypto";
import {
  decideClaim,
  PACK_CREDITS,
  PACK_CURRENCY,
  PACK_PRICE_CENTS,
  PENDING_PURCHASE_DAYS,
  tallyDownloads,
  withinRetention,
  type ClaimDecision,
  type GrantView,
  type PurchaseView,
} from "@/lib/download-policy";
import type { Env } from "@/lib/download-secret";
import { createServiceClient } from "@/lib/supabase/service";

export type DownloadIdentity = {
  deviceId: string;
  ipHash: string;
  userId: string | null;
  applyUserCap: boolean;
};

export type PurchaseRecord = {
  id: string;
  deviceId: string;
  userId: string | null;
  status: "pending" | "completed" | "cancelled";
  paypalOrderId: string | null;
  paypalCaptureId: string | null;
  amountCents: number;
  currency: string;
  credits: number;
};

export type ClaimResult = ({ grantId: string } & Extract<ClaimDecision, { allowed: true }>) | Extract<ClaimDecision, { allowed: false }>;

export type DownloadStore = {
  balance(identity: DownloadIdentity, nowMs: number): Promise<{ freeRemaining: number; packRemaining: number } | null>;
  claim(identity: DownloadIdentity, sheetRef: string | null, nowMs: number): Promise<ClaimResult | null>;
  createPurchase(identity: DownloadIdentity, nowMs: number): Promise<{ id: string } | null>;
  attachOrder(input: { purchaseId: string; deviceId: string; orderId: string }): Promise<"ok" | "missing" | "conflict" | null>;
  getPurchase(id: string): Promise<PurchaseRecord | null>;
  completePurchase(input: {
    purchaseId: string;
    deviceId: string;
    orderId: string;
    captureId: string;
    requireDevice: boolean;
  }): Promise<{ ok: true; replay: boolean } | { ok: false; reason: string } | null>;
  cancelPurchase(input: { purchaseId: string; deviceId: string }): Promise<void>;
};

type MemoryGrant = GrantView & { id: string; createdAt: number; sheetRef: string | null };
type MemoryPurchase = PurchaseView & {
  paypalOrderId: string | null;
  paypalCaptureId: string | null;
  amountCents: number;
  currency: string;
  createdAt: number;
};

export function createMemoryDownloadStore(): DownloadStore {
  const grants: MemoryGrant[] = [];
  const purchases: MemoryPurchase[] = [];
  let chain: Promise<unknown> = Promise.resolve();

  function run<T>(fn: () => T): Promise<T> {
    const next = chain.then(fn, fn);
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function fresh(nowMs: number) {
    const keptGrants = grants.filter((grant) => withinRetention(grant.createdAt, nowMs));
    const keptPurchases = purchases.filter((purchase) => {
      if (!withinRetention(purchase.createdAt, nowMs)) {
        return false;
      }
      if (purchase.status === "pending" && !withinRetention(purchase.createdAt, nowMs, PENDING_PURCHASE_DAYS)) {
        return false;
      }
      return true;
    });
    grants.splice(0, grants.length, ...keptGrants);
    purchases.splice(0, purchases.length, ...keptPurchases);
  }

  function tally(identity: DownloadIdentity, nowMs: number) {
    fresh(nowMs);
    return tallyDownloads({
      grants,
      purchases,
      deviceId: identity.deviceId,
      ipHash: identity.ipHash,
      userId: identity.userId,
      applyUserCap: identity.applyUserCap,
    });
  }

  return {
    balance(identity, nowMs) {
      return run(() => {
        const decision = decideClaim(tally(identity, nowMs));
        if (decision.allowed) {
          const beforeFree = decision.kind === "free" ? decision.freeRemaining + 1 : 0;
          const beforePack = decision.kind === "pack" ? decision.packRemaining + 1 : decision.packRemaining;
          return { freeRemaining: beforeFree, packRemaining: beforePack };
        }
        return { freeRemaining: 0, packRemaining: 0 };
      });
    },
    claim(identity, sheetRef, nowMs) {
      return run(() => {
        const decision = decideClaim(tally(identity, nowMs));
        if (!decision.allowed) {
          return decision;
        }
        const id = randomUUID();
        grants.push({
          id,
          deviceId: identity.deviceId,
          ipHash: identity.ipHash,
          userId: identity.userId,
          kind: decision.kind,
          createdAt: nowMs,
          sheetRef,
        });
        return { ...decision, grantId: id };
      });
    },
    createPurchase(identity, nowMs) {
      return run(() => {
        fresh(nowMs);
        const id = randomUUID();
        purchases.push({
          id,
          deviceId: identity.deviceId,
          userId: identity.userId,
          status: "pending",
          credits: PACK_CREDITS,
          paypalOrderId: null,
          paypalCaptureId: null,
          amountCents: PACK_PRICE_CENTS,
          currency: PACK_CURRENCY,
          createdAt: nowMs,
        });
        return { id };
      });
    },
    attachOrder({ purchaseId, deviceId, orderId }) {
      return run(() => {
        if (purchases.some((purchase) => purchase.paypalOrderId === orderId && purchase.id !== purchaseId)) {
          return "conflict" as const;
        }
        const purchase = purchases.find((item) => item.id === purchaseId && item.deviceId === deviceId && item.status === "pending");
        if (!purchase || purchase.paypalOrderId) {
          return "missing" as const;
        }
        purchase.paypalOrderId = orderId;
        return "ok" as const;
      });
    },
    getPurchase(id) {
      return run(() => {
        const purchase = purchases.find((item) => item.id === id);
        return purchase ? toRecord(purchase) : null;
      });
    },
    completePurchase({ purchaseId, deviceId, orderId, captureId, requireDevice }) {
      return run(() => {
        const purchase = purchases.find((item) => item.id === purchaseId);
        if (!purchase) {
          return { ok: false as const, reason: "missing" };
        }
        if (requireDevice && purchase.deviceId !== deviceId) {
          return { ok: false as const, reason: "device" };
        }
        if (purchase.paypalOrderId && purchase.paypalOrderId !== orderId) {
          return { ok: false as const, reason: "order" };
        }
        if (purchase.status === "completed" && purchase.paypalCaptureId === captureId) {
          return { ok: true as const, replay: true };
        }
        if (purchase.status === "completed") {
          return { ok: false as const, reason: "replay" };
        }
        if (purchase.status !== "pending") {
          return { ok: false as const, reason: "status" };
        }
        if (purchases.some((item) => item.paypalCaptureId === captureId && item.id !== purchaseId)) {
          return { ok: false as const, reason: "replay" };
        }
        purchase.status = "completed";
        purchase.paypalOrderId = orderId;
        purchase.paypalCaptureId = captureId;
        return { ok: true as const, replay: false };
      });
    },
    cancelPurchase({ purchaseId, deviceId }) {
      return run(() => {
        const purchase = purchases.find((item) => item.id === purchaseId && item.deviceId === deviceId && item.status === "pending");
        if (purchase) {
          purchase.status = "cancelled";
        }
      });
    },
  };
}

const memoryGlobal = globalThis as typeof globalThis & { __sheetlyMemoryDownloadStore?: DownloadStore };

/**
 * One store for the dev fixture. Next compiles each route on its own, so the
 * store lives on globalThis. Production never calls this.
 */
export function sharedMemoryDownloadStore(): DownloadStore {
  if (!memoryGlobal.__sheetlyMemoryDownloadStore) {
    memoryGlobal.__sheetlyMemoryDownloadStore = createMemoryDownloadStore();
  }
  return memoryGlobal.__sheetlyMemoryDownloadStore;
}

export function memoryDownloadStoreEnabled(env: Env): boolean {
  return env.NODE_ENV !== "production" && env.DOWNLOAD_PREVIEW_FIXTURE === "memory";
}

export function openDownloadStore(env: Env): DownloadStore | null {
  if (memoryDownloadStoreEnabled(env)) {
    return sharedMemoryDownloadStore();
  }
  const client = createServiceClient(env);
  if (!client) {
    return null;
  }
  return supabaseDownloadStore(client);
}

type RpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};

function supabaseDownloadStore(client: RpcClient): DownloadStore {
  return {
    async balance(identity) {
      const data = await call(client, "download_balance", identityArgs(identity));
      return readBalance(data);
    },
    async claim(identity, sheetRef) {
      const data = await call(client, "claim_download", { ...identityArgs(identity), p_sheet_ref: sheetRef });
      return readClaim(data);
    },
    async createPurchase(identity) {
      const data = await call(client, "create_pack_purchase", identityArgs(identity));
      const id = data && typeof data === "object" ? (data as { id?: unknown }).id : null;
      return typeof id === "string" ? { id } : null;
    },
    async attachOrder(input) {
      const data = await call(client, "attach_paypal_order", {
        p_purchase_id: input.purchaseId,
        p_device_id: input.deviceId,
        p_order_id: input.orderId,
      });
      const reason = data && typeof data === "object" ? (data as { reason?: unknown }).reason : null;
      if (reason === "ok" || reason === "missing" || reason === "conflict") {
        return reason;
      }
      return null;
    },
    async getPurchase(id) {
      const data = await call(client, "get_pack_purchase", { p_purchase_id: id });
      return readPurchase(data);
    },
    async completePurchase(input) {
      const data = await call(client, "complete_pack_purchase", {
        p_purchase_id: input.purchaseId,
        p_device_id: input.deviceId,
        p_order_id: input.orderId,
        p_capture_id: input.captureId,
        p_require_device: input.requireDevice,
      });
      if (!data || typeof data !== "object") {
        return null;
      }
      const row = data as { ok?: unknown; replay?: unknown; reason?: unknown };
      if (row.ok === true) {
        return { ok: true, replay: row.replay === true };
      }
      if (row.ok === false && typeof row.reason === "string") {
        return { ok: false, reason: row.reason };
      }
      return null;
    },
    async cancelPurchase(input) {
      await call(client, "cancel_pack_purchase", {
        p_purchase_id: input.purchaseId,
        p_device_id: input.deviceId,
      });
    },
  };
}

function identityArgs(identity: DownloadIdentity) {
  return {
    p_device_id: identity.deviceId,
    p_ip_hash: identity.ipHash,
    p_user_id: identity.userId,
    p_apply_user_cap: identity.applyUserCap,
  };
}

async function call(client: RpcClient, fn: string, args: Record<string, unknown>): Promise<unknown | null> {
  const { data, error } = await client.rpc(fn, args);
  if (error) {
    console.error("pack store", fn, error.code ?? "error");
    return null;
  }
  return data;
}

function readBalance(data: unknown): { freeRemaining: number; packRemaining: number } | null {
  if (!data || typeof data !== "object") {
    return null;
  }
  const row = data as { free_remaining?: unknown; pack_remaining?: unknown };
  if (typeof row.free_remaining !== "number" || typeof row.pack_remaining !== "number") {
    return null;
  }
  return { freeRemaining: row.free_remaining, packRemaining: row.pack_remaining };
}

function readClaim(data: unknown): ClaimResult | null {
  if (!data || typeof data !== "object") {
    return null;
  }
  const row = data as {
    allowed?: unknown;
    kind?: unknown;
    grant_id?: unknown;
    free_remaining?: unknown;
    pack_remaining?: unknown;
    reason?: unknown;
  };
  if (row.allowed === true && (row.kind === "free" || row.kind === "pack") && typeof row.grant_id === "string") {
    return {
      allowed: true,
      kind: row.kind,
      grantId: row.grant_id,
      freeRemaining: typeof row.free_remaining === "number" ? row.free_remaining : 0,
      packRemaining: typeof row.pack_remaining === "number" ? row.pack_remaining : 0,
    };
  }
  if (row.allowed === false && row.reason === "paywall") {
    return { allowed: false, reason: "paywall", freeRemaining: 0, packRemaining: 0 };
  }
  return null;
}

function readPurchase(data: unknown): PurchaseRecord | null {
  if (!data || typeof data !== "object") {
    return null;
  }
  const row = data as {
    id?: unknown;
    device_id?: unknown;
    user_id?: unknown;
    status?: unknown;
    paypal_order_id?: unknown;
    paypal_capture_id?: unknown;
    amount_cents?: unknown;
    currency?: unknown;
    credits?: unknown;
  };
  if (typeof row.id !== "string" || typeof row.device_id !== "string") {
    return null;
  }
  if (row.status !== "pending" && row.status !== "completed" && row.status !== "cancelled") {
    return null;
  }
  return {
    id: row.id,
    deviceId: row.device_id,
    userId: typeof row.user_id === "string" ? row.user_id : null,
    status: row.status,
    paypalOrderId: typeof row.paypal_order_id === "string" ? row.paypal_order_id : null,
    paypalCaptureId: typeof row.paypal_capture_id === "string" ? row.paypal_capture_id : null,
    amountCents: typeof row.amount_cents === "number" ? row.amount_cents : PACK_PRICE_CENTS,
    currency: typeof row.currency === "string" ? row.currency : PACK_CURRENCY,
    credits: typeof row.credits === "number" ? row.credits : PACK_CREDITS,
  };
}

function toRecord(purchase: MemoryPurchase): PurchaseRecord {
  return {
    id: purchase.id,
    deviceId: purchase.deviceId,
    userId: purchase.userId,
    status: purchase.status,
    paypalOrderId: purchase.paypalOrderId,
    paypalCaptureId: purchase.paypalCaptureId,
    amountCents: purchase.amountCents,
    currency: purchase.currency,
    credits: purchase.credits,
  };
}
