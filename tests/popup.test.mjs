import assert from "node:assert/strict";
import { test } from "node:test";
import {
  POPUP_BUTTON,
  POPUP_DISMISS,
  POPUP_EMAIL_PLACEHOLDER,
  POPUP_CONSENT,
  POPUP_DISMISS_SECONDS,
  POPUP_EXIT_DELAY_MS,
  POPUP_FOOTER,
  POPUP_HEADLINE,
  POPUP_SCROLL_UP_PX,
  POPUP_SUBLINE,
  POPUP_SUBSCRIBED_SECONDS,
  armMouseExit,
  armTouchReturn,
  clientCookie,
  dismissedUntilActive,
  hasPopupEmailTraffic,
  isFastScrollUp,
  isPopupEnabled,
  isPopupExcludedPath,
  isPopupPreview,
  isTopEdgeExit,
  readCookie,
  shouldShowAfterHide,
  shouldSuppressPopup,
} from "../lib/popup.ts";
import { WAITLIST_CHECK_INBOX_BODY, WAITLIST_CHECK_INBOX_TITLE } from "../lib/waitlist.ts";

const secret = "test-signing-secret";
const now = 1_700_000_000_000;

test("pop-up is on unless the flag is off, mail is missing, or pre-launch is off", () => {
  const ready = {
    RESEND_API_KEY: "re_test",
    WAITLIST_SIGNING_SECRET: secret,
    NEXT_PUBLIC_PRELAUNCH_MODE: "true",
  };
  assert.equal(isPopupEnabled(ready), true);
  assert.equal(isPopupEnabled({ ...ready, NEXT_PUBLIC_POPUP_ENABLED: undefined }), true);
  assert.equal(isPopupEnabled({ ...ready, NEXT_PUBLIC_POPUP_ENABLED: "" }), true);
  assert.equal(isPopupEnabled({ ...ready, NEXT_PUBLIC_POPUP_ENABLED: "true" }), true);
  assert.equal(isPopupEnabled({ ...ready, NEXT_PUBLIC_POPUP_ENABLED: "0" }), false);
  assert.equal(isPopupEnabled({ ...ready, NEXT_PUBLIC_POPUP_ENABLED: " false " }), false);
  assert.equal(isPopupEnabled({ ...ready, NEXT_PUBLIC_POPUP_ENABLED: "FALSE" }), false);
  assert.equal(isPopupEnabled({ ...ready, RESEND_API_KEY: "" }), false);
  assert.equal(isPopupEnabled({ ...ready, RESEND_API_KEY: undefined }), false);
  assert.equal(isPopupEnabled({ ...ready, WAITLIST_SIGNING_SECRET: "  " }), false);
  assert.equal(isPopupEnabled({ ...ready, NEXT_PUBLIC_PRELAUNCH_MODE: "false" }), false);
});

test("excluded paths and email traffic suppress the pop-up", () => {
  for (const path of [
    "/waitlist",
    "/waitlist/",
    "/waitlist/confirm",
    "/unsubscribe",
    "/unsubscribe/extra",
    "/privacy",
    "/terms",
    "/copyright",
    "/contact",
    "/sheets",
    "/sheets/abc",
  ]) {
    assert.equal(isPopupExcludedPath(path), true, path);
  }
  for (const path of ["/", "/about", "/ordering", "/sheet", "/contacts"]) {
    assert.equal(isPopupExcludedPath(path), false, path);
  }

  assert.equal(hasPopupEmailTraffic("?utm_medium=email"), true);
  assert.equal(hasPopupEmailTraffic("utm_source=resend"), true);
  assert.equal(hasPopupEmailTraffic("?utm_source=newsletter&utm_medium=social"), true);
  assert.equal(hasPopupEmailTraffic("?from=email"), true);
  assert.equal(hasPopupEmailTraffic("?subscribed=1"), true);
  assert.equal(hasPopupEmailTraffic("?utm_source=homepage&utm_medium=web"), false);
  assert.equal(isPopupPreview("?popup_preview=1"), true);
  assert.equal(isPopupPreview("?popup_preview=0"), false);
});

test("dismissal, subscription, and preview decide whether to stay hidden", () => {
  const base = {
    pathname: "/",
    search: "",
    dismissedCookie: null,
    dismissedUntil: null,
    subscribedCookie: null,
    subscribedStorage: null,
    nowMs: now,
    preview: false,
  };
  assert.equal(shouldSuppressPopup(base), false);
  assert.equal(shouldSuppressPopup({ ...base, pathname: "/privacy" }), true);
  assert.equal(shouldSuppressPopup({ ...base, search: "?utm_medium=email" }), true);
  assert.equal(shouldSuppressPopup({ ...base, dismissedCookie: "1" }), true);
  assert.equal(shouldSuppressPopup({ ...base, dismissedUntil: String(now + 1000) }), true);
  assert.equal(shouldSuppressPopup({ ...base, dismissedUntil: String(now - 1) }), false);
  assert.equal(shouldSuppressPopup({ ...base, dismissedUntil: "nope" }), false);
  assert.equal(shouldSuppressPopup({ ...base, subscribedCookie: "1" }), true);
  assert.equal(shouldSuppressPopup({ ...base, subscribedStorage: "1" }), true);
  assert.equal(
    shouldSuppressPopup({
      ...base,
      pathname: "/sheets",
      subscribedCookie: "1",
      dismissedCookie: "1",
      preview: true,
    }),
    false,
  );
  assert.equal(dismissedUntilActive(String(now + POPUP_DISMISS_SECONDS * 1000), now), true);
  assert.equal(readCookie("a=1; sheetly_subscribed=1; b=2", "sheetly_subscribed"), "1");
  assert.equal(readCookie("", "sheetly_subscribed"), null);
  assert.match(clientCookie("sheetly_popup_dismissed", "1", POPUP_DISMISS_SECONDS, true), /Secure/);
  assert.match(clientCookie("sheetly_subscribed", "1", POPUP_SUBSCRIBED_SECONDS, false), /Max-Age=31536000/);
  assert.equal(POPUP_SUBSCRIBED_SECONDS, 365 * 24 * 60 * 60);
});

test("desktop exit waits five seconds and only the top edge counts", () => {
  assert.equal(isTopEdgeExit(0, POPUP_EXIT_DELAY_MS), true);
  assert.equal(isTopEdgeExit(-1, POPUP_EXIT_DELAY_MS + 1), true);
  assert.equal(isTopEdgeExit(0, POPUP_EXIT_DELAY_MS - 1), false);
  assert.equal(isTopEdgeExit(1, POPUP_EXIT_DELAY_MS + 5_000), false);
  assert.equal(armMouseExit(true), true);
  assert.equal(armMouseExit(false), false);
  assert.equal(armTouchReturn(true, true), true);
  assert.equal(armTouchReturn(false, true), false);
  assert.equal(armTouchReturn(false, false), true);
});

test("fast scroll-up needs a prior scroll down and 600px inside 400ms", () => {
  assert.equal(
    isFastScrollUp({
      scrolledDown: true,
      samples: [{ y: 1_000, t: 1_000 }],
      current: { y: 300, t: 1_300 },
    }),
    true,
  );
  assert.equal(
    isFastScrollUp({
      scrolledDown: false,
      samples: [{ y: 100, t: 1_000 }],
      current: { y: 0, t: 1_200 },
    }),
    false,
  );
  assert.equal(
    isFastScrollUp({
      scrolledDown: true,
      samples: [{ y: 1_000, t: 0 }],
      current: { y: 200, t: 5_000 },
    }),
    false,
  );
  assert.equal(
    isFastScrollUp({
      scrolledDown: true,
      samples: [{ y: POPUP_SCROLL_UP_PX, t: 1_000 }],
      current: { y: 50, t: 1_200 },
    }),
    false,
  );
  assert.equal(shouldShowAfterHide({ wasHidden: true, visible: true, elapsedMs: POPUP_EXIT_DELAY_MS }), true);
  assert.equal(shouldShowAfterHide({ wasHidden: true, visible: true, elapsedMs: POPUP_EXIT_DELAY_MS - 1 }), false);
  assert.equal(shouldShowAfterHide({ wasHidden: false, visible: true, elapsedMs: 9_000 }), false);
});

test("visible pop-up and inbox copy stays free of vendors, discounts, and countdowns", () => {
  const copy = [
    POPUP_HEADLINE,
    POPUP_SUBLINE,
    POPUP_BUTTON,
    POPUP_DISMISS,
    POPUP_EMAIL_PLACEHOLDER,
    POPUP_CONSENT,
    POPUP_FOOTER,
    WAITLIST_CHECK_INBOX_TITLE,
    WAITLIST_CHECK_INBOX_BODY,
  ].join("\n");
  assert.equal(POPUP_HEADLINE, "Your photos, as stickers. Be first to know.");
  assert.equal(POPUP_SUBLINE, "Join the list and we'll email you when Sheetly opens.");
  assert.equal(POPUP_BUTTON, "Notify me");
  assert.equal(POPUP_DISMISS, "No thanks");
  assert.equal(POPUP_EMAIL_PLACEHOLDER, "you@example.com");
  assert.equal(WAITLIST_CHECK_INBOX_TITLE, "Check your inbox");
  assert.equal(
    WAITLIST_CHECK_INBOX_BODY,
    "We sent you a link to confirm your email. Click it and you're on the list.",
  );
  assert.equal(POPUP_FOOTER, "Sheetly · Unsubscribe anytime.");
  assert.doesNotMatch(copy, /fal|supabase|resend|vercel|flux|discount|countdown|coupon|\bcode\b/i);
  assert.doesNotMatch(copy, /\+?\d[\d\s().-]{7,}\d/);
});
