/**
 * Set these in the Vercel project for Production and Preview, before the build:
 * - NEXT_PUBLIC_SUPABASE_URL
 * - NEXT_PUBLIC_SUPABASE_ANON_KEY
 * - FAL_KEY (server only, read in app/api/generate/route.ts)
 * Optional, server only (see lib/abuse-quota.ts). Open-access caps. Defaults:
 * - ABUSE_GENERATE_IP_HOUR=12  ABUSE_GENERATE_IP_DAY=24  ABUSE_GENERATE_GLOBAL_DAY=60
 * - ABUSE_UPLOAD_IP_HOUR=40    ABUSE_UPLOAD_IP_DAY=80   ABUSE_UPLOAD_GLOBAL_DAY=1500
 * - ABUSE_SHEET_IP_HOUR=240    ABUSE_SHEET_IP_DAY=1200  ABUSE_SHEET_GLOBAL_DAY=20000
 * The older GENERATE_* / GUEST_* names still describe lib/generation-quota.ts.
 * /api/generate no longer calls that function.
 * Pre-launch (see lib/launch.ts and README):
 * - NEXT_PUBLIC_PRELAUNCH_MODE (unset means on; set to false and redeploy to open)
 * - PRELAUNCH_MODE (optional server fallback when the public variable is blank)
 * - NEXT_PUBLIC_SITE_URL (optional absolute origin for sitemap.xml and canonicals; default https://www.sheetly.art)
 * - WAITLIST_IP_PER_MINUTE_LIMIT / WAITLIST_IP_DAILY_LIMIT (signup attempts per IP)
 * Waitlist mail (server only, required before the pop-up or confirm links work):
 * - RESEND_API_KEY
 * - WAITLIST_SIGNING_SECRET
 * - RESEND_FROM (optional, default Sheetly <hello@send.sheetly.art>)
 * - CRON_SECRET (server only; Vercel Cron sends it as a Bearer token)
 * - NEXT_PUBLIC_POPUP_ENABLED (optional; 0 or false hides the pop-up)
 * - SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY (optional service role)
 * Paid downloads (server only, never NEXT_PUBLIC_):
 * - PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET (sandbox app; missing = payments unavailable)
 * - PAYPAL_API_BASE (default https://api-m.sandbox.paypal.com; live host refused unless PAYPAL_ENV=live)
 * - PAYPAL_WEBHOOK_ID (optional; the webhook route is 404 until this is set)
 * - DOWNLOAD_SIGNING_SECRET (production fails closed if absent; preview may derive a key from WAITLIST_SIGNING_SECRET)
 * - ABUSE_DOWNLOAD_IP_HOUR / ABUSE_DOWNLOAD_IP_DAY / ABUSE_DOWNLOAD_GLOBAL_DAY (optional)
 */

export function supabaseUrl() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) {
    throw new Error("Set NEXT_PUBLIC_SUPABASE_URL.");
  }
  return url;
}

export function supabaseAnonKey() {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!key) {
    throw new Error("Set NEXT_PUBLIC_SUPABASE_ANON_KEY.");
  }
  return key;
}
