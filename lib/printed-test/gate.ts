import type { Env } from "@/lib/download-secret";

/**
 * Preview test switch. Production ignores this flag.
 * The public order paths stay closed in lib/launch.ts.
 */
export function printedTestEnabled(env: Env = process.env): boolean {
  if (env.VERCEL_ENV === "production") {
    return false;
  }
  return env.SHEETLY_PRINTED_TEST?.trim() === "1";
}

/**
 * Go-live switch for the printed flow and live PayPal.
 * Left off. Production stays closed until this is set at the go-live merge.
 * This code does not set the variable.
 */
export function printedLaunchEnabled(env: Env = process.env): boolean {
  return env.SHEETLY_PRINTED_LAUNCH?.trim() === "1";
}

/** Preview test, or production only when the launch switch is on. */
export function printedFlowEnabled(env: Env = process.env): boolean {
  if (env.VERCEL_ENV === "production") {
    return printedLaunchEnabled(env);
  }
  return printedTestEnabled(env);
}

/** These Supabase projects are production, staging, and slumbero. Never write the test there. */
const BLOCKED_DATABASE_REFS = ["kryvetmamtmjoognrtuj", "rufxzlbcewgzjwwpdsfw", "jbgvcoqjqdojbfezndwt"];

export function printedDatabaseBlocked(url: string | undefined): boolean {
  if (!url?.trim()) {
    return true;
  }
  return BLOCKED_DATABASE_REFS.some((ref) => url.includes(ref));
}
