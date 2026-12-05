import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  decideClaim,
  freeBlockReason,
  freeRemaining,
  tallyDownloads,
  withinRetention,
  DOWNLOAD_RETENTION_DAYS,
  FREE_DOWNLOADS,
  FREE_DOWNLOADS_PER_IP,
} from "../lib/download-policy.ts";
import {
  deriveDownloadSecret,
  downloadSigningSecret,
  fullResDecision,
  hashClientIp,
  isProductionDeploy,
  signDownloadToken,
  verifyDownloadToken,
} from "../lib/download-secret.ts";
import { PACK_BUTTON_LABEL, PACK_OFFER_BODY, PACK_OFFER_TITLE } from "../lib/pack-copy.ts";

const DEVICE = "a".repeat(32);
const OTHER = "b".repeat(32);
const IP = "c".repeat(64);

function freeGrant(overrides = {}) {
  return {
    deviceId: DEVICE,
    ipHash: IP,
    userId: null,
    kind: "free",
    ...overrides,
  };
}

test("three free downloads, then the shared network and the account each have their own cap", () => {
  assert.equal(freeRemaining({ deviceGrants: 0, ipGrants: 0, accountGrants: null }), 3);
  assert.equal(freeRemaining({ deviceGrants: 2, ipGrants: 2, accountGrants: null }), 1);
  assert.equal(freeBlockReason({ deviceGrants: 3, ipGrants: 3, accountGrants: null }), "device");
  assert.equal(freeBlockReason({ deviceGrants: 0, ipGrants: FREE_DOWNLOADS_PER_IP, accountGrants: null }), "ip");
  assert.equal(freeBlockReason({ deviceGrants: 0, ipGrants: 0, accountGrants: FREE_DOWNLOADS }), "account");
  assert.equal(freeBlockReason({ deviceGrants: 0, ipGrants: 0, accountGrants: null }), null);

  const blocked = decideClaim({
    free: { deviceGrants: 3, ipGrants: 3, accountGrants: null },
    packCredits: 0,
    packUsed: 0,
  });
  assert.equal(blocked.allowed, false);

  const sharedNetwork = decideClaim(
    tallyDownloads({
      grants: [
        freeGrant(),
        freeGrant({ deviceId: OTHER }),
        freeGrant({ deviceId: "d".repeat(32) }),
      ],
      purchases: [],
      deviceId: "e".repeat(32),
      ipHash: IP,
      userId: null,
      applyUserCap: false,
    }),
  );
  assert.equal(sharedNetwork.allowed, true);
  assert.equal(sharedNetwork.kind, "free");

  const account = decideClaim(
    tallyDownloads({
      grants: [freeGrant({ userId: "user-1" }), freeGrant({ deviceId: OTHER, userId: "user-1" }), freeGrant({ deviceId: "f".repeat(32), userId: "user-1" })],
      purchases: [],
      deviceId: "e".repeat(32),
      ipHash: "1".repeat(64),
      userId: "user-1",
      applyUserCap: true,
    }),
  );
  assert.equal(account.allowed, false);

  const guestWithSameId = decideClaim(
    tallyDownloads({
      grants: [freeGrant({ userId: "user-1" }), freeGrant({ userId: "user-1" }), freeGrant({ userId: "user-1" })],
      purchases: [],
      deviceId: "e".repeat(32),
      ipHash: "1".repeat(64),
      userId: "user-1",
      applyUserCap: false,
    }),
  );
  assert.equal(guestWithSameId.allowed, true);
});

test("a pack adds five downloads and does not reset while credits remain", () => {
  const tally = tallyDownloads({
    grants: [freeGrant(), freeGrant(), freeGrant(), freeGrant({ kind: "pack" })],
    purchases: [{ id: "p1", deviceId: DEVICE, userId: null, status: "completed", credits: 5 }],
    deviceId: DEVICE,
    ipHash: IP,
    userId: null,
    applyUserCap: false,
  });
  const decision = decideClaim(tally);
  assert.equal(decision.allowed, true);
  assert.equal(decision.kind, "pack");
  assert.equal(decision.packRemaining, 3);

  const spent = decideClaim({
    free: { deviceGrants: 3, ipGrants: 3, accountGrants: null },
    packCredits: 5,
    packUsed: 5,
  });
  assert.equal(spent.allowed, false);
});

test("grant rows outside the retention window do not count", () => {
  const now = Date.UTC(2026, 11, 5);
  const old = now - (DOWNLOAD_RETENTION_DAYS + 1) * 24 * 60 * 60 * 1000;
  assert.equal(withinRetention(now - 1000, now), true);
  assert.equal(withinRetention(old, now), false);
});

test("download tokens expire, and a different device cannot reuse one", () => {
  const secret = "test-download-secret";
  const now = 1_700_000_000_000;
  const token = signDownloadToken({
    grantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    deviceId: DEVICE,
    secret,
    nowMs: now,
    ttlSeconds: 60,
  });
  assert.deepEqual(verifyDownloadToken(token, DEVICE, secret, now + 30_000), {
    grantId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  });
  assert.equal(verifyDownloadToken(token, DEVICE, secret, now + 61_000), null);
  assert.equal(verifyDownloadToken(token, OTHER, secret, now), null);
  assert.equal(fullResDecision({ token: null, deviceId: DEVICE, secret, nowMs: now }), "preview");
  assert.equal(fullResDecision({ token, deviceId: null, secret, nowMs: now }), "denied");
  assert.equal(fullResDecision({ token, deviceId: DEVICE, secret: null, nowMs: now }), "unavailable");
});

test("production fails closed without a download secret; preview can derive one", () => {
  assert.equal(downloadSigningSecret({ VERCEL_ENV: "production" }), null);
  assert.equal(downloadSigningSecret({ NODE_ENV: "production" }), null);
  assert.equal(isProductionDeploy({ VERCEL_ENV: "preview", NODE_ENV: "production" }), false);
  const derived = downloadSigningSecret({
    VERCEL_ENV: "preview",
    NODE_ENV: "production",
    WAITLIST_SIGNING_SECRET: "waitlist-secret",
  });
  assert.equal(derived, deriveDownloadSecret("waitlist-secret"));
  assert.notEqual(derived, "waitlist-secret");
  assert.equal(downloadSigningSecret({ DOWNLOAD_SIGNING_SECRET: " dedicated " }), "dedicated");
  assert.notEqual(hashClientIp("203.0.113.4", "dedicated"), "203.0.113.4");
});

test("the pack offer names one product and keeps PayPal on the button", () => {
  assert.match(PACK_OFFER_TITLE, /3 free downloads/);
  assert.match(PACK_OFFER_BODY, /5-sheet pack/);
  assert.match(PACK_OFFER_BODY, /\$3\.99/);
  assert.equal(PACK_BUTTON_LABEL, "Pay with PayPal");
  for (const text of [PACK_OFFER_TITLE, PACK_OFFER_BODY]) {
    assert.equal(text.includes("PayPal"), false, text);
  }
});

test("the migration adds the download scope, unique PayPal ids, and no anon grants", () => {
  const sql = readFileSync(new URL("../supabase/migrations/20261205150000_download_grants.sql", import.meta.url), "utf8");
  assert.match(sql, /'generate', 'upload', 'sheet', 'download'/);
  assert.match(sql, /pack_purchases_order_id_uidx/);
  assert.match(sql, /pack_purchases_capture_id_uidx/);
  assert.match(sql, /revoke all on table public.download_grants from public, anon, authenticated/);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /interval '400 days'/);
  assert.equal(sql.includes("grant select"), false);
  for (const path of [
    "app/order/page.tsx",
    "app/checkout/page.tsx",
    "app/buy/page.tsx",
    "app/cart/page.tsx",
    "app/pay/page.tsx",
    "app/payment/page.tsx",
    "app/api/checkout/route.ts",
    "app/api/order/route.ts",
  ]) {
    assert.equal(existsSync(new URL(`../${path}`, import.meta.url)), false, path);
  }
});
