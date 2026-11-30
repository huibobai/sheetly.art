import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createWaitlistLimiter, WAITLIST_CHECK_INBOX } from "../lib/waitlist.ts";
import {
  DEFAULT_WAITLIST_FROM,
  EMAIL_FOOTER,
  sendWaitlistEmail,
  seriesMessage,
  welcomeMessage,
} from "../lib/waitlist-email.ts";
import { handleWaitlistPost } from "../lib/waitlist-flow.ts";
import { waitlistDbProof } from "../lib/waitlist-token.ts";
import {
  CONFIRM_RESEND_MS,
  WELCOME_SERIES_DELAY_MS,
  confirmResendAllowed,
  handleWelcomeCron,
  isWelcomeDue,
} from "../lib/welcome-series.ts";

const secret = "test-signing-secret";
const proofSecret = "sheetly-proof";
const email = "ada@example.com";
const day = 24 * 60 * 60 * 1000;
const seriesStartMs = 1_700_000_000_000;
const unsubscribeUrl = "https://sheetly.art/unsubscribe?e=ada%40example.com&t=preview";
const oneClickUrl = "https://sheetly.art/api/waitlist/unsubscribe?e=ada%40example.com&t=preview";

const migration = readFileSync(
  new URL("../supabase/migrations/20261130200000_welcome_series.sql", import.meta.url),
  "utf8",
);

function dueInput(overrides = {}) {
  return {
    createdAtMs: seriesStartMs,
    confirmedAtMs: seriesStartMs,
    unsubscribedAtMs: null,
    welcomeSentAtMs: null,
    step: 1,
    nowMs: seriesStartMs + WELCOME_SERIES_DELAY_MS[1],
    seriesStartMs,
    ...overrides,
  };
}

function hourStore(seed = {}) {
  const rows = new Map(Object.entries(seed));
  return {
    rows,
    async consumeQuota() {
      return { allowed: true };
    },
    async insert(address, source) {
      if (rows.has(address)) {
        return "duplicate";
      }
      rows.set(address, { source, confirmed: false, unsubscribed: false, confirmSentAt: null });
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
    async confirm() {
      return "already";
    },
    async unsubscribe() {
      return "ok";
    },
    async claimConfirmSend(address, nowMs) {
      const row = rows.get(address);
      if (!row) {
        return "missing";
      }
      if (row.confirmed || row.unsubscribed) {
        return "unavailable";
      }
      if (!confirmResendAllowed(row.confirmSentAt, nowMs)) {
        return "wait";
      }
      row.confirmSentAt = nowMs;
      return "send";
    },
    async releaseConfirmSend(address) {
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

function signupEnv() {
  return {
    RESEND_API_KEY: "re_test",
    WAITLIST_SIGNING_SECRET: secret,
    NEXT_PUBLIC_PRELAUNCH_MODE: "true",
    NODE_ENV: "test",
  };
}

async function postSignup(store, nowMs, address = email) {
  const sent = [];
  const response = await handleWaitlistPost(
    new Request("https://sheetly.art/api/waitlist", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.20" },
      body: JSON.stringify({ email: address, consent: true, source: "popup" }),
    }),
    {
      env: signupEnv(),
      nowMs,
      limiter: createWaitlistLimiter(),
      store,
      origin: "https://sheetly.art",
      send: async (message) => {
        sent.push(message);
        return true;
      },
    },
  );
  return { status: response.status, json: await response.json(), sent };
}

function cronRequest(authorization) {
  const headers = new Headers();
  if (authorization !== undefined) {
    headers.set("authorization", authorization);
  }
  return new Request("https://sheetly.art/api/cron/welcome-series", { headers });
}

function cronEnv(extra = {}) {
  return {
    RESEND_API_KEY: "re_test",
    WAITLIST_SIGNING_SECRET: secret,
    CRON_SECRET: "cron-secret",
    ...extra,
  };
}

function seriesRows(nowMs) {
  return [
    {
      email: "new@example.com",
      createdAtMs: seriesStartMs,
      confirmedAtMs: seriesStartMs,
      unsubscribedAtMs: null,
      welcome1SentAtMs: null,
      welcome2SentAtMs: null,
    },
    {
      email: "old@example.com",
      createdAtMs: seriesStartMs - day,
      confirmedAtMs: nowMs,
      unsubscribedAtMs: null,
      welcome1SentAtMs: null,
      welcome2SentAtMs: null,
    },
    {
      email: "pending@example.com",
      createdAtMs: seriesStartMs,
      confirmedAtMs: null,
      unsubscribedAtMs: null,
      welcome1SentAtMs: null,
      welcome2SentAtMs: null,
    },
    {
      email: "gone@example.com",
      createdAtMs: seriesStartMs,
      confirmedAtMs: seriesStartMs,
      unsubscribedAtMs: seriesStartMs,
      welcome1SentAtMs: null,
      welcome2SentAtMs: null,
    },
  ];
}

function seriesStore(rows, nowMs) {
  return {
    async dueWelcome(step, limit) {
      return {
        ok: true,
        emails: rows
          .filter((row) =>
            isWelcomeDue({
              createdAtMs: row.createdAtMs,
              confirmedAtMs: row.confirmedAtMs,
              unsubscribedAtMs: row.unsubscribedAtMs,
              welcomeSentAtMs: step === 1 ? row.welcome1SentAtMs : row.welcome2SentAtMs,
              step,
              nowMs,
              seriesStartMs,
            }),
          )
          .slice(0, limit)
          .map((row) => row.email),
      };
    },
    async markWelcomeSent(address, step) {
      const row = rows.find((item) => item.email === address);
      if (!row) {
        return "skipped";
      }
      const welcomeSentAtMs = step === 1 ? row.welcome1SentAtMs : row.welcome2SentAtMs;
      const due = isWelcomeDue({
        createdAtMs: row.createdAtMs,
        confirmedAtMs: row.confirmedAtMs,
        unsubscribedAtMs: row.unsubscribedAtMs,
        welcomeSentAtMs,
        step,
        nowMs,
        seriesStartMs,
      });
      if (!due) {
        return welcomeSentAtMs === null ? "skipped" : "already";
      }
      if (step === 1) {
        row.welcome1SentAtMs = nowMs;
      } else {
        row.welcome2SentAtMs = nowMs;
      }
      return "marked";
    },
  };
}

test("welcome proof subjects match the database hmac strings", () => {
  const vectors = {
    "db|due|1": waitlistDbProof("due", "1", proofSecret),
    "db|due|2": waitlistDbProof("due", "2", proofSecret),
    "db|mark|1|ada@example.com": waitlistDbProof("mark", "1|Ada@Example.com", proofSecret),
    "db|mark|2|ada@example.com": waitlistDbProof("mark", `2|${email}`, proofSecret),
    "db|confirm_send|ada@example.com": waitlistDbProof("confirm_send", `  ${email.toUpperCase()} `, proofSecret),
    "db|confirm_release|ada@example.com": waitlistDbProof("confirm_release", email, proofSecret),
  };
  assert.equal(vectors["db|due|1"], "e0439382de100bb44e9d78612c465d7b832ff2f796c737a43f2009fbbac59d55");
  assert.equal(vectors["db|due|2"], "1338f4313e970f20f9807746caaf612a715157aca2ef91b7bcd66b889b67343e");
  assert.equal(vectors["db|mark|1|ada@example.com"], "df1a7fe209acf562f964ced8a61f618f5ecbbc51123746ff7ddd5ea3ba235904");
  assert.equal(vectors["db|mark|2|ada@example.com"], "9509c46de0a8c38215c57b3e47fab495efbfe4140c263fa55fabe5bb2f254086");
  assert.equal(
    vectors["db|confirm_send|ada@example.com"],
    "586103c46c3a39150b263eef9973c575e078d1787e7a89504052ced076405a4b",
  );
  assert.equal(
    vectors["db|confirm_release|ada@example.com"],
    "250c6e77e08123eb4dd898e0588db56b1fa1934313fb93e3586ea63d09cb81e9",
  );
  for (const hex of Object.values(vectors)) {
    assert.match(hex, /^[0-9a-f]{64}$/);
  }
});

test("unconfirmed, unsubscribed, pre-series, and already-sent rows are not due", () => {
  assert.equal(WELCOME_SERIES_DELAY_MS[1], 3 * day);
  assert.equal(WELCOME_SERIES_DELAY_MS[2], 10 * day);
  assert.equal(isWelcomeDue(dueInput()), true);
  assert.equal(isWelcomeDue(dueInput({ step: 2 })), false);
  assert.equal(isWelcomeDue(dueInput({ nowMs: seriesStartMs + WELCOME_SERIES_DELAY_MS[2], step: 2 })), true);
  assert.equal(isWelcomeDue(dueInput({ nowMs: seriesStartMs + WELCOME_SERIES_DELAY_MS[1] - 1 })), false);
  assert.equal(isWelcomeDue(dueInput({ confirmedAtMs: null })), false);
  assert.equal(isWelcomeDue(dueInput({ unsubscribedAtMs: seriesStartMs + 1 })), false);
  assert.equal(isWelcomeDue(dueInput({ welcomeSentAtMs: seriesStartMs + day })), false);
  assert.equal(isWelcomeDue(dueInput({ confirmedAtMs: seriesStartMs - 1 })), false);
  assert.equal(isWelcomeDue(dueInput({ createdAtMs: seriesStartMs - 1, confirmedAtMs: seriesStartMs + day })), false);
  assert.equal(isWelcomeDue(dueInput({ createdAtMs: seriesStartMs, confirmedAtMs: seriesStartMs })), true);
});

test("an unconfirmed address is confirmed by email at most once an hour", async () => {
  assert.equal(CONFIRM_RESEND_MS, 60 * 60 * 1000);
  assert.equal(confirmResendAllowed(null, seriesStartMs), true);
  assert.equal(confirmResendAllowed(seriesStartMs, seriesStartMs + CONFIRM_RESEND_MS - 1), false);
  assert.equal(confirmResendAllowed(seriesStartMs, seriesStartMs + CONFIRM_RESEND_MS), true);

  const store = hourStore();
  const first = await postSignup(store, seriesStartMs);
  assert.equal(first.status, 200);
  assert.equal(first.json.message, WAITLIST_CHECK_INBOX);
  assert.equal(first.sent.length, 1);
  assert.equal(first.sent[0].kind, "confirm");

  const again = await postSignup(store, seriesStartMs + CONFIRM_RESEND_MS - 1);
  assert.equal(again.status, 200);
  assert.equal(again.json.message, WAITLIST_CHECK_INBOX);
  assert.equal(again.json.message, first.json.message);
  assert.equal(again.sent.length, 0);

  const later = await postSignup(store, seriesStartMs + CONFIRM_RESEND_MS);
  assert.equal(later.status, 200);
  assert.equal(later.json.message, WAITLIST_CHECK_INBOX);
  assert.equal(later.sent.length, 1);

  const missing = hourStore({ [email]: { confirmed: false, unsubscribed: false, confirmSentAt: seriesStartMs } });
  missing.claimConfirmSend = async () => "missing-function";
  missing.releaseConfirmSend = async () => "missing-function";
  const degraded = await postSignup(missing, seriesStartMs);
  assert.equal(degraded.status, 200);
  assert.equal(degraded.sent.length, 1);
});

test("brand email copy is verbatim and the on-the-list link is capitalized", async () => {
  const series1 = seriesMessage({ step: 1, to: email, unsubscribeUrl, oneClickUrl });
  const series2 = seriesMessage({ step: 2, to: email, unsubscribeUrl, oneClickUrl });
  const listed = welcomeMessage({ to: email, unsubscribeUrl, oneClickUrl });

  assert.equal(series1.subject, "How a photo becomes a sticker sheet");
  assert.equal(series2.subject, "Which style fits your photo?");
  assert.equal(listed.subject, "You're on the Sheetly list");
  assert.match(series1.html, /Three steps, no design skills needed\./);
  assert.match(series2.html, /A few pairings to try when we open\./);
  assert.match(listed.html, />Try the sticker maker</);
  assert.match(listed.text, /Try the sticker maker\nhttps:\/\/www\.sheetly\.art/);
  assert.doesNotMatch(`${listed.html}\n${listed.text}`, /try the sticker maker/);

  assert.equal(
    series1.text,
    [
      "Hi there,",
      "Here's what making a sheet on Sheetly will look like:",
      "1. Upload a photo. A clear shot with one main subject works best, like your dog mid-zoomie or a favorite mug.",
      "2. Pick a style, from cartoon to watercolor to pixel art.",
      "3. Get your sheet. Each sticker comes with a cut line around it, ready to print.",
      "A tip for now: start saving photos with good light and a simple background. They make the cleanest stickers.",
      "The sticker maker is open now, try it at https://www.sheetly.art. Printed sheets are coming soon.",
      "Sheetly",
      `${EMAIL_FOOTER}\n${unsubscribeUrl}\n`,
    ].join("\n\n"),
  );
  assert.equal(
    series2.text,
    [
      "Hi there,",
      "One photo can look very different depending on the style you pick. Some pairings to try:",
      "- Pets: Cartoon or Clay for a bold, playful look.",
      "- Kids' drawings or doodles: Outline or Sketch to keep their lines.",
      "- Travel photos: Watercolor for soft, postcard-like stickers.",
      "- Favorite snacks and objects: Pixel Art for a retro feel.",
      "- Couples and friends: Kawaii or Anime for a cute, expressive version.",
      "Only use photos you took yourself or have permission to use, and please don't upload logos, characters or famous people.",
      "We'll email you when Sheetly opens.",
      "Sheetly",
      `${EMAIL_FOOTER}\n${unsubscribeUrl}\n`,
    ].join("\n\n"),
  );

  const closingText =
    "The sticker maker is open now, try it at https://www.sheetly.art. Printed sheets are coming soon.";
  for (const line of series1.text.split("\n\n")) {
    if (line.startsWith(EMAIL_FOOTER) || line === closingText) {
      continue;
    }
    assert.match(series1.html, new RegExp(line.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(
    series1.html,
    /The sticker maker is open now, try it at <a href="https:\/\/www\.sheetly\.art\/">sheetly\.art<\/a>\. Printed sheets are coming soon\./,
  );
  assert.doesNotMatch(`${series1.html}\n${series1.text}`, /We'll let you know when you can try it yourself/);
  const followed = seriesMessage({
    step: 1,
    to: email,
    unsubscribeUrl,
    oneClickUrl,
    origin: "https://preview.example.com",
  });
  assert.match(followed.html, /href="https:\/\/preview\.example\.com\/"/);
  assert.match(followed.html, />sheetly\.art</);
  assert.match(
    followed.text,
    /The sticker maker is open now, try it at https:\/\/preview\.example\.com\. Printed sheets are coming soon\./,
  );
  assert.match(series1.html, new RegExp(EMAIL_FOOTER.replace("·", "\\·")));
  assert.match(series1.html, /href="https:\/\/sheetly\.art\/unsubscribe\?e=ada%40example\.com&amp;t=preview"/);
  assert.equal(series1.oneClickUrl, oneClickUrl);
  assert.equal(series1.idempotencyKey, seriesMessage({ step: 1, to: email, unsubscribeUrl, oneClickUrl }).idempotencyKey);
  assert.notEqual(series1.idempotencyKey, series2.idempotencyKey);
  assert.doesNotMatch(series1.idempotencyKey, /\d{10,}/);

  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
  };
  assert.equal(await sendWaitlistEmail(series1, { RESEND_API_KEY: "re_test" }, fetchImpl), true);
  assert.equal(
    await sendWaitlistEmail(series2, { RESEND_API_KEY: "re_test", RESEND_FROM: "Sheetly <hi@sheetly.art>" }, fetchImpl),
    true,
  );
  assert.equal(calls[0].url, "https://api.resend.com/emails");
  assert.doesNotMatch(calls[0].url, /broadcast|audience/i);
  const first = JSON.parse(calls[0].init.body);
  const second = JSON.parse(calls[1].init.body);
  assert.equal(first.from, DEFAULT_WAITLIST_FROM);
  assert.equal(second.from, "Sheetly <hi@sheetly.art>");
  assert.equal(first.headers["List-Unsubscribe"], `<${oneClickUrl}>`);
  assert.equal(first.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.equal(second.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.equal(calls[0].init.headers["Idempotency-Key"], series1.idempotencyKey);
});

test("the cron refuses a missing or wrong CRON_SECRET and sends each due email once", async () => {
  const sent = [];
  const nowMs = seriesStartMs + 10 * day;
  const rows = seriesRows(nowMs);
  const store = seriesStore(rows, nowMs);
  let dueCalls = 0;
  const counting = {
    async dueWelcome(step, limit) {
      dueCalls += 1;
      return store.dueWelcome(step, limit);
    },
    markWelcomeSent: (address, step) => store.markWelcomeSent(address, step),
  };
  const send = async (message) => {
    sent.push(message);
    return true;
  };

  const denied = await handleWelcomeCron(cronRequest(undefined), {
    env: cronEnv(),
    store: counting,
    send,
  });
  assert.equal(denied.status, 401);
  assert.deepEqual(await denied.json(), { ok: false });
  assert.equal(dueCalls, 0);
  assert.equal(sent.length, 0);

  const wrong = await handleWelcomeCron(cronRequest("Bearer wrong"), {
    env: cronEnv(),
    store: counting,
    send,
  });
  assert.equal(wrong.status, 401);
  const prefix = await handleWelcomeCron(cronRequest("cron-secret"), {
    env: cronEnv(),
    store: counting,
    send,
  });
  assert.equal(prefix.status, 401);
  const lower = await handleWelcomeCron(cronRequest("bearer cron-secret"), {
    env: cronEnv(),
    store: counting,
    send,
  });
  assert.equal(lower.status, 401);
  const unset = await handleWelcomeCron(cronRequest("Bearer cron-secret"), {
    env: cronEnv({ CRON_SECRET: "  " }),
    store: counting,
    send,
  });
  assert.equal(unset.status, 401);
  assert.equal(sent.length, 0);

  const allowed = await handleWelcomeCron(cronRequest("Bearer cron-secret"), {
    env: cronEnv(),
    store: counting,
    send,
    origin: "https://sheetly.art",
  });
  assert.equal(allowed.status, 200);
  const body = await allowed.json();
  assert.equal(body.ok, true);
  assert.equal(body.steps[0].sent, 1);
  assert.equal(body.steps[1].sent, 1);
  assert.deepEqual(
    sent.map((message) => `${message.to} ${message.kind}`),
    ["new@example.com series-1", "new@example.com series-2"],
  );
  assert.deepEqual(
    sent.map((message) => message.subject),
    ["How a photo becomes a sticker sheet", "Which style fits your photo?"],
  );
  const series1Sent = sent.find((message) => message.kind === "series-1");
  assert.match(series1Sent.html, /href="https:\/\/sheetly\.art\/"/);
  assert.match(series1Sent.html, />sheetly\.art</);
  assert.match(
    series1Sent.text,
    /The sticker maker is open now, try it at https:\/\/sheetly\.art\. Printed sheets are coming soon\./,
  );
  for (const message of sent) {
    assert.equal(message.to === "old@example.com", false);
    assert.equal(message.to === "pending@example.com", false);
    assert.equal(message.to === "gone@example.com", false);
    assert.match(message.text, new RegExp(EMAIL_FOOTER.replace("·", "\\·")));
    assert.match(message.oneClickUrl, /\/api\/waitlist\/unsubscribe/);
  }

  const retry = await handleWelcomeCron(cronRequest("Bearer cron-secret"), {
    env: cronEnv(),
    store: counting,
    send,
    origin: "https://sheetly.art",
  });
  assert.equal(retry.status, 200);
  assert.equal(sent.length, 2);
  const retryBody = await retry.json();
  assert.equal(retryBody.steps[0].sent, 0);
  assert.equal(retryBody.steps[1].sent, 0);

  const skippedMark = await handleWelcomeCron(cronRequest("Bearer cron-secret"), {
    env: cronEnv(),
    store: {
      async dueWelcome() {
        return { ok: true, emails: ["gone@example.com"] };
      },
      async markWelcomeSent() {
        return "skipped";
      },
    },
    send,
  });
  assert.equal(skippedMark.status, 200);
  assert.equal(sent.length, 2);

  const migrationSkip = await handleWelcomeCron(cronRequest("Bearer cron-secret"), {
    env: cronEnv(),
    store: {
      async dueWelcome() {
        return { ok: false, reason: "missing-function" };
      },
      async markWelcomeSent() {
        throw new Error("should not mark");
      },
    },
    send,
  });
  assert.equal(migrationSkip.status, 200);
  assert.deepEqual(await migrationSkip.json(), { ok: true, skipped: "migration" });
  assert.equal(sent.length, 2);

  const unconfigured = await handleWelcomeCron(cronRequest("Bearer cron-secret"), {
    env: cronEnv({ RESEND_API_KEY: "" }),
    store: {
      async dueWelcome() {
        throw new Error("should not read");
      },
      async markWelcomeSent() {
        throw new Error("should not mark");
      },
    },
    send,
  });
  assert.equal(unconfigured.status, 200);
  assert.deepEqual(await unconfigured.json(), { ok: true, skipped: "config" });

  const broken = await handleWelcomeCron(cronRequest("Bearer cron-secret"), {
    env: cronEnv(),
    store: {
      async dueWelcome() {
        return { ok: false, reason: "unavailable" };
      },
      async markWelcomeSent() {
        throw new Error("should not mark");
      },
    },
    send,
  });
  assert.equal(broken.status, 503);

  let marks = 0;
  let ticks = 0;
  const budget = 1_000;
  const stopped = await handleWelcomeCron(cronRequest("Bearer cron-secret"), {
    env: cronEnv(),
    store: {
      async dueWelcome() {
        return { ok: true, emails: ["new@example.com"] };
      },
      async markWelcomeSent() {
        marks += 1;
        return "marked";
      },
    },
    send,
    budgetMs: budget,
    clock: () => (ticks++ === 0 ? 0 : budget),
  });
  assert.equal(stopped.status, 200);
  assert.equal(marks, 0);
  assert.equal(sent.length, 2);
});

test("the migration is additive, proof-gated, and the cron is daily", () => {
  assert.match(migration, /NOT executed from this environment/);
  assert.match(migration, /Nothing in this file was applied from the agent environment/);
  assert.match(migration, /Sheetly · Coding applies this on production before the merge/);
  assert.match(migration, /welcome1_sent_at timestamptz/);
  assert.match(migration, /welcome2_sent_at timestamptz/);
  assert.match(migration, /confirm_sent_at timestamptz/);
  assert.match(migration, /private\.waitlist_series/);
  assert.match(migration, /created_at >= v_start/);
  assert.match(migration, /confirmed_at >= v_start/);
  assert.match(migration, /unsubscribed_at is null/);
  assert.match(migration, /welcome1_sent_at is null/);
  assert.match(migration, /welcome2_sent_at is null/);
  assert.match(migration, /interval '3 days'/);
  assert.match(migration, /interval '10 days'/);
  assert.match(migration, /interval '1 hour'/);
  assert.match(migration, /extensions\.hmac\('db\|due\|'/);
  assert.match(migration, /extensions\.hmac\('db\|mark\|'/);
  assert.match(migration, /extensions\.hmac\('db\|confirm_send\|'/);
  assert.match(migration, /extensions\.hmac\('db\|confirm_release\|'/);
  assert.match(migration, /security definer/);
  assert.match(migration, /set search_path = ''/);
  assert.match(migration, /grant execute on function public\.waitlist_due_welcome\(integer, integer, text\) to anon, authenticated/);
  assert.match(migration, /revoke select, update, delete on table public\.waitlist/);
  assert.match(migration, /grant insert \(email, source, consent\)/);
  assert.doesNotMatch(migration, /grant select/i);
  assert.doesNotMatch(migration, /insert into private\.waitlist_secret/i);

  const vercel = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(vercel.crons, [{ path: "/api/cron/welcome-series", schedule: "0 1 * * *" }]);

  const route = readFileSync(new URL("../app/api/cron/welcome-series/route.ts", import.meta.url), "utf8");
  const handler = route.slice(route.indexOf("export async function GET"));
  const authAt = handler.indexOf("cronAuthorized");
  const storeAt = handler.indexOf("createWaitlistStore");
  assert.ok(authAt > 0 && storeAt > authAt);
});
