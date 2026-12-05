import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryDownloadStore } from "../lib/download-store.ts";
import { fulfillPackPurchase } from "../lib/pack-purchase.ts";
import {
  assessPayPalOrder,
  grantFromVerifiedCapture,
  paypalApiBase,
  paypalCaptureNotice,
  paypalCredentials,
  planCaptureGrant,
  verifyWebhookSignature,
  PAYPAL_LIVE_API,
  PAYPAL_SANDBOX_API,
} from "../lib/paypal.ts";
import { resetPaypalTokenCache } from "../lib/paypal-api.ts";

const ORDER = "ORDER1234567890";
const CAPTURE = "CAPTURE123456";
const PURCHASE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function order(overrides = {}) {
  const customId = overrides.customId ?? PURCHASE;
  const capture = {
    id: CAPTURE,
    status: "COMPLETED",
    custom_id: customId,
    amount: { currency_code: "USD", value: "3.99" },
    ...(overrides.capture ?? {}),
  };
  return {
    id: overrides.id ?? ORDER,
    status: overrides.status ?? "COMPLETED",
    purchase_units: [
      {
        custom_id: customId,
        amount: overrides.unitAmount ?? { currency_code: "USD", value: "3.99" },
        payments: { captures: overrides.captures ?? [capture] },
      },
    ],
  };
}

test("a completed 3.99 USD capture for our purchase id is accepted", () => {
  const result = assessPayPalOrder(order(), { orderId: ORDER, customId: PURCHASE });
  assert.deepEqual(result, { ok: true, captureId: CAPTURE, orderId: ORDER });
});

test("wrong amount, wrong currency, pending, and a custom id mismatch are refused", () => {
  assert.equal(assessPayPalOrder(order({ unitAmount: { currency_code: "USD", value: "4.00" } }), { orderId: ORDER, customId: PURCHASE }).reason, "amount");
  assert.equal(
    assessPayPalOrder(order({ capture: { amount: { currency_code: "USD", value: "1.00" } } }), { orderId: ORDER, customId: PURCHASE }).reason,
    "amount",
  );
  assert.equal(
    assessPayPalOrder(order({ unitAmount: { currency_code: "EUR", value: "3.99" } }), { orderId: ORDER, customId: PURCHASE }).reason,
    "currency",
  );
  assert.equal(assessPayPalOrder(order({ status: "APPROVED" }), { orderId: ORDER, customId: PURCHASE }).reason, "status");
  assert.equal(
    assessPayPalOrder(order({ captures: [{ id: CAPTURE, status: "PENDING", amount: { currency_code: "USD", value: "3.99" }, custom_id: PURCHASE }] }), {
      orderId: ORDER,
      customId: PURCHASE,
    }).reason,
    "status",
  );
  assert.equal(assessPayPalOrder(order({ customId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" }), { orderId: ORDER, customId: PURCHASE }).reason, "custom_id");
});

test("a repeated capture is a replay and does not grant again", () => {
  assert.deepEqual(
    planCaptureGrant({
      status: "completed",
      storedCaptureId: CAPTURE,
      storedOrderId: ORDER,
      verifiedCaptureId: CAPTURE,
      verifiedOrderId: ORDER,
    }),
    { action: "replay" },
  );
  assert.equal(
    planCaptureGrant({
      status: "completed",
      storedCaptureId: "OTHERCAPTURE1",
      storedOrderId: ORDER,
      verifiedCaptureId: CAPTURE,
      verifiedOrderId: ORDER,
    }).action,
    "reject",
  );
  assert.equal(
    planCaptureGrant({
      status: "pending",
      storedCaptureId: null,
      storedOrderId: ORDER,
      verifiedCaptureId: CAPTURE,
      verifiedOrderId: ORDER,
    }).action,
    "grant",
  );
});

test("the webhook ignores an approved order and a notice that disagrees with the GET", () => {
  assert.deepEqual(paypalCaptureNotice({ event_type: "CHECKOUT.ORDER.APPROVED", resource: { id: CAPTURE } }), { relevant: false });
  const notice = paypalCaptureNotice({
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: {
      id: CAPTURE,
      status: "COMPLETED",
      custom_id: PURCHASE,
      amount: { currency_code: "USD", value: "3.99" },
      supplementary_data: { related_ids: { order_id: ORDER } },
    },
  });
  assert.equal(notice.relevant, true);
  assert.equal(notice.incomplete, false);
  const pending = grantFromVerifiedCapture({
    notice,
    order: order({ status: "PENDING" }),
    expectedCustomId: PURCHASE,
  });
  assert.equal(pending.ok, false);
  const mismatch = grantFromVerifiedCapture({
    notice,
    order: order(),
    expectedCustomId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  });
  assert.equal(mismatch.reason, "custom_id");
  const wrongAmountNotice = paypalCaptureNotice({
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource: {
      id: CAPTURE,
      status: "COMPLETED",
      custom_id: PURCHASE,
      amount: { currency_code: "USD", value: "4.00" },
      supplementary_data: { related_ids: { order_id: ORDER } },
    },
  });
  assert.equal(grantFromVerifiedCapture({ notice: wrongAmountNotice, order: order(), expectedCustomId: PURCHASE }).reason, "amount");
});

test("webhook signature verification uses PayPal and refuses a bad certificate URL", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response(JSON.stringify({ verification_status: "SUCCESS" }), { status: 200 });
  };
  const headers = new Headers({
    "paypal-auth-algo": "SHA256withRSA",
    "paypal-cert-url": "https://api.paypal.com/v1/notifications/certs/CERT",
    "paypal-transmission-id": "tx",
    "paypal-transmission-sig": "sig",
    "paypal-transmission-time": "2026-12-05T00:00:00Z",
  });
  assert.deepEqual(
    await verifyWebhookSignature({
      webhookId: "",
      apiBase: PAYPAL_SANDBOX_API,
      accessToken: "token",
      headers,
      event: { event_type: "PAYMENT.CAPTURE.COMPLETED" },
      fetchImpl,
    }),
    { ok: false, reason: "inactive" },
  );
  assert.equal(calls, 0);

  const badCert = new Headers(headers);
  badCert.set("paypal-cert-url", "http://127.0.0.1/cert");
  assert.equal(
    (
      await verifyWebhookSignature({
        webhookId: "WH-1",
        apiBase: PAYPAL_SANDBOX_API,
        accessToken: "token",
        headers: badCert,
        event: {},
        fetchImpl,
      })
    ).reason,
    "cert",
  );
  assert.equal(calls, 0);

  assert.deepEqual(
    await verifyWebhookSignature({
      webhookId: "WH-1",
      apiBase: PAYPAL_SANDBOX_API,
      accessToken: "token",
      headers,
      event: { id: "evt" },
      fetchImpl,
    }),
    { ok: true },
  );
  assert.equal(calls, 1);

  const failed = async () => new Response(JSON.stringify({ verification_status: "FAILURE" }), { status: 200 });
  assert.equal(
    (
      await verifyWebhookSignature({
        webhookId: "WH-1",
        apiBase: PAYPAL_SANDBOX_API,
        accessToken: "token",
        headers,
        event: {},
        fetchImpl: failed,
      })
    ).reason,
    "verify",
  );
});

test("the live PayPal host is refused unless PAYPAL_ENV=live, and missing keys do not throw", () => {
  assert.equal(paypalApiBase({}), PAYPAL_SANDBOX_API);
  assert.equal(paypalApiBase({ PAYPAL_API_BASE: PAYPAL_LIVE_API }), null);
  assert.equal(paypalApiBase({ PAYPAL_API_BASE: PAYPAL_LIVE_API, PAYPAL_ENV: "live" }), PAYPAL_LIVE_API);
  assert.equal(paypalCredentials({ PAYPAL_API_BASE: PAYPAL_SANDBOX_API }), null);
  assert.equal(paypalCredentials({}), null);
});

test("capture grants once when PayPal agrees, and a second pass is a replay", async () => {
  resetPaypalTokenCache();
  const store = createMemoryDownloadStore();
  const identity = {
    deviceId: "a".repeat(32),
    ipHash: "b".repeat(64),
    userId: null,
    applyUserCap: false,
  };
  const created = await store.createPurchase(identity, Date.now());
  assert.ok(created);
  const purchaseId = created.id;
  await store.attachOrder({ purchaseId, deviceId: identity.deviceId, orderId: ORDER });
  const purchase = await store.getPurchase(purchaseId);
  const body = order({ customId: purchaseId });

  const fetchImpl = async (url, init) => {
    const href = String(url);
    if (href.endsWith("/v1/oauth2/token")) {
      return new Response(JSON.stringify({ access_token: "test-token", expires_in: 300 }), { status: 200 });
    }
    if (href.endsWith("/capture") && init?.method === "POST") {
      return new Response(JSON.stringify(body), { status: 201 });
    }
    if (href.endsWith(`/${ORDER}`)) {
      return new Response(JSON.stringify(body), { status: 200 });
    }
    return new Response("no", { status: 404 });
  };

  const env = {
    PAYPAL_CLIENT_ID: "client",
    PAYPAL_CLIENT_SECRET: "secret",
    PAYPAL_API_BASE: "http://127.0.0.1:9",
    NODE_ENV: "test",
  };
  const first = await fulfillPackPurchase({
    env,
    store,
    purchase,
    paypalOrderId: ORDER,
    deviceId: identity.deviceId,
    requireDevice: true,
    fetchImpl,
    nowMs: Date.now(),
  });
  assert.deepEqual(first, { ok: true, replay: false });
  const again = await store.getPurchase(purchaseId);
  const second = await fulfillPackPurchase({
    env,
    store,
    purchase: again,
    paypalOrderId: ORDER,
    deviceId: identity.deviceId,
    requireDevice: true,
    fetchImpl,
    nowMs: Date.now(),
  });
  assert.deepEqual(second, { ok: true, replay: true });
  const credits = await store.balance(identity, Date.now());
  assert.equal(credits.packRemaining, 5);
});

test("a capture whose GET amount is wrong does not grant", async () => {
  resetPaypalTokenCache();
  const store = createMemoryDownloadStore();
  const identity = {
    deviceId: "c".repeat(32),
    ipHash: "d".repeat(64),
    userId: null,
    applyUserCap: false,
  };
  const created = await store.createPurchase(identity, Date.now());
  await store.attachOrder({ purchaseId: created.id, deviceId: identity.deviceId, orderId: ORDER });
  const purchase = await store.getPurchase(created.id);
  const good = order({ customId: created.id });
  const bad = order({ customId: created.id, unitAmount: { currency_code: "USD", value: "4.00" } });
  const fetchImpl = async (url, init) => {
    const href = String(url);
    if (href.endsWith("/v1/oauth2/token")) {
      return new Response(JSON.stringify({ access_token: "test-token", expires_in: 300 }), { status: 200 });
    }
    if (href.endsWith("/capture")) {
      return new Response(JSON.stringify(good), { status: 201 });
    }
    return new Response(JSON.stringify(bad), { status: 200, method: init?.method });
  };
  const result = await fulfillPackPurchase({
    env: {
      PAYPAL_CLIENT_ID: "client",
      PAYPAL_CLIENT_SECRET: "secret",
      PAYPAL_API_BASE: "http://127.0.0.1:9",
      NODE_ENV: "test",
    },
    store,
    purchase,
    paypalOrderId: ORDER,
    deviceId: identity.deviceId,
    requireDevice: true,
    fetchImpl,
    nowMs: Date.now(),
  });
  assert.deepEqual(result, { ok: false, reason: "verify" });
  const after = await store.getPurchase(created.id);
  assert.equal(after.status, "pending");
});
