import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { printedCookieSecret } from "../lib/printed-test/cookie-secret.ts";
import { createPrintedOrder } from "../lib/printed-test/order.ts";
import { runStyledProof } from "../lib/printed-test/proof.ts";
import { persistPrintedSheet, redoSheet } from "../lib/sheet-order/actions.ts";
import { orderWasKept, printedFromSheet, proofPictureKept, settleStoredCapture } from "../lib/sheet-order/customer.ts";
import { printedCaptureFromNotice } from "../lib/printed-test/paypal.ts";
import { memoryOrderStore } from "../lib/sheet-order/memory-store.ts";
import { orderProofPath, orderSourcePath } from "../lib/sheet-order/store.ts";
import { mintSheetToken } from "../lib/sheet-order/token.ts";

const ledgerDir = mkdtempSync(path.join(tmpdir(), "sheetly-order-path-"));
process.env.SHEETLY_PROOF_LEDGER = path.join(ledgerDir, "ledger.json");
writeFileSync(process.env.SHEETLY_PROOF_LEDGER, JSON.stringify({ calls: 0 }));

const env = {
  DOWNLOAD_SIGNING_SECRET: "test-secret",
  SHEETLY_PRINTED_TEST: "1",
  VERCEL_ENV: "preview",
};
const now = 1_700_000_000_000;
const address = {
  fullName: "Sheetly Test",
  line1: "1 Test Street",
  line2: "",
  city: "Austin",
  state: "TX",
  postalCode: "73301",
  country: "US",
};

test("production can seal the order cookie when the signing secret is set", () => {
  assert.equal(printedCookieSecret({ VERCEL_ENV: "production" }), null);
  assert.equal(printedCookieSecret({ VERCEL_ENV: "production", DOWNLOAD_SIGNING_SECRET: "live-secret" }), "live-secret");
  assert.equal(orderWasKept({ cookie: false, store: true }), true);
  assert.equal(orderWasKept({ cookie: false, store: false }), false);
});

test("a checkout order is found again from the store with the buyer email and the photo", async () => {
  const store = memoryOrderStore();
  const created = createPrintedOrder({ look: "photo", address });
  const order = { ...created, paypalOrderId: "5O190127TN364715T" };
  const sourcePath = orderSourcePath(order.id);
  const photo = Buffer.from("jpeg-proof-bytes-0123456789abcdef");
  assert.equal(await store.writeBytes(sourcePath, photo), true);
  assert.equal(await persistPrintedSheet(store, order, { email: "person@example.com", ship: address, sourcePath }), true);
  const stored = await store.get(order.id);
  assert.equal(stored.order.buyerEmail, "person@example.com");
  assert.equal(stored.order.paypalOrderId, "5O190127TN364715T");
  assert.equal(stored.order.status, "awaiting_payment");
  const again = printedFromSheet(stored.order);
  assert.equal(again.paypalOrderId, order.paypalOrderId);
  assert.equal(again.look, "photo");
  assert.equal((await store.readBytes(sourcePath)).toString(), photo.toString());
  const settled = await settleStoredCapture(store, {
    orderId: order.id,
    paypalOrderId: order.paypalOrderId,
    captureId: "CAPTURE123",
  });
  assert.equal(settled, "saved");
  assert.equal((await store.get(order.id)).order.status, "paid");
  assert.equal((await store.get(order.id)).order.paypalCaptureId, "CAPTURE123");
});

test("a refused redo does not use the free redo, and the live cap is not the test ledger", async () => {
  const store = memoryOrderStore();
  const orderId = "8acdf235-980a-48b2-b9c3-b200003f671e";
  const proofPath = orderProofPath(orderId);
  const sourcePath = orderSourcePath(orderId);
  const jpeg = Buffer.from("jpeg-proof-bytes-0123456789abcdef");
  await store.writeBytes(proofPath, jpeg);
  await store.writeBytes(sourcePath, jpeg);
  await store.put(
    {
      id: orderId,
      status: "proof_ready",
      look: "kawaii",
      linkGeneration: 1,
      proofAttempts: 1,
      redoUsed: false,
      approvedAt: null,
      draftOpenedAt: null,
      reviewedAt: null,
      shippedAt: null,
      proofPath,
      sourcePath,
      item: "A5 sticker sheet",
      priceUsd: "19.99",
      country: "US",
      buyerEmail: "person@example.com",
      ship: address,
      paypalOrderId: null,
      paypalCaptureId: null,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    },
    null,
  );
  const token = mintSheetToken(env, orderId, 1, now);
  writeFileSync(process.env.SHEETLY_PROOF_LEDGER, JSON.stringify({ calls: 10 }));
  let looks = [];
  const capped = await redoSheet(store, token, env, now, {
    runner: async (input) => {
      looks.push(input.prompt);
      return { url: "https://v3.fal.media/files/redo.jpg" };
    },
    readImage: async () => jpeg,
  });
  assert.equal(capped.status, 429);
  assert.equal((await store.get(orderId)).order.redoUsed, false);
  writeFileSync(process.env.SHEETLY_PROOF_LEDGER, JSON.stringify({ calls: 0 }));
  const failed = await redoSheet(store, token, env, now, {
    runner: async (input) => {
      looks.push(input.prompt);
      return null;
    },
    readImage: async () => jpeg,
  });
  assert.equal(failed.ok, false);
  assert.equal((await store.get(orderId)).order.redoUsed, false);
  const done = await redoSheet(store, token, env, now, {
    runner: async (input) => {
      looks.push(input.prompt);
      return { url: "https://v3.fal.media/files/redo.jpg" };
    },
    readImage: async () => Buffer.from("redrawn-proof-bytes-0123456789abcd"),
  });
  assert.equal(done.changed, true);
  assert.equal((await store.get(orderId)).order.look, "kawaii");
  assert.equal(looks.length, 2);
  assert.equal(looks.every((prompt) => prompt.includes("kawaii")), true);
  const launch = await runStyledProof({
    env: { VERCEL_ENV: "production", SHEETLY_PRINTED_LAUNCH: "1" },
    look: "anime",
    bytes: jpeg,
    usedCalls: 10,
    runner: async () => ({ url: "https://v3.fal.media/files/live.jpg" }),
  });
  assert.equal(launch.ok, true);
});

test("a failed blob proof write does not mark the proof ready", async () => {
  assert.equal(proofPictureKept({ store: true, blobWritten: false }), false);
  assert.equal(proofPictureKept({ store: true, blobWritten: true }), true);
  assert.equal(proofPictureKept({ store: false, blobWritten: false }), false);
  assert.equal(proofPictureKept({ store: false, blobWritten: true }), false);
  const store = memoryOrderStore();
  const orderId = "8acdf235-980a-48b2-b9c3-b200003f671e";
  const proofPath = orderProofPath(orderId);
  const sourcePath = orderSourcePath(orderId);
  const jpeg = Buffer.from("jpeg-proof-bytes-0123456789abcdef");
  await store.writeBytes(proofPath, jpeg);
  await store.writeBytes(sourcePath, jpeg);
  await store.put(
    {
      id: orderId,
      status: "proof_ready",
      look: "photo",
      linkGeneration: 1,
      proofAttempts: 1,
      redoUsed: false,
      approvedAt: null,
      draftOpenedAt: null,
      reviewedAt: null,
      shippedAt: null,
      proofPath,
      sourcePath,
      item: "A5 sticker sheet",
      priceUsd: "19.99",
      country: "US",
      buyerEmail: "person@example.com",
      ship: address,
      paypalOrderId: null,
      paypalCaptureId: null,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    },
    null,
  );
  const token = mintSheetToken(env, orderId, 1, now);
  const failing = {
    ...store,
    writeBytes: async () => false,
  };
  const missed = await redoSheet(failing, token, env, now, {
    runner: async () => {
      throw new Error("original look does not call the model");
    },
  });
  assert.equal(missed.ok, false);
  assert.equal(missed.status, 503);
  assert.equal((await store.get(orderId)).order.redoUsed, false);
  assert.equal((await store.get(orderId)).order.proofAttempts, 1);
  const proof = readFileSync(new URL("../app/api/printed-test/proof/route.ts", import.meta.url), "utf8");
  assert.ok(proof.indexOf("The proof could not be kept.") < proof.indexOf("runStyledProof({"));
  assert.ok(proof.indexOf("proofPictureKept(") < proof.indexOf("markProofReady("));
  assert.equal(proof.includes("legacyOk"), false);
  const sheet = readFileSync(new URL("../app/api/my-sheet/[token]/route.ts", import.meta.url), "utf8");
  assert.ok(sheet.indexOf("if (!store)") < sheet.indexOf("redoSheet(store"));
});

test("a printed webhook capture has to match a fetched 19.99 USD order", () => {
  const orderId = "5O190127TN364715T";
  const customId = "3674c4ee-99fe-4427-917c-3519195e97e2";
  const notice = {
    relevant: true,
    incomplete: false,
    orderId,
    captureId: "CAP1",
    customId,
    amount: "19.99",
    currency: "USD",
    status: "COMPLETED",
  };
  const fetched = {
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
  assert.equal(printedCaptureFromNotice({ notice, order: fetched, expectedCustomId: customId }).ok, true);
  assert.equal(printedCaptureFromNotice({ notice: { ...notice, amount: "3.99" }, order: fetched, expectedCustomId: customId }).ok, false);
  assert.equal(printedCaptureFromNotice({ notice, order: null, expectedCustomId: customId }).ok, false);
  const route = readFileSync(new URL("../app/api/paypal/webhook/route.ts", import.meta.url), "utf8");
  const getOrder = route.indexOf("await paypalGetOrder");
  const branch = route.indexOf("printedCaptureFromNotice({");
  const settle = route.indexOf("await settleStoredCapture");
  assert.ok(getOrder > 0 && getOrder < branch && branch < settle);
});

test("checkout mail uses the stored buyer, and the print file is the A5 sheet", () => {
  const capture = readFileSync(new URL("../app/api/printed-test/capture/route.ts", import.meta.url), "utf8");
  const proof = readFileSync(new URL("../app/api/printed-test/proof/route.ts", import.meta.url), "utf8");
  assert.match(capture, /email: buyerEmail/);
  assert.match(proof, /email: await buyerEmail\(\)/);
  assert.match(proof, /current\.look === "photo"/);
  assert.match(proof, /orderProofPath/);
  const printRoute = readFileSync(new URL("../app/api/my-sheet/[token]/print/route.ts", import.meta.url), "utf8");
  assert.match(printRoute, /buildPrintSheet/);
  assert.match(printRoute, /image\/png/);
  const home = readFileSync(new URL("../components/PrintedHome.tsx", import.meta.url), "utf8");
  assert.match(home, /pet-cartoon\.webp/);
  assert.match(home, /Nine looks, including keeping the photo\./);
});
