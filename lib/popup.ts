/**
 * Exit-intent pop-up rules. Pure functions so tests can run without a browser.
 * The layout decides `enabled` on the server. The client applies the rest.
 */

import { isPrelaunch, type Env } from "./launch";

export const POPUP_DISMISSED_KEY = "sheetly_popup_dismissed";
export const POPUP_SUBSCRIBED_KEY = "sheetly_subscribed";
export const POPUP_DISMISS_SECONDS = 14 * 24 * 60 * 60;
export const POPUP_SUBSCRIBED_SECONDS = 365 * 24 * 60 * 60;
export const POPUP_EXIT_DELAY_MS = 5_000;
export const POPUP_SCROLL_UP_PX = 600;
export const POPUP_SCROLL_WINDOW_MS = 400;

export const POPUP_HEADLINE = "Your photos, as stickers. Be first to know.";
export const POPUP_SUBLINE = "Join the list and we'll email you when Sheetly opens.";
export const POPUP_EMAIL_PLACEHOLDER = "you@example.com";
export const POPUP_BUTTON = "Notify me";
export const POPUP_DISMISS = "No thanks";
export const POPUP_CONSENT = "Email me when Sheetly opens.";
export const POPUP_PRIVACY_LABEL = "Privacy";
export const POPUP_FOOTER = "Sheetly · Unsubscribe anytime.";

const EXCLUDED_PREFIXES = [
  "/waitlist",
  "/unsubscribe",
  "/privacy",
  "/terms",
  "/copyright",
  "/contact",
  "/sheets",
] as const;

export function isPopupEnabled(env: Env): boolean {
  const flag = env.NEXT_PUBLIC_POPUP_ENABLED?.trim().toLowerCase();
  if (flag === "0" || flag === "false") {
    return false;
  }
  if (!env.RESEND_API_KEY?.trim()) {
    return false;
  }
  if (!env.WAITLIST_SIGNING_SECRET?.trim()) {
    return false;
  }
  return isPrelaunch(env);
}

export function normalizePopupPath(pathname: string): string {
  const bare = (pathname.split("?")[0] ?? "/").split("#")[0] ?? "/";
  if (bare.length > 1 && bare.endsWith("/")) {
    return bare.slice(0, -1);
  }
  return bare || "/";
}

export function isPopupExcludedPath(pathname: string): boolean {
  const path = normalizePopupPath(pathname);
  return EXCLUDED_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

export function hasPopupEmailTraffic(search: string): boolean {
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  if (params.get("utm_medium") === "email") {
    return true;
  }
  const source = params.get("utm_source");
  if (source === "resend" || source === "newsletter") {
    return true;
  }
  if (params.get("from") === "email") {
    return true;
  }
  return params.get("subscribed") === "1";
}

export function isPopupPreview(search: string): boolean {
  return new URLSearchParams(search.replace(/^\?/, "")).get("popup_preview") === "1";
}

export function readCookie(documentCookie: string, name: string): string | null {
  for (const part of documentCookie.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq === -1) {
      continue;
    }
    if (trimmed.slice(0, eq) === name) {
      return decodeURIComponent(trimmed.slice(eq + 1));
    }
  }
  return null;
}

export function clientCookie(name: string, value: string, maxAgeSeconds: number, secure: boolean): string {
  const securePart = secure ? "; Secure" : "";
  return `${name}=${value}; Max-Age=${maxAgeSeconds}; Path=/; SameSite=Lax${securePart}`;
}

export function clearClientCookie(name: string): string {
  return `${name}=; Max-Age=0; Path=/; SameSite=Lax`;
}

export function dismissedUntilActive(raw: string | null, nowMs: number): boolean {
  if (!raw || !/^\d+$/.test(raw)) {
    return false;
  }
  const until = Number(raw);
  return Number.isFinite(until) && until > nowMs;
}

export function shouldSuppressPopup(input: {
  pathname: string;
  search: string;
  dismissedCookie: string | null;
  dismissedUntil: string | null;
  subscribedCookie: string | null;
  subscribedStorage: string | null;
  nowMs: number;
  preview: boolean;
}): boolean {
  if (input.preview) {
    return false;
  }
  if (isPopupExcludedPath(input.pathname)) {
    return true;
  }
  if (hasPopupEmailTraffic(input.search)) {
    return true;
  }
  if (input.subscribedCookie === "1" || input.subscribedStorage === "1") {
    return true;
  }
  if (input.dismissedCookie === "1") {
    return true;
  }
  return dismissedUntilActive(input.dismissedUntil, input.nowMs);
}

export function isTopEdgeExit(clientY: number, elapsedMs: number): boolean {
  return clientY <= 0 && elapsedMs >= POPUP_EXIT_DELAY_MS;
}

export function armMouseExit(finePointer: boolean): boolean {
  return finePointer;
}

export function armTouchReturn(coarsePointer: boolean, finePointer: boolean): boolean {
  return coarsePointer || !finePointer;
}

export type ScrollSample = { y: number; t: number };

/** True when the person has been down the page and then moves up quickly. */
export function isFastScrollUp(input: {
  scrolledDown: boolean;
  samples: ScrollSample[];
  current: ScrollSample;
}): boolean {
  if (!input.scrolledDown) {
    return false;
  }
  const windowStart = input.current.t - POPUP_SCROLL_WINDOW_MS;
  const inWindow = input.samples.filter((sample) => sample.t >= windowStart && sample.t <= input.current.t);
  inWindow.push(input.current);
  const highest = Math.max(...inWindow.map((sample) => sample.y));
  return highest - input.current.y >= POPUP_SCROLL_UP_PX;
}

export function shouldShowAfterHide(input: {
  wasHidden: boolean;
  visible: boolean;
  elapsedMs: number;
}): boolean {
  return input.wasHidden && input.visible && input.elapsedMs >= POPUP_EXIT_DELAY_MS;
}
