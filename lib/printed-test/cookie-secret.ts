import type { Env } from "@/lib/download-secret";

/** Production uses the signing secret. A missing secret cannot seal the cookie. */
export function printedCookieSecret(env: Env): string | null {
  const dedicated = env.DOWNLOAD_SIGNING_SECRET?.trim() ?? "";
  if (env.VERCEL_ENV === "production" || env.NODE_ENV === "production") {
    return dedicated || null;
  }
  if (dedicated) {
    return dedicated;
  }
  return "printed-test-local";
}
