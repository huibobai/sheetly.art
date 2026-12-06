import type { Env } from "@/lib/download-secret";

/**
 * Preview-only switch. Production stays off even if the flag is copied there.
 * The public order paths stay closed in lib/launch.ts. This test uses /printed-test.
 */
export function printedTestEnabled(env: Env = process.env): boolean {
  if (env.VERCEL_ENV === "production") {
    return false;
  }
  return env.SHEETLY_PRINTED_TEST?.trim() === "1";
}

/** These Supabase projects are production, staging, and slumbero. Never write the test there. */
const BLOCKED_DATABASE_REFS = ["kryvetmamtmjoognrtuj", "rufxzlbcewgzjwwpdsfw", "jbgvcoqjqdojbfezndwt"];

export function printedDatabaseBlocked(url: string | undefined): boolean {
  if (!url?.trim()) {
    return true;
  }
  return BLOCKED_DATABASE_REFS.some((ref) => url.includes(ref));
}
