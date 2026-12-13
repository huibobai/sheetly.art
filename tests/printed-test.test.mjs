import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { test } from "node:test";
import { parseUsAddress } from "../lib/printed-test/address.ts";
import { printedDatabaseBlocked, printedTestEnabled } from "../lib/printed-test/gate.ts";
import { allowPrintedRecipient, deliverPrintedMessage, printedMessage, printedOrderHref, sendPrintedMessage, sendSheetActionMails, sheetActionMailKinds } from "../lib/printed-test/email.ts";
import { resendOrderMails } from "../lib/printed-test/resend-emails.ts";
import { approveForReview, createPrintedOrder, markPaid, maySubmitForFulfilment, proofStep } from "../lib/printed-test/order.ts";
import { assessPrintedPayPalOrder, printedCheckoutBody, printedPaypalCredentials } from "../lib/printed-test/paypal.ts";
import { buildPrintSheet, buildStickerPng, printLayout, readPrintSpec } from "../lib/printed-test/print-file.ts";
import { proofImageHref, publicTestImageAllowed, putProofJpeg, readFalImage, PUBLIC_TEST_IMAGE_URL } from "../lib/printed-test/proof-file.ts";
import { createDraftAndDelete, createUnconfirmedDraft, printfulDraftPayload } from "../lib/printed-test/printful.ts";
import { reserveProofCall } from "../lib/printed-test/proof.ts";
import { openOrders, sealOrders } from "../lib/printed-test/seal.ts";
import { PAYPAL_LIVE_API, PAYPAL_SANDBOX_API } from "../lib/paypal.ts";
import { isBlockedOrderPath } from "../lib/launch.ts";

const address = {
  fullName: "Sheetly Test",
  line1: "1 Test Street",
  line2: "",
  city: "Austin",
  state: "TX",
  postalCode: "73301",
  country: "US",
};

test("the printed test stays off in production and off the public checkout paths", () => {
  assert.equal(printedTestEnabled({}), false);
  assert.equal(printedTestEnabled({ SHEETLY_PRINTED_TEST: "1" }), true);
  assert.equal(printedTestEnabled({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "production" }), false);
  assert.equal(printedTestEnabled({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "preview" }), true);
  for (const path of ["/checkout", "/order", "/orders", "/orders/1", "/buy", "/cart", "/pay", "/payment", "/payments", "/api/checkout", "/api/order", "/api/orders/abc"]) {
    assert.equal(isBlockedOrderPath(path), true, path);
  }
  for (const path of ["/printed-test", "/my-sheet", "/my-sheet/signed-token", "/api/my-sheet", "/api/my-sheet/signed-token", "/ordering", "/order-sheet"]) {
    assert.equal(isBlockedOrderPath(path), false, path);
  }
  assert.equal(printedDatabaseBlocked("https://kryvetmamtmjoognrtuj.supabase.co"), true);
  assert.equal(printedDatabaseBlocked("https://rufxzlbcewgzjwwpdsfw.supabase.co"), true);
  assert.equal(printedDatabaseBlocked("https://jbgvcoqjqdojbfezndwt.supabase.co"), true);
  assert.equal(printedDatabaseBlocked(undefined), true);
});

test("a US address is required and other countries are refused", () => {
  assert.equal(parseUsAddress(address).ok, true);
  assert.equal(parseUsAddress({ ...address, country: "CA" }).ok, false);
  assert.equal(parseUsAddress({ ...address, state: "ZZ" }).ok, false);
  assert.equal(parseUsAddress({ ...address, postalCode: "733" }).ok, false);
});

test("sandbox checkout is 19.99 USD and the live host is refused", () => {
  const body = printedCheckoutBody({
    purchaseId: "11111111-1111-1111-1111-111111111111",
    returnUrl: "https://preview.example/printed-test/return",
    cancelUrl: "https://preview.example/printed-test/return?cancel=1",
    address,
  });
  assert.equal(body.purchase_units[0].amount.value, "19.99");
  assert.equal(body.purchase_units[0].amount.currency_code, "USD");
  assert.equal(body.purchase_units[0].shipping.address.country_code, "US");
  assert.equal(body.payment_source.paypal.experience_context.shipping_preference, "SET_PROVIDED_ADDRESS");
  assert.equal(printedPaypalCredentials({}), null);
  assert.equal(
    printedPaypalCredentials({
      PAYPAL_CLIENT_ID: "client",
      PAYPAL_CLIENT_SECRET: "secret",
      PAYPAL_ENV: "live",
      PAYPAL_API_BASE: PAYPAL_SANDBOX_API,
    }),
    null,
  );
  assert.equal(
    printedPaypalCredentials({
      PAYPAL_CLIENT_ID: "client",
      PAYPAL_CLIENT_SECRET: "secret",
      PAYPAL_API_BASE: PAYPAL_LIVE_API,
      PAYPAL_ENV: "live",
      VERCEL_ENV: "preview",
    }),
    null,
  );
  assert.equal(
    printedPaypalCredentials({
      PAYPAL_CLIENT_ID: "client",
      PAYPAL_CLIENT_SECRET: "secret",
      VERCEL_ENV: "production",
    }),
    null,
  );
  const ready = printedPaypalCredentials({
    PAYPAL_CLIENT_ID: "client",
    PAYPAL_CLIENT_SECRET: "secret",
    VERCEL_ENV: "preview",
  });
  assert.equal(ready && ready.base, PAYPAL_SANDBOX_API);
});

test("a capture must be a completed 19.99 USD payment for our id", () => {
  const orderId = "PAYPALORDER1";
  const customId = "11111111-1111-1111-1111-111111111111";
  const completed = {
    id: orderId,
    status: "COMPLETED",
    purchase_units: [
      {
        custom_id: customId,
        amount: { currency_code: "USD", value: "19.99" },
        payments: { captures: [{ id: "CAP1", status: "COMPLETED", amount: { currency_code: "USD", value: "19.99" } }] },
      },
    ],
  };
  assert.equal(assessPrintedPayPalOrder(completed, { orderId, customId }).ok, true);
  const packPrice = structuredClone(completed);
  packPrice.purchase_units[0].amount.value = "3.99";
  packPrice.purchase_units[0].payments.captures[0].amount.value = "3.99";
  assert.equal(assessPrintedPayPalOrder(packPrice, { orderId, customId }).ok, false);
});

test("approval parks the order and never submits it", () => {
  const created = createPrintedOrder({ look: "cartoon", address });
  created.paypalOrderId = "PAYPALORDER1";
  assert.equal(proofStep(created, "generate"), null);
  const paid = markPaid(created, { paypalOrderId: "PAYPALORDER1", captureId: "CAP1" });
  assert.ok(paid);
  assert.equal(paid.order.status, "paid");
  assert.equal(proofStep(paid.order, "generate"), "generate");
  assert.equal(proofStep(paid.order, "redo"), null);
  const ready = { ...paid.order, status: "proof_ready", proofAttempts: 1 };
  assert.equal(proofStep(ready, "redo"), "redo");
  const reviewed = approveForReview(ready);
  assert.equal(reviewed && reviewed.status, "in_review");
  assert.equal(proofStep(reviewed, "generate"), null);
  assert.equal(proofStep(reviewed, "redo"), null);
  assert.equal(maySubmitForFulfilment(), false);
  const again = markPaid(paid.order, { paypalOrderId: "PAYPALORDER1", captureId: "CAP1" });
  assert.equal(again && again.replay, true);
});

test("the proof cap stops at 10 calls and 40 cents", () => {
  assert.equal(reserveProofCall(9).ok, true);
  assert.equal(reserveProofCall(10).ok, false);
  assert.deepEqual(reserveProofCall(9), { ok: true, calls: 10, spendUsd: 0.4 });
});

test("preview order links use the branch host and production never uses the preview path", () => {
  const orderId = "6999e155-1362-4875-aeac-a432c40ee709";
  const branch = "sheetly-art-git-feat-printed-only-test-brain-stock.vercel.app";
  const env = {
    SHEETLY_PRINTED_TEST: "1",
    VERCEL_ENV: "preview",
    VERCEL_BRANCH_URL: branch,
    VERCEL_URL: "sheetly-c9efr3faa-brain-stock.vercel.app",
    NEXT_PUBLIC_SITE_URL: "https://www.sheetly.art",
    DOWNLOAD_SIGNING_SECRET: "test-secret",
  };
  const requestUrl = `https://${env.VERCEL_URL}/api/printed-test/capture?_vercel_share=share-token&order=${orderId}`;
  for (const kind of ["paid", "proof_ready", "approved", "in_review"]) {
    const message = printedMessage(kind, orderId, env, requestUrl, 1_700_000_000_000);
    const href = message.text.match(/Your order: (\S+)/)?.[1];
    assert.ok(href);
    const url = new URL(href);
    assert.equal(url.host, branch);
    assert.equal(url.pathname.startsWith("/my-sheet/"), true);
    assert.equal(url.search, "");
    assert.equal(href.includes("_vercel_share"), false);
    assert.equal(href.includes("/printed-test"), false);
    assert.equal(message.html.includes(href), true);
    assert.equal(message.text.includes("www.sheetly.art"), false);
  }
  const fromRequest = printedOrderHref(
    { VERCEL_ENV: "preview", VERCEL_URL: "sheetly-c9efr3faa-brain-stock.vercel.app", DOWNLOAD_SIGNING_SECRET: "test-secret" },
    orderId,
    `https://${branch}/printed-test/return?order=other&_vercel_share=share-token`,
    1_700_000_000_000,
  );
  assert.equal(new URL(fromRequest).host, branch);
  assert.equal(fromRequest.includes("_vercel_share"), false);
  const deploymentOnly = printedOrderHref(
    { VERCEL_ENV: "preview", VERCEL_URL: "sheetly-c9efr3faa-brain-stock.vercel.app", DOWNLOAD_SIGNING_SECRET: "test-secret" },
    orderId,
    undefined,
    1_700_000_000_000,
  );
  assert.equal(new URL(deploymentOnly).host, "sheetly-c9efr3faa-brain-stock.vercel.app");
  const production = printedMessage("paid", orderId, {
    SHEETLY_PRINTED_TEST: "1",
    VERCEL_ENV: "production",
    NEXT_PUBLIC_SITE_URL: "https://www.sheetly.art",
    VERCEL_BRANCH_URL: branch,
    DOWNLOAD_SIGNING_SECRET: "test-secret",
  }, undefined, 1_700_000_000_000);
  const productionHref = production.text.match(/Your order: (\S+)/)?.[1];
  assert.ok(productionHref);
  assert.equal(new URL(productionHref).origin, "https://www.sheetly.art");
  assert.equal(new URL(productionHref).pathname.startsWith("/my-sheet/"), true);
  assert.equal(production.text.includes("/printed-test"), false);
  assert.equal(production.html.includes("/printed-test"), false);
  assert.equal(production.text.includes("_vercel_share"), false);
  assert.equal(printedOrderHref({ VERCEL_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://www.sheetly.art" }, orderId), null);
});

test("launch order mail stays locked to the test inbox and names the order", async () => {
  const env = {
    SHEETLY_PRINTED_TEST: "1",
    VERCEL_ENV: "preview",
    VERCEL_BRANCH_URL: "preview.example",
    NEXT_PUBLIC_SITE_URL: "https://www.sheetly.art",
    DOWNLOAD_SIGNING_SECRET: "test-secret",
  };
  const orderId = "6999e155-1362-4875-aeac-a432c40ee709";
  for (const kind of ["paid", "proof_ready", "approved", "in_review"]) {
    const message = printedMessage(kind, orderId, env);
    assert.equal(message.to, "delivered@resend.dev");
    assert.match(message.subject, /^Sheetly test: /);
    assert.match(message.text, new RegExp(`Order ${orderId}`));
    assert.match(message.text, /A5 sticker sheet, \$19\.99 shipped, US\./);
    assert.match(message.text, /Questions\? contact@sheetly\.art/);
    assert.match(message.text, /We do not take physical returns/);
    assert.match(message.text, /21 days of delivery/);
    assert.match(message.text, /print provider accepts the claim/);
    assert.match(message.html, /https:\/\/preview\.example\/my-sheet\//);
    assert.equal(message.html.includes("/printed-test"), false);
    assert.equal(message.text.includes("_vercel_share"), false);
    assert.equal(message.text.endsWith("Sheetly"), true);
    assert.equal(message.html.includes("BrainStock"), false);
    assert.equal(message.text.includes("BrainStock"), false);
    assert.equal(/\bphone\b/i.test(message.text), false);
  }
  const old = printedMessage("paid", orderId, {});
  assert.match(old.text, /The sandbox payment for the printed sheet test was received/);
  assert.equal(old.text.includes("contact@sheetly.art"), false);
  const production = printedMessage("paid", orderId, { SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "production" });
  assert.match(production.text, /We received your payment/);
  assert.equal(production.text.includes("/printed-test"), false);
  assert.equal(production.text.includes("/my-sheet/"), false);
});

test("the resend route stays closed in production and only writes the test inbox", async () => {
  const orderId = "6999e155-1362-4875-aeac-a432c40ee709";
  const preview = { SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "preview", RESEND_API_KEY: "re_secret_value", NEXT_PUBLIC_SITE_URL: "https://preview.example" };
  let called = 0;
  const closed = await resendOrderMails({
    orderId,
    orders: [],
    env: { SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "production", RESEND_API_KEY: "re_secret_value" },
    fetchImpl: async () => {
      called += 1;
      return new Response("{}", { status: 200 });
    },
    now: 1,
  });
  assert.equal(closed.status, 404);
  const off = await resendOrderMails({
    orderId,
    orders: [],
    env: {},
    fetchImpl: async () => {
      called += 1;
      return new Response("{}", { status: 200 });
    },
    now: 2,
  });
  assert.equal(off.status, 404);
  assert.equal(called, 0);
  const other = createPrintedOrder({ look: "photo", address });
  const missing = await resendOrderMails({
    orderId,
    orders: [other],
    env: preview,
    fetchImpl: async () => {
      called += 1;
      return new Response("{}", { status: 200 });
    },
    now: 3,
  });
  assert.equal(missing.status, 400);
  assert.equal(called, 0);
  const recipients = [];
  const sent = await resendOrderMails({
    orderId,
    orders: [],
    env: preview,
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      recipients.push(body.to[0]);
      return new Response(JSON.stringify({ id: "email_123" }), { status: 200 });
    },
    now: 10_000,
  });
  assert.equal(sent.status, 200);
  assert.equal(sent.body.mails.length, 4);
  assert.deepEqual(recipients, ["delivered@resend.dev", "delivered@resend.dev", "delivered@resend.dev", "delivered@resend.dev"]);
  assert.deepEqual(
    sent.body.mails.map((mail) => mail.kind),
    ["payment", "proof_ready", "approved", "in_review"],
  );
  const again = await resendOrderMails({
    orderId,
    orders: [],
    env: preview,
    fetchImpl: async () => {
      called += 1;
      return new Response("{}", { status: 200 });
    },
    now: 10_000 + 1_000,
  });
  assert.equal(again.status, 429);
  assert.equal(called, 0);
  const owned = createPrintedOrder({ look: "photo", address });
  const ownedSend = await resendOrderMails({
    orderId: owned.id,
    orders: [owned],
    env: preview,
    fetchImpl: async () => new Response(JSON.stringify({ id: "email_owned" }), { status: 200 }),
    now: 80_000,
  });
  assert.equal(ownedSend.status, 200);
  assert.equal(ownedSend.body.mails.length, 4);
  assert.equal(ownedSend.body.mails.every((mail) => mail.resendId === "email_owned"), true);
  const unread = await resendOrderMails({
    orderId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    orders: null,
    env: preview,
    fetchImpl: async () => new Response(JSON.stringify({ id: "email_unread" }), { status: 200 }),
    now: 90_000,
  });
  assert.equal(unread.status, 200);
  assert.equal(unread.body.mails.length, 4);
  const message = printedMessage("paid", orderId, preview);
  const logs = [];
  const original = console.error;
  console.error = (...args) => {
    logs.push(args);
  };
  try {
    const failed = await deliverPrintedMessage({ ...message, to: "person@example.com" }, orderId, preview, async () => {
      throw new Error("should not send");
    });
    assert.equal(failed.result, "refused");
    const logged = await deliverPrintedMessage(message, orderId, preview, async () => {
      return new Response(JSON.stringify({ name: "validation_error", message: "The recipient is not allowed." }), { status: 422 });
    });
    assert.equal(logged.ok, false);
    assert.equal(logged.errorName, "validation_error");
    assert.equal(logged.status, 422);
  } finally {
    console.error = original;
  }
  const line = JSON.stringify(logs);
  assert.match(line, /6999e155-1362-4875-aeac-a432c40ee709/);
  assert.match(line, /payment/);
  assert.match(line, /422/);
  assert.match(line, /validation_error/);
  assert.equal(line.includes("re_secret_value"), false);
  assert.equal(line.includes("authorization"), false);
  const source = readFileSync(new URL("../app/api/printed-test/resend-emails/route.ts", import.meta.url), "utf8");
  const helper = readFileSync(new URL("../lib/printed-test/resend-emails.ts", import.meta.url), "utf8");
  for (const file of [source, helper]) {
    assert.equal(file.includes("@fal-ai"), false);
    assert.equal(file.includes("fal.media"), false);
    assert.equal(file.includes("runStyledProof"), false);
    assert.equal(file.includes("printful"), false);
    assert.equal(file.includes("paypal"), false);
  }
});

test("cookie and my-sheet actions send the same mails, and a second approve does not", async () => {
  const orderId = "3674c4ee-99fe-4427-917c-3519195e97e2";
  const env = {
    SHEETLY_PRINTED_TEST: "1",
    VERCEL_ENV: "preview",
    RESEND_API_KEY: "re_test_value",
    DOWNLOAD_SIGNING_SECRET: "test-secret",
    VERCEL_BRANCH_URL: "preview.example",
  };
  async function sent(action, changed) {
    const kinds = [];
    const tos = [];
    await sendSheetActionMails({
      action,
      orderId,
      env,
      changed,
      fetchImpl: async (_url, init) => {
        const headers = init.headers;
        const key = typeof headers.get === "function" ? headers.get("idempotency-key") : headers["idempotency-key"];
        const prefix = "printed-test-";
        const suffix = `-${orderId}`;
        kinds.push(String(key).slice(prefix.length, String(key).length - suffix.length));
        tos.push(JSON.parse(init.body).to[0]);
        return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
      },
    });
    return { kinds, tos };
  }
  assert.deepEqual(sheetActionMailKinds("approve"), ["approved", "in_review"]);
  assert.deepEqual(sheetActionMailKinds("redo"), ["proof_ready"]);
  assert.deepEqual(sheetActionMailKinds("generate"), ["proof_ready"]);
  assert.deepEqual(sheetActionMailKinds("paid"), ["paid"]);
  const approved = await sent("approve", true);
  assert.deepEqual(approved.kinds, ["approved", "in_review", "review-notice"]);
  assert.deepEqual(approved.tos, ["delivered@resend.dev", "delivered@resend.dev", "delivered@resend.dev"]);
  const again = await sent("approve", false);
  assert.deepEqual(again.kinds, []);
  const redo = await sent("redo", true);
  assert.deepEqual(redo.kinds, ["proof_ready"]);
  assert.deepEqual((await sent("redo", false)).kinds, []);
  assert.deepEqual((await sent("generate", true)).kinds, ["proof_ready"]);
  assert.deepEqual((await sent("paid", true)).kinds, ["paid"]);
  const proof = readFileSync(new URL("../app/api/printed-test/proof/route.ts", import.meta.url), "utf8");
  const sheet = readFileSync(new URL("../app/api/my-sheet/[token]/route.ts", import.meta.url), "utf8");
  const capture = readFileSync(new URL("../app/api/printed-test/capture/route.ts", import.meta.url), "utf8");
  for (const source of [proof, sheet, capture]) {
    assert.equal(source.includes("sendSheetActionMails"), true);
    assert.equal(source.includes("sendPrintedMessage"), false);
  }
  assert.match(sheet, /changed: result\.changed/);
  assert.equal(proof.includes("@fal-ai"), false);
});

test("order mail goes only to the Resend test inbox and the footer is the site title", async () => {
  const message = printedMessage("paid", "11111111-1111-1111-1111-111111111111");
  assert.equal(message.to, "delivered@resend.dev");
  assert.equal(message.text.endsWith("Sheetly"), true);
  assert.match(message.html, /<p>Sheetly<\/p>/);
  assert.equal(message.html.includes("BrainStock"), false);
  assert.equal(allowPrintedRecipient("person@example.com"), false);
  let called = false;
  const refused = await sendPrintedMessage({ ...message, to: "person@example.com" }, { RESEND_API_KEY: "re_test" }, async () => {
    called = true;
    return new Response("{}", { status: 200 });
  });
  assert.equal(refused, "refused");
  assert.equal(called, false);
  const skipped = await sendPrintedMessage(message, {}, async () => new Response("{}", { status: 200 }));
  assert.equal(skipped, "skipped");
});

test("a print file is A5 at 300 DPI in sRGB with gaps inside the border", async () => {
  const layout = printLayout();
  assert.equal(layout.widthPx, 1749);
  assert.equal(layout.heightPx, 2481);
  assert.equal(layout.dpi, 300);
  assert.equal(layout.cells.length, 4);
  for (let i = 0; i < layout.cells.length; i += 1) {
    const cell = layout.cells[i];
    assert.ok(cell.left >= layout.borderPx);
    assert.ok(cell.top >= layout.borderPx);
    assert.ok(cell.left + cell.width <= layout.widthPx - layout.borderPx);
    assert.ok(cell.top + cell.height <= layout.heightPx - layout.borderPx);
    for (let j = i + 1; j < layout.cells.length; j += 1) {
      const other = layout.cells[j];
      const separated =
        cell.left + cell.width + layout.gapPx <= other.left ||
        other.left + other.width + layout.gapPx <= cell.left ||
        cell.top + cell.height + layout.gapPx <= other.top ||
        other.top + other.height + layout.gapPx <= cell.top;
      assert.equal(separated, true);
    }
  }
  const width = 220;
  const height = 220;
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const dx = x - 110;
      const dy = y - 110;
      const inside = dx * dx + dy * dy < 55 * 55;
      raw[index] = inside ? 200 : 120;
      raw[index + 1] = inside ? 40 : 150;
      raw[index + 2] = inside ? 40 : 170;
      raw[index + 3] = 255;
    }
  }
  const source = await sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
  const png = await buildPrintSheet(source);
  const spec = await readPrintSpec(png);
  assert.equal(spec.width, 1749);
  assert.equal(spec.height, 2481);
  assert.equal(spec.dpi, 300);
  assert.equal(spec.space, "srgb");
  assert.equal(spec.hasAlpha, true);
  const decoded = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(decoded.info.channels, 4);
  assert.equal(decoded.data[3], 0, "sheet corner is transparent");
  let red = 0;
  let white = 0;
  let blue = 0;
  for (let index = 0; index < decoded.data.length; index += 4) {
    const r = decoded.data[index];
    const g = decoded.data[index + 1];
    const b = decoded.data[index + 2];
    const a = decoded.data[index + 3];
    if (a < 200) {
      continue;
    }
    if (r > 160 && g < 90 && b < 90) {
      red += 1;
    } else if (r > 230 && g > 230 && b > 230) {
      white += 1;
    } else if (r < 150 && g > 120 && b > 140) {
      blue += 1;
    }
  }
  assert.ok(red > 100, "subject remains");
  assert.ok(white > 100, "white die-cut border remains");
  assert.equal(blue, 0, "background is gone");
});

test("a print cutout drops a pale ledge and a dark line under the subject", async () => {
  const width = 180;
  const height = 240;
  const raw = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const dx = x - 90;
      const dy = y - 110;
      const body = (dx * dx) / (46 * 46) + (dy * dy) / (70 * 70) < 1;
      const ledge = y >= 176 && y <= 210 && x >= 40 && x <= 150;
      const line = y >= 168 && y <= 172 && x >= 55 && x <= 130;
      raw[index + 3] = 255;
      if (body) {
        raw[index] = 150;
        raw[index + 1] = 90;
        raw[index + 2] = 40;
      } else if (line) {
        raw[index] = 28;
        raw[index + 1] = 28;
        raw[index + 2] = 30;
      } else if (ledge) {
        raw[index] = 226;
        raw[index + 1] = 224;
        raw[index + 2] = 218;
      } else {
        raw[index] = 150;
        raw[index + 1] = 186;
        raw[index + 2] = 214;
      }
    }
  }
  const source = await sharp(raw, { raw: { width, height, channels: 4 } }).png().toBuffer();
  const sticker = await buildStickerPng(source);
  const decoded = await sharp(sticker).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let pale = 0;
  let dark = 0;
  let fur = 0;
  for (let index = 0; index < decoded.data.length; index += 4) {
    const red = decoded.data[index];
    const green = decoded.data[index + 1];
    const blue = decoded.data[index + 2];
    const alpha = decoded.data[index + 3];
    if (alpha < 200) {
      continue;
    }
    if (red > 245 && green > 245 && blue > 245) {
      continue;
    }
    if (red > 200 && green > 200 && blue > 190) {
      pale += 1;
    }
    if (red < 50 && green < 50 && blue < 55) {
      dark += 1;
    }
    if (red > 110 && red < 190 && green > 60 && green < 130 && blue < 80) {
      fur += 1;
    }
  }
  assert.equal(pale, 0);
  assert.equal(dark, 0);
  assert.ok(fur > 200);
});

test("a proof picture is copied from the fal host and shown from this site", async () => {
  assert.match(proofImageHref("52a04b4b-d58e-423b-9c13-4f00f09f9eea"), /^\/api\/printed-test\/proof-image\?order=/);
  let called = false;
  const refused = await readFalImage("https://example.com/proof.jpg", async () => {
    called = true;
    return new Response(new Uint8Array(64));
  });
  assert.equal(refused, null);
  assert.equal(called, false);
  const bytes = new Uint8Array(64);
  bytes[0] = 0xff;
  const copied = await readFalImage("https://v3.fal.media/files/proof.jpg", async () => new Response(bytes));
  assert.equal(copied?.length, 64);
  const source = readFileSync(new URL("../app/api/printed-test/proof/route.ts", import.meta.url), "utf8");
  assert.match(source, /readFalImage\(proof\.url\)/);
  assert.match(source, /proofImageHref\(orderId\)/);
  assert.equal(source.includes("proofUrl = proof.url"), false);
  assert.match(source, /step: "bucket"/);
  assert.match(source, /step: "download"/);
  const sample = readFileSync(new URL("../app/api/printed-test/proof-sample/route.ts", import.meta.url), "utf8");
  assert.equal(sample.includes("@fal-ai"), false);
  assert.equal(sample.includes("fal.media"), false);
  assert.equal(sample.includes("runStyledProof"), false);
  const imageRoute = readFileSync(new URL("../app/api/printed-test/proof-image/route.ts", import.meta.url), "utf8");
  assert.match(imageRoute, /printed-test proof route/);
  const trace = readFileSync(new URL("../app/api/printed-test/proof-trace/route.ts", import.meta.url), "utf8");
  assert.match(trace, /printed-test proof display/);
});

test("a public test picture is allowed only behind the preview flag", async () => {
  assert.equal(publicTestImageAllowed({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "preview", NODE_ENV: "production" }, PUBLIC_TEST_IMAGE_URL), true);
  assert.equal(publicTestImageAllowed({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "preview" }, PUBLIC_TEST_IMAGE_URL), true);
  assert.equal(publicTestImageAllowed({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "production" }, PUBLIC_TEST_IMAGE_URL), false);
  assert.equal(publicTestImageAllowed({ SHEETLY_PRINTED_TEST: "1" }, "https://v3.fal.media/files/proof.jpg"), false);
  assert.equal(publicTestImageAllowed({}, PUBLIC_TEST_IMAGE_URL), false);
  const blocked = await putProofJpeg(
    { NEXT_PUBLIC_SUPABASE_URL: "https://rufxzlbcewgzjwwpdsfw.supabase.co" },
    "11111111-1111-1111-1111-111111111111",
    Buffer.alloc(64),
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.supabase, "blocked");
  assert.equal(blocked.blob, "unset");
});

test("Printful drafts stay unconfirmed and are deleted, or not sent at all", async () => {
  const payload = printfulDraftPayload({
    orderId: "11111111-1111-1111-1111-111111111111",
    address,
    fileUrl: "https://example.invalid/printed-test.png",
  });
  assert.equal(payload.confirm, false);
  assert.equal(payload.items[0].variant_id, 12917);
  const dry = await createDraftAndDelete({ token: "", payload });
  assert.equal(dry.mode, "dry-run");
  assert.equal(dry.created, 0);
  assert.deepEqual(dry.scopes, ["orders"]);
  const calls = [];
  const deleted = await createDraftAndDelete({
    token: "token-value-not-logged",
    payload,
    fetchImpl: async (url, init) => {
      calls.push({ url: String(url), method: init && init.method, body: init && init.body });
      if (String(url).endsWith("/orders") && init && init.method === "POST") {
        return new Response(JSON.stringify({ result: { id: 42, status: "draft" } }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    },
  });
  assert.equal(deleted.mode, "deleted");
  assert.equal(deleted.created, 1);
  assert.equal(deleted.deleted, 1);
  assert.equal(calls.some((call) => String(call.url).includes("/confirm")), false);
  assert.equal(JSON.parse(calls[0].body).confirm, false);
  const source = readFileSync(new URL("../lib/printed-test/printful.ts", import.meta.url), "utf8");
  assert.equal(source.includes("/confirm"), false);
  const printRoute = readFileSync(new URL("../app/api/printed-test/print/route.ts", import.meta.url), "utf8");
  assert.equal(printRoute.includes("PRINTFUL_API_TOKEN"), false);
  const draftRoute = readFileSync(new URL("../app/api/printed-test/printful-draft/route.ts", import.meta.url), "utf8");
  assert.equal(draftRoute.includes("/confirm"), false);
  assert.equal(draftRoute.includes("@fal-ai"), false);
  assert.equal(draftRoute.includes("fal.media"), false);
  assert.equal(draftRoute.includes("runStyledProof"), false);
  const draftCalls = [];
  const seen = await createUnconfirmedDraft({
    token: "token-value-not-logged",
    payload,
    fetchImpl: async (url, init) => {
      const headers = init && init.headers ? init.headers : {};
      draftCalls.push({
        url: String(url),
        method: init && init.method,
        body: init && init.body,
        authorization: headers.authorization || "",
      });
      return new Response(JSON.stringify({ result: { id: 77, status: "draft", costs: { currency: "USD", total: "19.99" } } }), { status: 200 });
    },
  });
  assert.equal(seen.id, 77);
  assert.equal(seen.status, "draft");
  assert.equal(seen.costs && seen.costs.total, "19.99");
  assert.equal(draftCalls.length, 1);
  assert.equal(draftCalls[0].url, "https://api.printful.com/orders");
  assert.equal(draftCalls[0].method, "POST");
  assert.equal(JSON.parse(draftCalls[0].body).confirm, false);
  assert.equal(JSON.parse(draftCalls[0].body).items[0].variant_id, 12917);
  assert.equal(String(draftCalls[0].authorization).includes("token-value-not-logged"), true);
  const flow = readFileSync(new URL("../components/PrintedTestFlow.tsx", import.meta.url), "utf8");
  assert.equal(flow.includes("/api/generate"), false);
  assert.equal(flow.includes("fal-ai"), false);
  assert.equal(flow.includes("fal.subscribe"), false);
});

test("the order cookie round-trips", () => {
  const order = createPrintedOrder({ look: "photo", address });
  const token = sealOrders([order], "test-secret");
  const opened = openOrders(token, "test-secret");
  assert.equal(opened && opened[0].id, order.id);
  assert.equal(openOrders(token, "other-secret"), null);
});
