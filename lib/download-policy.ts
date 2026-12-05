/**
 * Free downloads, then one paid pack.
 * The database functions in supabase/migrations/20261205150000_download_grants.sql
 * enforce the same numbers. Tests cover this module; the SQL is applied by hand.
 *
 * Retention is 400 days, the same lifetime as the device cookie. Grant rows are
 * kept that long so the 3-free rule does not reset while the cookie still exists.
 */

export const FREE_DOWNLOADS = 3;
export const FREE_DOWNLOADS_PER_IP = 15;
export const FREE_DOWNLOADS_PER_ACCOUNT = 3;
export const PACK_CREDITS = 5;
export const PACK_PRICE_USD = "3.99";
export const PACK_PRICE_CENTS = 399;
export const PACK_CURRENCY = "USD";
export const PACK_NAME = "5-sheet pack";
export const DOWNLOAD_RETENTION_DAYS = 400;
export const PENDING_PURCHASE_DAYS = 2;
export const DEVICE_COOKIE = "sheetly_device";
export const DEVICE_COOKIE_SECONDS = DOWNLOAD_RETENTION_DAYS * 24 * 60 * 60;
export const DOWNLOAD_TOKEN_TTL_SECONDS = 120;
/** On-screen artwork stays at or under this long edge. Print files use the signed token. */
export const PREVIEW_SOURCE_MAX_EDGE = 960;

export type FreeCounts = {
  deviceGrants: number;
  ipGrants: number;
  /** Null when this visitor is not a signed-in account. */
  accountGrants: number | null;
};

export type FreeBlock = "device" | "ip" | "account";

export function freeRemaining(counts: FreeCounts): number {
  const deviceLeft = FREE_DOWNLOADS - nonNegative(counts.deviceGrants);
  const ipLeft = FREE_DOWNLOADS_PER_IP - nonNegative(counts.ipGrants);
  const accountLeft =
    counts.accountGrants === null
      ? FREE_DOWNLOADS_PER_ACCOUNT
      : FREE_DOWNLOADS_PER_ACCOUNT - nonNegative(counts.accountGrants);
  return Math.max(0, Math.min(deviceLeft, ipLeft, accountLeft));
}

/** Which cap is used up. Device is checked first so a personal cap is named before the shared network. */
export function freeBlockReason(counts: FreeCounts): FreeBlock | null {
  if (nonNegative(counts.deviceGrants) >= FREE_DOWNLOADS) {
    return "device";
  }
  if (nonNegative(counts.ipGrants) >= FREE_DOWNLOADS_PER_IP) {
    return "ip";
  }
  if (counts.accountGrants !== null && nonNegative(counts.accountGrants) >= FREE_DOWNLOADS_PER_ACCOUNT) {
    return "account";
  }
  return null;
}

export type GrantView = {
  deviceId: string;
  ipHash: string;
  userId: string | null;
  kind: "free" | "pack";
};

export type PurchaseView = {
  id: string;
  deviceId: string;
  userId: string | null;
  status: "pending" | "completed" | "cancelled";
  credits: number;
};

export type DownloadTally = {
  free: FreeCounts;
  packCredits: number;
  packUsed: number;
};

export function tallyDownloads(input: {
  grants: readonly GrantView[];
  purchases: readonly PurchaseView[];
  deviceId: string;
  ipHash: string;
  userId: string | null;
  applyUserCap: boolean;
}): DownloadTally {
  const account = input.applyUserCap && input.userId ? input.userId : null;
  let deviceGrants = 0;
  let ipGrants = 0;
  let accountGrants = 0;
  let packUsed = 0;
  for (const grant of input.grants) {
    const sameDevice = grant.deviceId === input.deviceId;
    const sameIp = grant.ipHash === input.ipHash;
    const sameAccount = account !== null && grant.userId === account;
    if (grant.kind === "free") {
      if (sameDevice) {
        deviceGrants += 1;
      }
      if (sameIp) {
        ipGrants += 1;
      }
      if (sameAccount) {
        accountGrants += 1;
      }
    } else if (sameDevice || sameAccount) {
      packUsed += 1;
    }
  }

  const seen = new Set<string>();
  let packCredits = 0;
  for (const purchase of input.purchases) {
    if (purchase.status !== "completed" || seen.has(purchase.id)) {
      continue;
    }
    const sameDevice = purchase.deviceId === input.deviceId;
    const sameAccount = account !== null && purchase.userId === account;
    if (!sameDevice && !sameAccount) {
      continue;
    }
    seen.add(purchase.id);
    packCredits += nonNegative(purchase.credits);
  }

  return {
    free: {
      deviceGrants,
      ipGrants,
      accountGrants: account ? accountGrants : null,
    },
    packCredits,
    packUsed,
  };
}

export type ClaimDecision =
  | { allowed: true; kind: "free" | "pack"; freeRemaining: number; packRemaining: number }
  | { allowed: false; reason: "paywall"; freeRemaining: 0; packRemaining: 0 };

/** What one more download does. Remaining counts are what is left after this download. */
export function decideClaim(tally: DownloadTally): ClaimDecision {
  const freeLeft = freeRemaining(tally.free);
  const packLeft = Math.max(0, tally.packCredits - nonNegative(tally.packUsed));
  if (freeLeft > 0) {
    return { allowed: true, kind: "free", freeRemaining: freeLeft - 1, packRemaining: packLeft };
  }
  if (packLeft > 0) {
    return { allowed: true, kind: "pack", freeRemaining: 0, packRemaining: packLeft - 1 };
  }
  return { allowed: false, reason: "paywall", freeRemaining: 0, packRemaining: 0 };
}

export function withinRetention(createdAtMs: number, nowMs: number, days = DOWNLOAD_RETENTION_DAYS): boolean {
  if (!Number.isFinite(createdAtMs) || !Number.isFinite(nowMs)) {
    return false;
  }
  return nowMs - createdAtMs < days * 24 * 60 * 60 * 1000;
}

function nonNegative(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}
