import assert from "node:assert/strict";
import { test } from "node:test";
import { createWaitlistLimiter, WAITLIST_CHECK_INBOX, WAITLIST_INVALID_EMAIL, WAITLIST_RATE_LIMIT } from "../lib/waitlist.ts";
import {
  DEFAULT_WAITLIST_FROM,
  EMAIL_FOOTER,
  STICKER_MAKER_URL,
  confirmMessage,
  sendWaitlistEmail,
  welcomeMessage,
} from "../lib/waitlist-email.ts";
import { confirmResendAllowed } from "../lib/welcome-series.ts";
import { confirmWaitlistAddress, handleWaitlistPost, unsubscribeWaitlistAddress } from "../lib/waitlist-flow.ts";
import {
  confirmPath,
  oneClickUnsubscribePath,
  signConfirmToken,
  signUnsubToken,
  unsubscribePath,
  verifyConfirmToken,
  verifyUnsubToken,
  waitlistDbProof,
} from "../lib/waitlist-token.ts";

const secret = "test-signing-secret";
const now = 1_700_000_000_000;
const email = "ada@example.com";

function env(extra = {}) {
  return {
    RESEND_API_KEY: "re_test",
    WAITLIST_SIGNING_SECRET: secret,
    NEXT_PUBLIC_PRELAUNCH_MODE: "true",
    NODE_ENV: "test",
    ...extra,
  };
}

function memoryStore(seed = {}) {
  const rows = new Map(Object.entries(seed));
  const calls = [];
  return {
    rows,
    calls,
    async consumeQuota() {
      return { allowed: true };
    },
    async insert(address, source) {
      calls.push(["insert", address, source]);
      if (rows.has(address)) {
        return "duplicate";
      }
      rows.set(address, { source, confirmed: false, unsubscribed: false });
      return "inserted";
    },
    async state(address) {
      const row = rows.get(address);
      if (!row) {
        return "missing";
      }
      if (row.unsubscribed) {
        return "unsubscribed";
      }
      if (row.confirmed) {
        return "confirmed";
      }
      return "unconfirmed";
    },
    async reopen(address, source) {
      calls.push(["reopen", address, source]);
      const row = rows.get(address);
      if (!row?.unsubscribed) {
        return "unavailable";
      }
      row.unsubscribed = false;
      row.confirmed = false;
      row.confirmSentAt = null;
      row.source = source;
      return "ok";
    },
    async confirm(address) {
      calls.push(["confirm", address]);
      const row = rows.get(address);
      if (!row) {
        return "missing";
      }
      if (row.unsubscribed) {
        return "unsubscribed";
      }
      if (row.confirmed) {
        return "already";
      }
      row.confirmed = true;
      return "newly";
    },
    async unsubscribe(address) {
      calls.push(["unsubscribe", address]);
      const row = rows.get(address);
      if (!row) {
        return "missing";
      }
      row.unsubscribed = true;
      return "ok";
    },
    async claimConfirmSend(address, nowMs) {
      calls.push(["claim", address]);
      const row = rows.get(address);
      if (!row) {
        return "missing";
      }
      if (row.confirmed || row.unsubscribed) {
        return "unavailable";
      }
      if (!confirmResendAllowed(row.confirmSentAt ?? null, nowMs)) {
        return "wait";
      }
      row.confirmSentAt = nowMs;
      return "send";
    },
    async releaseConfirmSend(address) {
      calls.push(["release", address]);
      const row = rows.get(address);
      if (!row || row.confirmed || row.unsubscribed) {
        return "unavailable";
      }
      row.confirmSentAt = null;
      return "ok";
    },
    async dueWelcome() {
      return { ok: true, emails: [] };
    },
    async markWelcomeSent() {
      return "skipped";
    },
  };
}

function post(body, headers = { "x-forwarded-for": "203.0.113.10" }) {
  return new Request("https://sheetly.art/api/waitlist", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function signup(body, { store = memoryStore(), send, currentEnv = env(), limiter = createWaitlistLimiter() } = {}) {
  const sent = [];
  const response = await handleWaitlistPost(post(body), {
    env: currentEnv,
    nowMs: now,
    limiter,
    store,
    origin: "https://sheetly.art",
    send:
      send ??
      (async (message) => {
        sent.push(message);
        return true;
      }),
  });
  const json = await response.json();
  return { response, json, sent, store };
}

test("database proof is lowercase hex of HMAC-SHA256 over db|action|email", () => {
  const proofSecret = "sheetly-proof";
  const vectors = {
    state: "9ccd68421725b79435ff7564053540d086b9f94268cfea88960a06f0c439315a",
    confirm: "58434fe25c92e4f856b9eef74d158171c34ed8dccf11914697db06aff16f0c91",
    unsub: "f276000911d3fa85730c3aede7b883eaed02a02cbc88a7d251cdadcdf5527b13",
    reopen: "b9cef8e726e8b91da19c27fa2cefe58a8fa28337418f5b8605dd3680ce437b71",
  };
  for (const [action, hex] of Object.entries(vectors)) {
    assert.equal(waitlistDbProof(action, email, proofSecret), hex);
    assert.match(hex, /^[0-9a-f]{64}$/);
  }
  assert.equal(waitlistDbProof("confirm", "  Ada@Example.com ", proofSecret), vectors.confirm);
  assert.notEqual(waitlistDbProof("confirm", email, "other-secret"), vectors.confirm);
  assert.notEqual(waitlistDbProof("state", email, proofSecret), vectors.confirm);
});

test("confirm and unsubscribe tokens are timing-safe and expire confirm links after 7 days", () => {
  const confirm = signConfirmToken(email, secret, now);
  assert.equal(verifyConfirmToken(`  ${email.toUpperCase()} `, confirm, secret, now), true);
  assert.equal(verifyConfirmToken(email, confirm, secret, now + 7 * 24 * 60 * 60 * 1000), true);
  assert.equal(verifyConfirmToken(email, confirm, secret, now + 7 * 24 * 60 * 60 * 1000 + 1), false);
  assert.equal(verifyConfirmToken(email, confirm, "other-secret", now), false);
  assert.equal(verifyConfirmToken("other@example.com", confirm, secret, now), false);
  assert.equal(verifyConfirmToken(email, "1.not-a-signature", secret, now), false);
  assert.equal(verifyConfirmToken(email, confirm, "", now), false);

  const unsub = signUnsubToken(email, secret);
  assert.equal(verifyUnsubToken(email, unsub, secret), true);
  assert.equal(verifyUnsubToken(email, confirm, secret), false);
  assert.equal(verifyConfirmToken(email, unsub, secret, now), false);
  assert.equal(verifyUnsubToken(email, unsub, "other-secret"), false);

  const confirmLink = new URL(`https://sheetly.art${confirmPath(email, secret, now)}`);
  assert.equal(confirmLink.pathname, "/waitlist/confirm");
  assert.equal(verifyConfirmToken(confirmLink.searchParams.get("e"), confirmLink.searchParams.get("t"), secret, now), true);
  const human = new URL(`https://sheetly.art${unsubscribePath(email, secret)}`);
  const oneClick = new URL(`https://sheetly.art${oneClickUnsubscribePath(email, secret)}`);
  assert.equal(human.pathname, "/unsubscribe");
  assert.equal(oneClick.pathname, "/api/waitlist/unsubscribe");
  assert.equal(human.searchParams.get("t"), oneClick.searchParams.get("t"));
});

test("a new signup sends one confirm email and an already-confirmed address does not", async () => {
  const created = await signup({ email, consent: true, source: "popup" });
  assert.equal(created.response.status, 200);
  assert.equal(created.json.message, WAITLIST_CHECK_INBOX);
  assert.equal(created.sent.length, 1);
  assert.equal(created.sent[0].kind, "confirm");
  assert.equal(created.sent[0].subject, "Confirm your email for Sheetly");
  assert.match(created.sent[0].html, /Confirm my spot/);
  assert.match(created.sent[0].text, /Confirm my spot/);
  assert.equal(created.store.calls[0][2], "popup");
  const link = created.sent[0].html.match(/href="([^"]*waitlist\/confirm[^"]*)"/);
  assert.ok(link);
  const url = new URL(link[1].replaceAll("&amp;", "&"));
  assert.equal(verifyConfirmToken(url.searchParams.get("e"), url.searchParams.get("t"), secret, now), true);

  const confirmed = memoryStore({ [email]: { source: "waitlist", confirmed: true, unsubscribed: false } });
  const again = await signup({ email, consent: true, source: "waitlist" }, { store: confirmed });
  assert.equal(again.response.status, 200);
  assert.equal(again.json.message, WAITLIST_CHECK_INBOX);
  assert.equal(again.sent.length, 0);
  assert.equal(again.json.message, created.json.message);
});

test("an unconfirmed signup is re-sent and an unsubscribed address starts over", async () => {
  const pending = memoryStore({ [email]: { source: "homepage", confirmed: false, unsubscribed: false } });
  const resent = await signup({ email: " Ada@Example.com ", consent: true, source: "homepage" }, { store: pending });
  assert.equal(resent.response.status, 200);
  assert.equal(resent.sent.length, 1);
  assert.equal(resent.sent[0].to, email);

  const gone = memoryStore({ [email]: { source: "waitlist", confirmed: true, unsubscribed: true } });
  const reopened = await signup({ email, consent: true, source: "popup" }, { store: gone });
  assert.equal(reopened.response.status, 200);
  assert.deepEqual(reopened.store.calls.find((call) => call[0] === "reopen"), ["reopen", email, "popup"]);
  assert.equal(reopened.sent.length, 1);
  assert.equal(gone.rows.get(email).confirmed, false);
  assert.equal(gone.rows.get(email).unsubscribed, false);
});

test("invalid email, rate limit, and a failed send do not pretend the mail went out", async () => {
  const invalid = await signup({ email: "not-an-email", consent: true, source: "popup" });
  assert.equal(invalid.response.status, 400);
  assert.equal(invalid.json.message, WAITLIST_INVALID_EMAIL);
  assert.equal(invalid.sent.length, 0);
  assert.equal(invalid.store.calls.length, 0);

  const missingConsent = await signup({ email, consent: false, source: "popup" });
  assert.equal(missingConsent.response.status, 400);

  const badSource = await signup({ email, consent: true, source: "newsletter" });
  assert.equal(badSource.response.status, 400);

  const limiter = createWaitlistLimiter();
  const limitedEnv = env({ WAITLIST_IP_PER_MINUTE_LIMIT: "1", WAITLIST_IP_DAILY_LIMIT: "9" });
  const first = await signup(
    { email, consent: true, source: "waitlist" },
    { limiter, currentEnv: limitedEnv },
  );
  assert.equal(first.response.status, 200);
  const second = await signup(
    { email: "bea@example.com", consent: true, source: "waitlist" },
    { limiter, currentEnv: limitedEnv, store: first.store },
  );
  assert.equal(second.response.status, 429);
  assert.equal(second.json.message, WAITLIST_RATE_LIMIT);
  assert.equal(second.response.headers.get("Retry-After") > "0", true);
  assert.equal(second.sent.length, 0);

  const failed = await signup(
    { email: "bea@example.com", consent: true, source: "homepage" },
    { send: async () => false },
  );
  assert.equal(failed.response.status, 503);
  assert.equal(failed.store.rows.has("bea@example.com"), true);
});

test("mail stays off without a key, honeypots look successful, and pre-launch off is closed", async () => {
  const noKey = await signup(
    { email, consent: true, source: "popup" },
    { currentEnv: env({ RESEND_API_KEY: "" }) },
  );
  assert.equal(noKey.response.status, 503);
  assert.equal(noKey.sent.length, 0);
  assert.equal(noKey.store.calls.length, 0);

  const honeypot = await signup({ email, consent: true, source: "popup", fax_number: "bot" });
  assert.equal(honeypot.response.status, 200);
  assert.equal(honeypot.json.message, WAITLIST_CHECK_INBOX);
  assert.equal(honeypot.sent.length, 0);
  assert.equal(honeypot.store.calls.length, 0);

  const closed = await signup(
    { email, consent: true, source: "popup" },
    { currentEnv: env({ NEXT_PUBLIC_PRELAUNCH_MODE: "false" }) },
  );
  assert.equal(closed.response.status, 404);
  assert.equal(closed.sent.length, 0);
});

test("confirm sends the welcome email once and unsubscribe accepts a valid token", async () => {
  const store = memoryStore({ [email]: { source: "popup", confirmed: false, unsubscribed: false } });
  const sent = [];
  const send = async (message) => {
    sent.push(message);
    return true;
  };
  const token = signConfirmToken(email, secret, now);
  const confirmed = await confirmWaitlistAddress({
    email,
    token,
    store,
    send,
    env: env(),
    origin: "https://sheetly.art",
    nowMs: now,
  });
  assert.equal(confirmed, "confirmed");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, "welcome");
  assert.match(sent[0].html, new RegExp(STICKER_MAKER_URL.replace(".", "\\.")));
  assert.match(sent[0].text, /You're confirmed\. When Sheetly opens/);
  assert.match(sent[0].subject, /You're on the Sheetly list/);
  assert.match(sent[0].html, /Unsubscribe/);

  const second = await confirmWaitlistAddress({
    email,
    token,
    store,
    send,
    env: env(),
    origin: "https://sheetly.art",
    nowMs: now,
  });
  assert.equal(second, "confirmed");
  assert.equal(sent.length, 1);

  const bad = await confirmWaitlistAddress({
    email,
    token: "1.nope",
    store,
    send,
    env: env(),
    nowMs: now,
  });
  assert.equal(bad, "invalid");
  assert.equal(sent.length, 1);

  const unsub = await unsubscribeWaitlistAddress({
    email,
    token: signUnsubToken(email, secret),
    store,
    env: env(),
  });
  assert.equal(unsub, "done");
  assert.equal(store.rows.get(email).unsubscribed, true);

  const missing = await unsubscribeWaitlistAddress({
    email: "nobody@example.com",
    token: signUnsubToken("nobody@example.com", secret),
    store,
    env: env(),
  });
  assert.equal(missing, "done");

  const junk = await unsubscribeWaitlistAddress({
    email,
    token: "nope",
    store,
    env: env(),
  });
  assert.equal(junk, "invalid");
});

test("resend requests carry text, html, and one-click unsubscribe headers", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
  };
  const message = confirmMessage({
    to: email,
    confirmUrl: "https://sheetly.art/waitlist/confirm?e=ada%40example.com&t=token",
    unsubscribeUrl: "https://sheetly.art/unsubscribe?e=ada%40example.com&t=token",
    oneClickUrl: "https://sheetly.art/api/waitlist/unsubscribe?e=ada%40example.com&t=token",
    nowMs: now,
  });
  const welcome = welcomeMessage({
    to: email,
    unsubscribeUrl: "https://sheetly.art/unsubscribe?e=ada%40example.com&t=token",
    oneClickUrl: "https://sheetly.art/api/waitlist/unsubscribe?e=ada%40example.com&t=token",
  });
  assert.equal(await sendWaitlistEmail(message, env(), fetchImpl), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.from, DEFAULT_WAITLIST_FROM);
  assert.deepEqual(body.to, [email]);
  assert.equal(body.subject, "Confirm your email for Sheetly");
  assert.match(body.html, /Confirm my spot/);
  assert.match(body.text, /Confirm my spot/);
  assert.equal(body.headers["List-Unsubscribe"], `<${message.oneClickUrl}>`);
  assert.equal(body.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.equal(calls[0].init.headers["Idempotency-Key"], message.idempotencyKey);
  assert.ok(message.idempotencyKey.length < 256);
  const visible = `${message.subject}\n${message.html}\n${message.text}\n${welcome.subject}\n${welcome.html}\n${welcome.text}`;
  assert.match(visible, new RegExp(EMAIL_FOOTER.replace("·", "\\·")));
  assert.doesNotMatch(visible, /fal|supabase|resend|vercel|flux|discount|countdown|coupon|\bcode\b/i);
  assert.match(welcome.html, /Try the sticker maker/);
  assert.doesNotMatch(welcome.html, />try the sticker maker</);
  assert.match(welcome.subject, /You're on the Sheetly list/);
  assert.match(message.html, /One click and you're on the list\./);
  assert.match(welcome.text, /www\.sheetly\.art/);

  calls.length = 0;
  const failed = await sendWaitlistEmail(message, env(), async () => new Response("no", { status: 500 }));
  assert.equal(failed, false);
});
