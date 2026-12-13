import assert from "node:assert/strict";
import { test } from "node:test";
import { abuseMessage } from "../lib/abuse-quota.ts";
import {
  createStyleJobs,
  makingLookCopy,
  planStyleFetch,
  previewFallbackCopy,
  promptVersion,
  resolveCachedUrl,
  rewriteStyleCacheKey,
  styleCacheKey,
  styleObjectPath,
  stylePromptVersion,
} from "../lib/style-cache.ts";
import { STYLE_PROMPTS } from "../lib/sticker-styles.ts";

const PATH = "11111111-2222-3333-4444-555555555555/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.webp";
const STORED =
  "https://abcdefgh.supabase.co/storage/v1/object/authenticated/uploads_private/11111111-2222-3333-4444-555555555555/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.webp";
const PROJECT = "https://abcdefgh.supabase.co";
const IMAGE = "https://v3.fal.media/files/example/sticker.png";

test("cache key is the private object path, the style, and the prompt version", () => {
  assert.equal(styleObjectPath(STORED, PROJECT), PATH);
  assert.equal(styleObjectPath(`${STORED}?token=secret`, PROJECT), null);
  const version = stylePromptVersion("watercolor");
  assert.equal(version, promptVersion(STYLE_PROMPTS.watercolor));
  const key = styleCacheKey(PATH, "watercolor", version);
  assert.equal(key, `${PATH}|watercolor|${version}`);
  assert.notEqual(styleCacheKey(PATH, "cartoon", version), key);
  assert.notEqual(styleCacheKey(`${PATH}x`, "watercolor", version), key);
  assert.notEqual(promptVersion(STYLE_PROMPTS.watercolor + "."), version);
  assert.equal(promptVersion(STYLE_PROMPTS.watercolor), version);
});

test("a stored url is a hit, a missing url is a miss, and a prompt edit does not reuse it", () => {
  const prompt = STYLE_PROMPTS.cartoon;
  const version = promptVersion(prompt);
  const key = styleCacheKey(PATH, "cartoon", version);
  const hit = resolveCachedUrl({
    objectPath: PATH,
    style: "cartoon",
    prompt,
    results: { cartoon: IMAGE },
    keys: { cartoon: key },
  });
  assert.equal(hit.reason, "hit");
  assert.equal(hit.url, IMAGE);
  assert.equal(hit.key, key);

  const miss = resolveCachedUrl({
    objectPath: PATH,
    style: "cartoon",
    prompt,
    results: {},
    keys: {},
  });
  assert.equal(miss.reason, "miss");
  assert.equal(miss.url, null);

  const stale = resolveCachedUrl({
    objectPath: PATH,
    style: "cartoon",
    prompt,
    results: { cartoon: IMAGE },
    keys: { cartoon: styleCacheKey(PATH, "cartoon", promptVersion(`${prompt} `)) },
  });
  assert.equal(stale.reason, "stale-prompt");
  assert.equal(stale.url, null);

  const otherPhoto = resolveCachedUrl({
    objectPath: PATH.replace("aaaaaaaa", "bbbbbbbb"),
    style: "cartoon",
    prompt,
    results: { cartoon: IMAGE },
    keys: { cartoon: key },
  });
  assert.equal(otherPhoto.reason, "miss");
  assert.equal(otherPhoto.url, null);

  const legacy = resolveCachedUrl({
    objectPath: PATH,
    style: "cartoon",
    prompt,
    results: { cartoon: IMAGE },
    keys: {},
  });
  assert.equal(legacy.reason, "legacy");
  assert.equal(legacy.url, IMAGE);
});

test("an owner move keeps the same cache key for the new folder", () => {
  const from = "11111111-2222-3333-4444-555555555555";
  const to = "99999999-8888-7777-6666-555555555555";
  const version = promptVersion(STYLE_PROMPTS["pixel-art"]);
  const before = styleCacheKey(`${from}/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jpg`, "pixel-art", version);
  const after = rewriteStyleCacheKey(before, from, to);
  assert.equal(after, styleCacheKey(`${to}/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jpg`, "pixel-art", version));
  assert.equal(rewriteStyleCacheKey(before, from, from), before);
  assert.equal(rewriteStyleCacheKey("not-a-key", from, to), "not-a-key");
});

test("in-flight picks join one job and a cached url does not start one", async () => {
  const jobs = createStyleJobs();
  let charged = 0;
  async function request(key, cachedUrl) {
    const plan = planStyleFetch({ cachedUrl, inflight: Boolean(jobs.promise(key)) });
    if (plan === "use-cache") {
      return cachedUrl;
    }
    assert.notEqual(plan, "use-cache");
    const result = await jobs.run(key, async () => {
      charged += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return { imageUrl: IMAGE, status: 200, code: null };
    });
    return result.imageUrl;
  }

  const key = styleCacheKey(PATH, "cartoon", promptVersion(STYLE_PROMPTS.cartoon));
  const [first, second] = await Promise.all([request(key, null), request(key, null)]);
  assert.equal(first, IMAGE);
  assert.equal(second, IMAGE);
  assert.equal(charged, 1);
  assert.equal(await request(key, IMAGE), IMAGE);
  assert.equal(charged, 1);
  const other = styleCacheKey(PATH, "watercolor", promptVersion(STYLE_PROMPTS.watercolor));
  assert.equal(await request(other, null), IMAGE);
  assert.equal(charged, 2);
  assert.equal(planStyleFetch({ cachedUrl: IMAGE, inflight: true }), "use-cache");
  assert.equal(planStyleFetch({ cachedUrl: null, inflight: true }), "join");
  assert.equal(planStyleFetch({ cachedUrl: null, inflight: false }), "start");
});

test("a failed job can be forgotten and started once more", async () => {
  const jobs = createStyleJobs();
  let calls = 0;
  const key = "photo|sketch|abc";
  const first = jobs.run(key, async () => {
    calls += 1;
    return { status: 502, code: null, error: "no" };
  });
  const joined = jobs.run(key, async () => {
    calls += 1;
    return { status: 200, code: null, imageUrl: IMAGE };
  });
  assert.equal(await first, await joined);
  assert.equal(calls, 1);
  jobs.forget(key);
  const again = await jobs.run(key, async () => {
    calls += 1;
    return { status: 200, code: null, imageUrl: IMAGE };
  });
  assert.equal(again.imageUrl, IMAGE);
  assert.equal(calls, 2);
});

test("cap and counter-down copy stay the quota messages", () => {
  const cases = [
    ["ip_hour", 429, "rate_limited"],
    ["ip_day", 429, "rate_limited"],
    ["global_day", 429, "rate_limited"],
    ["unavailable", 503, "unavailable"],
  ];
  for (const [reason, status, code] of cases) {
    const message = abuseMessage("generate", { allowed: false, reason, retryAfterSeconds: 30 });
    const copy = previewFallbackCopy({ label: "Watercolor", status, code, message });
    assert.equal(copy.sayAppliedAtDownload, false, reason);
    assert.equal(copy.text, message, reason);
    assert.doesNotMatch(copy.text, /applied when you download|fal|flux|supabase|vercel/i);
  }
  const down = previewFallbackCopy({
    label: "Watercolor",
    status: 503,
    code: "unavailable",
    message: "",
  });
  assert.equal(down.text, abuseMessage("generate", { allowed: false, reason: "unavailable" }));
  assert.equal(down.sayAppliedAtDownload, false);
});

test("a generation failure still says the look is applied at download", () => {
  const copy = previewFallbackCopy({
    label: "Watercolor",
    status: 502,
    code: null,
    message: "We couldn't style this photo. Please try again.",
  });
  assert.equal(copy.sayAppliedAtDownload, true);
  assert.equal(copy.text, "Watercolor. Your photo stays as-is here. This look is applied when you download.");
  assert.equal(makingLookCopy("Watercolor"), "Making your Watercolor look…");
  assert.equal(makingLookCopy("Pixel Art"), "Making your Pixel Art look…");
});
