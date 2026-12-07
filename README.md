# Sheetly

A Next.js app for turning photos into sticker sheets.

## Requirements

- Node.js 18.18 or later
- npm

## Run the project

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## Deploy on Vercel

Set these environment variables for Production and Preview before the build:

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `FAL_KEY`

`FAL_KEY` stays on the server. Do not prefix it with `NEXT_PUBLIC_`.

Optional server-only limits (defaults in parentheses):

- `GENERATE_DAILY_LIMIT` (20) — AI styles per signed-in user per rolling 24 hours
- `GENERATE_PER_MINUTE_LIMIT` (3) — AI styles per user per rolling minute
- `GUEST_GENERATE_DAILY_LIMIT` (3) — AI styles per anonymous visitor per rolling 24 hours
- `GUEST_IP_DAILY_LIMIT` (9) — AI styles per IP across anonymous visitors per rolling 24 hours
- `GUEST_IP_PER_MINUTE_LIMIT` (6) — AI styles per IP across anonymous visitors per rolling minute

## Pre-launch

The site is in pre-launch mode until launch day. People can still make a sticker sheet, sign in, and download it. Public pages are open to search engines. There is no way to pay or order a printed sheet.

Leave `NEXT_PUBLIC_PRELAUNCH_MODE` unset. Unset means on. `PRELAUNCH_MODE` is a server-only fallback used only when the public variable is unset or blank.

Accepted off values are `false`, `0`, `off`, and `no`. Any other value leaves pre-launch on, so a typo cannot open orders.

Launch day is one switch:

1. Set `NEXT_PUBLIC_PRELAUNCH_MODE` to `false`.
2. Redeploy. The public value is read when the site is built, so saving it in the dashboard is not enough on its own.

Optional:

- `NEXT_PUBLIC_SITE_URL` — origin written into `sitemap.xml` and page canonicals (default `https://www.sheetly.art`). A server-only `SITE_URL` is used when the public variable is blank. `robots.txt` always lists the sitemap. The apex host `sheetly.art` is written as `www.sheetly.art`.
- `WAITLIST_IP_PER_MINUTE_LIMIT` (6) and `WAITLIST_IP_DAILY_LIMIT` (9) — waitlist attempts per IP, same idea as the guest IP caps

The homepage, `/waitlist`, and the exit-intent pop-up post to `/api/waitlist`. Rows go in `public.waitlist` (email, created_at, source, consent, and after the double opt-in migration, `confirmed_at` and `unsubscribed_at`). A signup sends a confirm email. The address is on the list only after that link is opened. Apply `supabase/migrations/20261112090000_create_waitlist.sql` first if it is not already on the database. `supabase/migrations/20261130143000_waitlist_double_opt_in.sql` will be applied to production by Sheetly · Coding after a backup. It inserts no signing secret; that row is added separately and must match `WAITLIST_SIGNING_SECRET`. Until those files have been run, the form answers that the waitlist is not ready yet.

The pop-up is on unless `NEXT_PUBLIC_POPUP_ENABLED` is `0` or `false` (that public value is read at build time). It also stays off when `RESEND_API_KEY` or `WAITLIST_SIGNING_SECRET` is missing, or when pre-launch mode is off. Set `RESEND_FROM` to change the sender; the default is `Sheetly <hello@send.sheetly.art>`. `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) is optional. When it is unset, confirm and unsubscribe go through SQL functions in the double opt-in migration.

Signing up again with an address that is still unconfirmed resends the confirm email at most once an hour. The reply stays "Check your inbox" either way. After confirm, two brand emails go out about 3 days and about 10 days later. Vercel Cron calls `GET /api/cron/welcome-series` at 01:00 UTC (`vercel.json`, once a day on Hobby). Set `CRON_SECRET`. Vercel sends `Authorization: Bearer <CRON_SECRET>`. The route refuses the call when that variable is missing or the header does not match. Apply `supabase/migrations/20261130200000_welcome_series.sql` before expecting those emails. Sheetly · Coding applies it on production before the merge. It inserts no secret. Until it has been run, signups still work and the cron logs and skips. A row is in the series only when both `created_at` and `confirmed_at` are on or after the time that migration runs, so the row already in the table is not emailed.

No checkout exists yet. `assertNotPrelaunch()` in `lib/launch.ts` is the guard to call at the start of a future order route. While pre-launch is on, `/order`, `/checkout`, and those paths under `/api` respond with “Opening soon”.

Guest sign-in also needs settings on the Supabase project. See `docs/supabase-staging-auth-setup.md`. Those settings are not applied from this repo.

Google sign-in sends the visitor back to `/auth/callback` on the host they are using, including a Vercel domain. In Supabase, under Authentication → URL Configuration, add that callback to Redirect URLs, for example `https://<your-domain>/auth/callback`.

## Scripts

- `npm run dev` — start the development server
- `npm run build` — create a production build
- `npm run start` — run the production server
- `npm run lint` — run ESLint
