import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isBlockedOrderPath } from "../lib/launch.ts";
import { operatorReviewRecipient, orderMailRecipient, printedMessage } from "../lib/printed-test/email.ts";
import { printedFlowEnabled, printedLaunchEnabled, printedTestEnabled } from "../lib/printed-test/gate.ts";
import { printedPaypalCredentials } from "../lib/printed-test/paypal.ts";
import { PAYPAL_LIVE_API } from "../lib/paypal.ts";
import { createUnconfirmedDraft, printfulDraftPayload } from "../lib/printed-test/printful.ts";
import { parseSheetOrder } from "../lib/sheet-order/record.ts";
import { memoryOrderStore } from "../lib/sheet-order/memory-store.ts";
import { mintReviewToken, openReviewDraft, readReviewToken, reviewShip } from "../lib/sheet-order/review.ts";
import { mintSheetToken } from "../lib/sheet-order/token.ts";
import { parseOrderSheetBody } from "../lib/sheet-order/checkout.ts";
import { siteCopy } from "../lib/site-copy.ts";

const secret = { DOWNLOAD_SIGNING_SECRET: "test-secret" };
const now = 1_700_000_000_000;
const orderId = "3674c4ee-99fe-4427-917c-3519195e97e2";

test("the launch switch stays off in production until it is set", () => {
  assert.equal(printedLaunchEnabled({}), false);
  assert.equal(printedTestEnabled({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "production" }), false);
  assert.equal(printedFlowEnabled({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "production" }), false);
  assert.equal(printedFlowEnabled({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "preview" }), true);
  assert.equal(printedFlowEnabled({ SHEETLY_PRINTED_LAUNCH: "1", VERCEL_ENV: "production" }), true);
});

test("live PayPal is coded only behind the launch switch", () => {
  const keys = { PAYPAL_CLIENT_ID: "client", PAYPAL_CLIENT_SECRET: "secret", PAYPAL_ENV: "live", VERCEL_ENV: "production" };
  assert.equal(printedPaypalCredentials(keys), null);
  const live = printedPaypalCredentials({ ...keys, SHEETLY_PRINTED_LAUNCH: "1" });
  assert.equal(live && live.base, PAYPAL_LIVE_API);
});

test("old orders without email or address still load, and preview mail stays locked", () => {
  const old = parseSheetOrder({
    id: orderId,
    status: "proof_ready",
    look: "cartoon",
    linkGeneration: 1,
    proofAttempts: 1,
    redoUsed: false,
    approvedAt: null,
    proofPath: "sheet-orders/proof.jpg",
    sourcePath: null,
    buyerEmail: "delivered@resend.dev",
    createdAt: "2026-12-07T00:00:00.000Z",
    updatedAt: "2026-12-07T00:00:00.000Z",
  });
  assert.ok(old);
  assert.equal(old.ship, null);
  const preview = { VERCEL_ENV: "preview", SHEETLY_PRINTED_TEST: "1" };
  assert.equal(orderMailRecipient(preview, "person@example.com"), "delivered@resend.dev");
  const launch = { VERCEL_ENV: "production", SHEETLY_PRINTED_LAUNCH: "1" };
  assert.equal(orderMailRecipient(launch, "Person@Example.com"), "person@example.com");
});

test("the customer checkout path is not a blocked checkout url", () => {
  assert.equal(isBlockedOrderPath("/order-sheet"), false);
  assert.equal(isBlockedOrderPath("/shipping"), false);
  assert.equal(isBlockedOrderPath("/refunds"), false);
  for (const path of ["/order", "/orders", "/checkout", "/buy", "/cart", "/pay", "/payment", "/payments", "/api/checkout", "/api/order"]) {
    assert.equal(isBlockedOrderPath(path), true, path);
  }
  const parsed = parseOrderSheetBody({
    email: "person@example.com",
    look: "cartoon",
    address: { fullName: "Sheetly Test", line1: "1 Test Street", line2: "", city: "Austin", state: "TX", postalCode: "73301", country: "US" },
  });
  assert.equal(parsed && parsed.email, "person@example.com");
  assert.equal(parseOrderSheetBody({ email: "nope", look: "cartoon", address: {} }), null);
});

test("a buyer token cannot review, and shipped waits for a recorded draft", async () => {
  const buyer = mintSheetToken(secret, orderId, 1, now);
  assert.equal(readReviewToken(buyer, secret, now), null);
  const review = mintReviewToken(secret, orderId, now);
  assert.equal(readReviewToken(review, secret, now)?.orderId, orderId);
  const store = memoryOrderStore();
  await store.put(
    {
      id: orderId,
      status: "in_review",
      look: "cartoon",
      linkGeneration: 1,
      proofAttempts: 1,
      redoUsed: false,
      approvedAt: "2026-12-07T00:00:00.000Z",
      draftOpenedAt: null,
      reviewedAt: null,
      shippedAt: null,
      proofPath: "sheet-orders/proof.jpg",
      sourcePath: "sheet-orders/source.jpg",
      item: "A5 sticker sheet",
      priceUsd: "19.99",
      country: "US",
      buyerEmail: "person@example.com",
      ship: { fullName: "Sheetly Test", line1: "1 Test Street", line2: "", city: "Austin", state: "TX", postalCode: "73301", country: "US" },
      createdAt: "2026-12-07T00:00:00.000Z",
      updatedAt: "2026-12-07T00:00:00.000Z",
    },
    null,
  );
  const tooSoon = await reviewShip(store, orderId, now);
  assert.equal(tooSoon.ok, false);
  const refuse = async () => {
    throw new Error("should not send");
  };
  const missingFile = await openReviewDraft({ store, orderId, env: secret, token: "printful-test", nowMs: now, fetchImpl: refuse });
  assert.equal(missingFile.ok, false);
  assert.equal((await store.get(orderId))?.order.draftOpenedAt, null);
  await store.writeBytes("sheet-orders/proof.jpg", Buffer.from("proof-bytes"));
  const missingSecret = await openReviewDraft({ store, orderId, env: {}, token: "printful-test", nowMs: now, fetchImpl: refuse });
  assert.equal(missingSecret.ok, false);
  assert.equal((await store.get(orderId))?.order.draftOpenedAt, null);
  const missingToken = await openReviewDraft({ store, orderId, env: secret, token: "", nowMs: now, fetchImpl: refuse });
  assert.equal(missingToken.ok, false);
  assert.equal((await store.get(orderId))?.order.draftOpenedAt, null);
  const urls = [];
  const draft = await openReviewDraft({
    store,
    orderId,
    env: secret,
    token: "printful-test",
    nowMs: now,
    fetchImpl: async (url, init) => {
      urls.push(String(url));
      const body = JSON.parse(init.body);
      const fileUrl = body.items[0].files[0].url;
      assert.equal(body.confirm, false);
      assert.match(fileUrl, /^https:\/\/www\.sheetly\.art\/api\/my-sheet\/.+\/print$/);
      assert.equal(fileUrl.includes("vercel.app"), false);
      return new Response(JSON.stringify({ code: 200, result: { id: 1, status: "draft" } }), { status: 200 });
    },
  });
  assert.equal(draft.ok, true);
  assert.equal(draft.confirm, false);
  assert.ok(draft.order.draftOpenedAt);
  assert.ok(draft.order.reviewedAt);
  assert.equal(urls.some((url) => url.includes("/confirm")), false);
  assert.equal(urls.some((url) => url === "https://api.printful.com/orders"), true);
  const shipped = await reviewShip(store, orderId, now);
  assert.equal(shipped.ok, true);
  assert.equal(shipped.order.status, "shipped");
  assert.ok(shipped.order.shippedAt);
  const route = readFileSync(new URL("../app/api/sheet-review/route.ts", import.meta.url), "utf8");
  assert.equal(route.includes("printful.com"), false);
  assert.equal(route.includes("/confirm"), false);
  assert.match(route, /openReviewDraft/);
  assert.match(route, /PRINTFUL_API_TOKEN/);
  assert.equal(route.includes("proof-image"), false);
  const reviewSource = readFileSync(new URL("../lib/sheet-order/review.ts", import.meta.url), "utf8");
  assert.match(reviewSource, /createUnconfirmedDraft/);
  const printRoute = readFileSync(new URL("../app/api/my-sheet/[token]/print/route.ts", import.meta.url), "utf8");
  assert.match(printRoute, /buildPrintSheet/);
  assert.equal(printRoute.includes("confirm"), false);
  const payload = printfulDraftPayload({
    orderId: "ptreview",
    address: { fullName: "Sheetly Test", line1: "1 Test Street", line2: "", city: "Austin", state: "TX", postalCode: "73301", country: "US" },
    fileUrl: "https://example.invalid/sheet.png",
  });
  assert.equal(payload.confirm, false);
  const dry = await createUnconfirmedDraft({
    token: "",
    payload,
    fetchImpl: async () => {
      throw new Error("should not send");
    },
  });
  assert.equal(dry.httpStatus, 0);
});

test("shipping and refund copy stays inside the legal rules", () => {
  const shipping = readFileSync(new URL("../app/shipping/page.tsx", import.meta.url), "utf8");
  const refunds = readFileSync(new URL("../app/refunds/page.tsx", import.meta.url), "utf8");
  const terms = readFileSync(new URL("../lib/site-copy.ts", import.meta.url), "utf8");
  for (const source of [shipping, refunds]) {
    assert.equal(source.includes("\u2014"), false);
    assert.equal(/governing law/i.test(source), false);
    assert.match(source, /21 days/);
    assert.match(source, /no return address/i);
    assert.match(source, /Printful accepts the claim/);
    assert.equal(source.includes("BrainStock"), false);
    assert.match(source, /printedFlowEnabled/);
  }
  assert.match(shipping, /sheet-legal/);
  assert.match(refunds, /sheet-legal/);
  const on = siteCopy({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "preview" });
  const off = siteCopy({});
  assert.equal(on.termsWhat.includes("$3.99"), false);
  assert.match(off.termsWhat, /\$3\.99/);
  assert.equal(terms.includes("\u2014"), false);
  const checkout = readFileSync(new URL("../components/PrintedTestFlow.tsx", import.meta.url), "utf8");
  assert.match(checkout, /href=\{customer \? "\/privacy" : "\/printed-test\/privacy"\}/);
  assert.match(checkout, /After your payment is confirmed/);
  assert.match(checkout, /order-sheet-links/);
  assert.match(checkout, /Checkout isn't available in this preview yet/);
  assert.match(checkout, /Sandbox checkout isn't available in this preview yet/);
  const back = readFileSync(new URL("../components/PrintedReturn.tsx", import.meta.url), "utf8");
  assert.match(back, /customer \? "\/order-sheet" : "\/printed-test"/);
  assert.match(back, /customer \? "Confirm payment" : "Confirm sandbox payment"/);
  const previewMail = printedMessage("paid", orderId, { SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "preview", DOWNLOAD_SIGNING_SECRET: "test-secret" });
  assert.match(previewMail.subject, /Sheetly test:/);
  assert.equal(previewMail.to, "delivered@resend.dev");
  const launchMail = printedMessage("paid", orderId, {
    VERCEL_ENV: "production",
    SHEETLY_PRINTED_LAUNCH: "1",
    DOWNLOAD_SIGNING_SECRET: "test-secret",
    NEXT_PUBLIC_SITE_URL: "https://www.sheetly.art",
  }, undefined, now, "person@example.com");
  assert.equal(/test|sandbox/i.test(launchMail.subject), false);
  assert.equal(/test|sandbox/i.test(launchMail.text), false);
  assert.equal(launchMail.to, "person@example.com");
  const launchShipped = printedMessage("shipped", orderId, {
    VERCEL_ENV: "production",
    SHEETLY_PRINTED_LAUNCH: "1",
    DOWNLOAD_SIGNING_SECRET: "test-secret",
    NEXT_PUBLIC_SITE_URL: "https://www.sheetly.art",
  }, undefined, now, "person@example.com");
  assert.match(launchShipped.text, /The printed sheet has shipped/);
  assert.equal(launchShipped.text.includes("A person will review the sheet"), false);
  assert.equal(operatorReviewRecipient({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "preview" }), "delivered@resend.dev");
  assert.equal(operatorReviewRecipient({ VERCEL_ENV: "production", SHEETLY_PRINTED_LAUNCH: "1" }), null);
  assert.equal(operatorReviewRecipient({ VERCEL_ENV: "production", SHEETLY_PRINTED_LAUNCH: "1", SHEETLY_OPERATOR_EMAIL: "delivered@resend.dev" }), null);
  for (const file of ["capture/route.ts", "proof/route.ts", "proof-image/route.ts"]) {
    const source = readFileSync(new URL(`../app/api/printed-test/${file}`, import.meta.url), "utf8");
    assert.match(source, /printedFlowEnabled/);
    assert.equal(source.includes("printedTestEnabled"), false);
  }
  const orderRoute = readFileSync(new URL("../app/api/printed-test/order/route.ts", import.meta.url), "utf8");
  assert.match(orderRoute, /printedFlowEnabled/);
  assert.match(orderRoute, /printedTestEnabled/);
  const seed = readFileSync(new URL("../app/api/printed-test/seed-order/route.ts", import.meta.url), "utf8");
  assert.match(seed, /printedTestEnabled/);
  assert.equal(seed.includes("printedFlowEnabled"), false);
  const home = readFileSync(new URL("../components/PrintedHome.tsx", import.meta.url), "utf8");
  assert.equal(home.includes("portrait.webp"), false);
  assert.equal(home.includes("/styles/cartoon.webp"), false);
  assert.equal(home.includes("/styles/${"), false);
  assert.equal(home.includes("index % 2"), false);
  assert.match(home, /pet-cartoon\.webp/);
  assert.equal(home.includes("pet-watercolor.webp"), false);
  assert.match(home, /pet-pixel-art\.webp/);
  assert.match(home, /Nine looks, including keeping the photo\./);
  assert.match(home, /Kawaii, Watercolor, Anime, Sketch, Clay, and Outline/);
  const how = home.indexOf("How it works");
  const editor = home.indexOf('className="home-editor"');
  const points = home.indexOf('className="home-points"');
  assert.ok(how > 0 && how < editor && editor < points);
  assert.match(home, /Order the A5 sheet/);
  assert.match(home, /FINISHED_SHEET/);
  assert.match(home, /Free shipping in the US/);
  assert.match(home, /\$19\.99/);
  assert.equal(/print at home|sandbox|Stickaboo/i.test(home), false);
  assert.equal(home.includes("\u2014"), false);
});
