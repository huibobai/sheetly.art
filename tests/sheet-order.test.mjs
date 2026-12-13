import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const ledgerDir = mkdtempSync(path.join(tmpdir(), "sheetly-proof-"));
process.env.SHEETLY_PROOF_LEDGER = path.join(ledgerDir, "ledger.json");
writeFileSync(process.env.SHEETLY_PROOF_LEDGER, JSON.stringify({ calls: 0 }));
import { isBlockedOrderPath } from "../lib/launch.ts";
import { RETURNS_LINE } from "../lib/printed-test/email.ts";
import { maySubmitForFulfilment } from "../lib/printed-test/order.ts";
import { siteCopy } from "../lib/site-copy.ts";
import { approveSheet, loadSheetView, redoSheet, seedSheetOrder, SEED_CAP } from "../lib/sheet-order/actions.ts";
import { sheetLinkDenial } from "../lib/sheet-order/gate.ts";
import { memoryOrderStore, orderHasPublicUrl } from "../lib/sheet-order/memory-store.ts";
import { proofImageResponse } from "../lib/sheet-order/proof-image.ts";
import { mintSheetToken, readSheetToken, SHEET_ORDER_TTL_SECONDS } from "../lib/sheet-order/token.ts";

const env = {
  DOWNLOAD_SIGNING_SECRET: "test-secret",
  SHEETLY_PRINTED_TEST: "1",
  VERCEL_ENV: "preview",
  VERCEL_BRANCH_URL: "sheetly-art-git-feat-printed-only-test-brain-stock.vercel.app",
  NEXT_PUBLIC_SITE_URL: "https://www.sheetly.art",
};
const now = 1_700_000_000_000;
const orderId = "8acdf235-980a-48b2-b9c3-b200003f671e";

function jpeg() {
  return Buffer.from("jpeg-proof-bytes-0123456789abcdef");
}

test("a sheet link lasts 90 days and a raw order id is not a token", () => {
  const token = mintSheetToken(env, orderId, 1, now);
  assert.ok(token);
  assert.equal(readSheetToken(token, env, now)?.orderId, orderId);
  assert.equal(readSheetToken(orderId, env, now), null);
  assert.equal(readSheetToken(`${token}x`, env, now), null);
  assert.equal(readSheetToken(token, env, now + SHEET_ORDER_TTL_SECONDS * 1000 - 1)?.orderId, orderId);
  assert.equal(readSheetToken(token, env, now + SHEET_ORDER_TTL_SECONDS * 1000), null);
  assert.equal(readSheetToken(token, { DOWNLOAD_SIGNING_SECRET: "other" }, now), null);
  assert.equal(SHEET_ORDER_TTL_SECONDS, 90 * 24 * 60 * 60);
});

test("approve and redo are conditional, and approve does not print", async () => {
  const store = memoryOrderStore();
  const seeded = await seedSheetOrder({
    store,
    env,
    sourceBytes: jpeg(),
    nowMs: now,
    orderId,
  });
  assert.equal(seeded.status, 200);
  assert.equal(seeded.body.orderId, orderId);
  assert.equal(seeded.body.mySheetLink.includes("/my-sheet/"), true);
  assert.equal(seeded.body.mySheetLink.includes("_vercel_share"), false);
  assert.equal(seeded.body.mySheetLink.includes("/printed-test"), false);
  const token = new URL(seeded.body.mySheetLink).pathname.split("/").pop();
  const loaded = await loadSheetView(store, token, env, now);
  assert.equal(loaded.view.heading, "Proof ready");
  assert.equal(loaded.view.orderLine, `Order ${orderId}`);
  assert.equal(loaded.view.offerLine, "A5 sticker sheet, $19.99 shipped, US.");
  assert.equal(loaded.view.canApprove, true);
  assert.equal(loaded.view.canRedo, true);
  assert.equal(loaded.view.proofHref.startsWith("/api/my-sheet/"), true);
  assert.equal(JSON.stringify(loaded.view).includes("delivered@resend.dev"), false);
  assert.equal(JSON.stringify(loaded.view).includes("://"), false);
  const stored = await store.get(orderId);
  assert.equal(stored.order.buyerEmail, "delivered@resend.dev");
  assert.equal(stored.order.look, "cartoon");
  assert.equal(stored.order.item, "A5 sticker sheet");
  assert.equal(stored.order.priceUsd, "19.99");
  assert.equal(stored.order.country, "US");
  assert.equal(orderHasPublicUrl(stored.order), false);
  const bytes = await store.readBytes(stored.order.proofPath);
  const source = await store.readBytes(stored.order.sourcePath);
  assert.equal(bytes.toString(), jpeg().toString());
  assert.equal(source.toString(), jpeg().toString());

  let calls = 0;
  const runner = async () => {
    calls += 1;
    return { url: "https://v3.fal.media/files/redo.jpg" };
  };
  const readImage = async () => Buffer.from("redrawn-proof-bytes-0123456789abcd");
  const firstRedo = await redoSheet(store, token, env, now, { runner, readImage });
  assert.equal(calls, 1);
  assert.equal(firstRedo.changed, true);
  const secondRedo = await redoSheet(store, token, env, now, { runner, readImage });
  assert.equal(calls, 1);
  assert.equal(secondRedo.changed, false);
  assert.equal(secondRedo.order.redoUsed, true);
  assert.equal((await store.get(orderId)).order.proofAttempts, 2);
  assert.equal((await store.readBytes(stored.order.proofPath)).toString(), "redrawn-proof-bytes-0123456789abcd");

  const approved = await approveSheet(store, token, env, now);
  assert.equal(approved.order.status, "in_review");
  const again = await approveSheet(store, token, env, now);
  assert.equal(again.changed, false);
  assert.equal(again.order.status, "in_review");
  const after = await loadSheetView(store, token, env, now);
  assert.equal(after.view.heading, "In review");
  assert.match(after.view.note, /You approved the proof/);
  assert.match(after.view.note, /not sent to print/);
  assert.equal(after.view.canApprove, false);
  assert.equal(maySubmitForFulfilment(), false);
  assert.equal(await loadSheetView(store, orderId, env, now), null);
});

test("the seed cap stops at five and the route stays closed without the flag", async () => {
  const store = memoryOrderStore();
  for (let i = 0; i < SEED_CAP; i += 1) {
    const seeded = await seedSheetOrder({ store, env, sourceBytes: jpeg(), nowMs: now });
    assert.equal(seeded.status, 200, String(i));
  }
  const blocked = await seedSheetOrder({ store, env, sourceBytes: jpeg(), nowMs: now });
  assert.equal(blocked.status, 429);
  const missing = await seedSheetOrder({ store, env, sourceBytes: null, nowMs: now });
  assert.equal(missing.status, 404);

  const route = readFileSync(new URL("../app/api/printed-test/seed-order/route.ts", import.meta.url), "utf8");
  assert.match(route, /printedTestEnabled\(\)/);
  assert.match(route, /status: 404/);
  for (const word of ["@fal-ai", "fal.media", "runStyledProof", "printful", "paypal", 'access: "public"', "access: 'public'"]) {
    assert.equal(route.includes(word), false, word);
  }
  const blob = readFileSync(new URL("../lib/sheet-order/blob-store.ts", import.meta.url), "utf8");
  assert.match(blob, /access: "private"/);
  assert.equal(blob.includes('access: "public"'), false);
  const proof = readFileSync(new URL("../lib/sheet-order/proof-image.ts", import.meta.url), "utf8");
  assert.match(proof, /cache-control": "private, no-store"/);
  assert.equal(proof.includes("downloadUrl"), false);
  assert.equal(proof.includes("blob.vercel-storage.com"), false);
  const action = readFileSync(new URL("../app/api/my-sheet/[token]/route.ts", import.meta.url), "utf8");
  assert.equal(action.includes("printful"), false);
  assert.equal(action.includes("runStyledProof"), false);
  const page = readFileSync(new URL("../app/my-sheet/[token]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /if \(!loaded\) \{\s*notFound\(\);/);
  assert.equal(page.includes("\u2014"), false);
  assert.match(page, /CONTACT_EMAIL/);
  assert.equal(readFileSync(new URL("../lib/site-contact.ts", import.meta.url), "utf8").includes('contact@sheetly.art'), true);
  const terms = siteCopy({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "preview" }).termsDelivery;
  assert.equal(terms.includes(RETURNS_LINE), true);
  assert.equal(page.includes(RETURNS_LINE) || page.includes("RETURNS_LINE"), true);
  assert.equal(page.includes("<p>Sheetly</p>"), false);
  assert.match(page, /view\.orderLine/);
  assert.match(page, /view\.offerLine/);
  assert.match(page, /sheet-order-fine/);
  assert.match(page, /sheet-order-actions/);
});

test("a bad sheet token is an HTTP 404 before the page streams", async () => {
  const raw = "8acdf235-980a-48b2-b9c3-b200003f671e";
  const token = mintSheetToken(env, raw, 1, now);
  const bad = sheetLinkDenial(`/my-sheet/not-a-token`, env, now);
  const idOnly = sheetLinkDenial(`/my-sheet/${raw}`, env, now);
  const expired = sheetLinkDenial(`/my-sheet/${token}`, env, now + SHEET_ORDER_TTL_SECONDS * 1000);
  const proof = sheetLinkDenial(`/api/my-sheet/${raw}/proof`, env, now);
  const open = sheetLinkDenial(`/my-sheet/${token}`, env, now);
  assert.equal(bad.status, 404);
  assert.equal(idOnly.status, 404);
  assert.equal(expired.status, 404);
  assert.equal(proof.status, 404);
  assert.equal(open, null);
  const image = await proofImageResponse(raw, env, memoryOrderStore(), now);
  assert.equal(image.status, 404);
  const flagged = sheetLinkDenial(`/my-sheet/${token}`, { ...env, VERCEL_ENV: "production" }, now);
  assert.equal(flagged.status, 404);
  const page = readFileSync(new URL("../app/my-sheet/[token]/page.tsx", import.meta.url), "utf8");
  const gate = page.indexOf("if (!printedFlowEnabled() || !readSheetToken(token, process.env))");
  const suspense = page.indexOf("<Suspense");
  assert.equal(gate > -1 && gate < suspense, true);
  assert.match(page, /export const instant = false/);
  const actions = readFileSync(new URL("../lib/sheet-order/actions.ts", import.meta.url), "utf8");
  const seedStart = actions.indexOf("export async function seedSheetOrder");
  assert.equal(actions.slice(seedStart).includes("runStyledProof"), false);
  assert.equal(actions.includes("cookies("), false);
  const proxy = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8");
  assert.equal(proxy.indexOf("const denied = sheetLinkDenial") < proxy.indexOf("const supabase = createServerClient"), true);
});

test("checkout paths stay closed with no prefix leak onto the sheet page", () => {
  for (const path of ["/order", "/orders", "/checkout", "/buy", "/cart", "/pay", "/payment", "/payments", "/api/checkout", "/api/order"]) {
    assert.equal(isBlockedOrderPath(path), true, path);
  }
  assert.equal(isBlockedOrderPath("/my-sheet"), false);
  assert.equal(isBlockedOrderPath("/my-sheet/signed-token"), false);
  assert.equal(isBlockedOrderPath("/api/my-sheet/signed-token/proof"), false);
  const proxy = readFileSync(new URL("../proxy.ts", import.meta.url), "utf8");
  assert.equal(proxy.includes("isPrelaunch() && isBlockedOrderPath"), false);
  assert.match(proxy, /if \(isBlockedOrderPath\(request\.nextUrl\.pathname\)\)/);
});
