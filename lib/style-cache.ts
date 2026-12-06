import { parseStorageRef } from "@/lib/image-source";
import { abuseMessage } from "@/lib/abuse-quota";
import { isUserId } from "@/lib/guest-migrate";
import { STYLE_PROMPTS, type StickerStyle } from "@/lib/sticker-styles";

/**
 * One paid image per photo + look.
 *
 * `/api/generate` counts every call in the `generate` scope, then calls the model.
 * It does not keep the picture, so a later call for the same photo cannot be
 * recognised on the server. A flag from the browser would let anyone skip the cap.
 * The browser therefore does not send that call again: the cache key is the
 * private object path (not the signed URL), the style id, and a hash of
 * `STYLE_PROMPTS[style]`. Download reads the stored URL. A look that was never
 * stored still goes through `/api/generate`, as it does today.
 */

const APPLIED_AT_DOWNLOAD = "Your photo stays as-is here. This look is applied when you download.";

export type StyleJobResult = {
  imageUrl?: string;
  error?: string;
  status: number;
  code: string | null;
};

export type StyleFallback = {
  key: string;
  status: number;
  code: string | null;
  message: string | null;
};

export type ResolvedStyle = {
  url: string | null;
  key: string | null;
  reason: "hit" | "legacy" | "miss" | "stale-prompt";
};

/** FNV-1a 32-bit. Stable across sessions so a prompt edit changes the key. */
export function promptVersion(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function stylePromptVersion(style: StickerStyle): string {
  return promptVersion(STYLE_PROMPTS[style]);
}

/** Path inside `uploads_private`, or `legacy/<file>` for an old public upload. */
export function styleObjectPath(imageUrl: string, projectUrl: string): string | null {
  if (!imageUrl || !projectUrl) {
    return null;
  }
  const ref = parseStorageRef(imageUrl.split("#")[0], projectUrl);
  if (!ref) {
    return null;
  }
  return ref.kind === "private" ? ref.path : `legacy/${ref.path}`;
}

export function styleCacheKey(objectPath: string, style: string, version: string): string {
  return `${objectPath}|${style}|${version}`;
}

export function rewriteStyleCacheKey(key: string, fromId: string, toId: string): string {
  if (!isUserId(fromId) || !isUserId(toId)) {
    return key;
  }
  const from = fromId.toLowerCase();
  const to = toId.toLowerCase();
  if (from === to) {
    return key;
  }
  const parts = key.split("|");
  if (parts.length !== 3) {
    return key;
  }
  const [path, style, version] = parts;
  if (!path.toLowerCase().startsWith(`${from}/`)) {
    return key;
  }
  return styleCacheKey(`${to}/${path.slice(path.indexOf("/") + 1)}`, style, version);
}

export function resolveCachedUrl(input: {
  objectPath: string | null;
  style: string;
  prompt: string;
  results: Partial<Record<string, string>> | null | undefined;
  keys: Partial<Record<string, string>> | null | undefined;
}): ResolvedStyle {
  const version = promptVersion(input.prompt);
  const key = input.objectPath ? styleCacheKey(input.objectPath, input.style, version) : null;
  const url = input.results?.[input.style] || null;
  if (!url) {
    return { url: null, key, reason: "miss" };
  }
  const stored = input.keys?.[input.style];
  if (!stored) {
    return { url, key, reason: "legacy" };
  }
  if (key && stored === key) {
    return { url, key, reason: "hit" };
  }
  const storedVersion = stored.split("|").at(-1) ?? "";
  if (storedVersion !== version) {
    return { url: null, key, reason: "stale-prompt" };
  }
  return { url: null, key, reason: "miss" };
}

export type StyleFetchPlan = "use-cache" | "join" | "start";

/** `use-cache` and `join` must not consume a generate slot. Only `start` does. */
export function planStyleFetch(input: { cachedUrl: string | null; inflight: boolean }): StyleFetchPlan {
  if (input.cachedUrl) {
    return "use-cache";
  }
  if (input.inflight) {
    return "join";
  }
  return "start";
}

export function createStyleJobs() {
  const pending = new Map<string, Promise<StyleJobResult>>();
  return {
    promise(key: string) {
      return pending.get(key) ?? null;
    },
    forget(key: string) {
      pending.delete(key);
    },
    run(key: string, start: () => Promise<StyleJobResult>) {
      const existing = pending.get(key);
      if (existing) {
        return existing;
      }
      const promise = start();
      pending.set(key, promise);
      return promise;
    },
  };
}

export function makingLookCopy(label: string) {
  return `Making your ${label} look…`;
}

const CAP_MESSAGES = [
  abuseMessage("generate", { allowed: false, reason: "ip_hour", retryAfterSeconds: 1 }),
  abuseMessage("generate", { allowed: false, reason: "ip_day", retryAfterSeconds: 1 }),
  abuseMessage("generate", { allowed: false, reason: "global_day", retryAfterSeconds: 1 }),
  abuseMessage("generate", { allowed: false, reason: "unavailable" }),
] as const;

function capMessage(message: string | null | undefined) {
  const text = message?.trim() ?? "";
  return CAP_MESSAGES.find((item) => item === text) ?? null;
}

/**
 * The sample view is the fallback. Say the look is applied at download only when
 * a later generate call would still be allowed. A cap or an unreadable counter
 * uses the message from `lib/abuse-quota.ts` instead.
 */
export function previewFallbackCopy(input: {
  label: string;
  status: number;
  code?: string | null;
  message?: string | null;
}): { text: string; sayAppliedAtDownload: boolean } {
  const known = capMessage(input.message);
  const blocked = input.status === 429 || input.code === "rate_limited" || input.code === "unavailable" || Boolean(known);
  if (!blocked) {
    return { text: `${input.label}. ${APPLIED_AT_DOWNLOAD}`, sayAppliedAtDownload: true };
  }
  if (known) {
    return { text: known, sayAppliedAtDownload: false };
  }
  if (input.code === "unavailable") {
    return {
      text: abuseMessage("generate", { allowed: false, reason: "unavailable" }),
      sayAppliedAtDownload: false,
    };
  }
  const message = input.message?.trim();
  if (message) {
    return { text: message, sayAppliedAtDownload: false };
  }
  return {
    text: abuseMessage("generate", { allowed: false, reason: "ip_hour", retryAfterSeconds: 1 }),
    sayAppliedAtDownload: false,
  };
}
