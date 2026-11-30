/**
 * Set these in the Vercel project for Production and Preview, before the build:
 * - NEXT_PUBLIC_SUPABASE_URL
 * - NEXT_PUBLIC_SUPABASE_ANON_KEY
 * - FAL_KEY (server only, read in app/api/generate/route.ts)
 * Optional, server only (see lib/generation-quota.ts):
 * - GENERATE_DAILY_LIMIT (AI styles per signed-in user per rolling 24 h, default 20)
 * - GENERATE_PER_MINUTE_LIMIT (AI styles per user per rolling minute, default 3)
 * - GUEST_GENERATE_DAILY_LIMIT (AI styles per anonymous visitor per rolling 24 h, default 3)
 * - GUEST_IP_DAILY_LIMIT (AI styles per IP across anonymous visitors per rolling 24 h, default 9)
 * - GUEST_IP_PER_MINUTE_LIMIT (AI styles per IP across anonymous visitors per rolling minute, default 6)
 * Pre-launch (see lib/launch.ts and README):
 * - NEXT_PUBLIC_PRELAUNCH_MODE (unset means on; set to false and redeploy to open)
 * - PRELAUNCH_MODE (optional server fallback when the public variable is blank)
 * - NEXT_PUBLIC_SITE_URL (optional absolute origin for sitemap.xml)
 * - WAITLIST_IP_PER_MINUTE_LIMIT / WAITLIST_IP_DAILY_LIMIT (signup attempts per IP)
 * Waitlist mail (server only, required before the pop-up or confirm links work):
 * - RESEND_API_KEY
 * - WAITLIST_SIGNING_SECRET
 * - RESEND_FROM (optional, default Sheetly <hello@send.sheetly.art>)
 * - CRON_SECRET (server only; Vercel Cron sends it as a Bearer token)
 * - NEXT_PUBLIC_POPUP_ENABLED (optional; 0 or false hides the pop-up)
 * - SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY (optional service role)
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
