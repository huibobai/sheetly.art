import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DEFAULT_ABUSE_LIMITS,
  abuseLimitsFromEnv,
  abuseMessage,
  abuseStatus,
  interpretAbuseResult,
} from "../lib/abuse-quota.ts";

test("open-access defaults stay conservative", () => {
  assert.deepEqual(abuseLimitsFromEnv({}, "generate"), DEFAULT_ABUSE_LIMITS.generate);
  assert.deepEqual(DEFAULT_ABUSE_LIMITS.generate, { ipHour: 12, ipDay: 24, globalDay: 60 });
  assert.deepEqual(DEFAULT_ABUSE_LIMITS.upload, { ipHour: 40, ipDay: 80, globalDay: 1500 });
  assert.deepEqual(DEFAULT_ABUSE_LIMITS.sheet, { ipHour: 240, ipDay: 1200, globalDay: 20000 });
  assert.deepEqual(DEFAULT_ABUSE_LIMITS.download, { ipHour: 40, ipDay: 80, globalDay: 4000 });
});

test("env overrides within 1..100000 are used and bad values fall back", () => {
  assert.deepEqual(
    abuseLimitsFromEnv(
      {
        ABUSE_GENERATE_IP_HOUR: " 8 ",
        ABUSE_GENERATE_IP_DAY: "16",
        ABUSE_GENERATE_GLOBAL_DAY: "40",
      },
      "generate",
    ),
    { ipHour: 8, ipDay: 16, globalDay: 40 },
  );
  for (const bad of ["0", "-1", "100001", "abc", "2.5", "", "1e2"]) {
    assert.deepEqual(abuseLimitsFromEnv({ ABUSE_UPLOAD_IP_HOUR: bad }, "upload").ipHour, 40, bad);
  }
});

test("the counter answer fails closed unless it is a known cap", () => {
  assert.deepEqual(interpretAbuseResult({ allowed: true }), { allowed: true });
  assert.deepEqual(interpretAbuseResult({ allowed: false, reason: "ip_hour", retry_after_seconds: 12.2 }), {
    allowed: false,
    reason: "ip_hour",
    retryAfterSeconds: 13,
  });
  assert.equal(interpretAbuseResult({ allowed: false, reason: "ip_day" }).retryAfterSeconds, 3600);
  assert.equal(interpretAbuseResult({ allowed: false, reason: "global_day", retry_after_seconds: 999999 }).retryAfterSeconds, 86400);
  for (const odd of [null, undefined, "no", 1, {}, { allowed: "true" }, { allowed: false, reason: "sign_in" }]) {
    assert.deepEqual(interpretAbuseResult(odd), { allowed: false, reason: "unavailable" });
  }
});

test("cap messages are short, friendly, and do not ask anyone to sign in", () => {
  for (const scope of ["generate", "upload", "sheet", "download"]) {
    for (const decision of [
      { allowed: false, reason: "ip_hour", retryAfterSeconds: 30 },
      { allowed: false, reason: "ip_day", retryAfterSeconds: 3600 },
      { allowed: false, reason: "global_day", retryAfterSeconds: 3600 },
      { allowed: false, reason: "unavailable" },
    ]) {
      const message = abuseMessage(scope, decision);
      assert.ok(message.length > 12 && message.length < 120, message);
      assert.doesNotMatch(message, /sign in|fal|supabase|vercel|openai|flux/i);
      assert.equal(abuseStatus(decision), decision.reason === "unavailable" ? 503 : 429);
    }
  }
});
