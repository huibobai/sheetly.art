import { connection } from "next/server";
import { siteOrigin } from "@/lib/launch";
import { sendWaitlistEmail } from "@/lib/waitlist-email";
import { createWaitlistStore } from "@/lib/waitlist-store";
import { cronAuthorized, handleWelcomeCron } from "@/lib/welcome-series";

export const maxDuration = 60;

/**
 * Vercel Cron GET, once a day (Hobby). Auth runs before the database client.
 * `connection()` keeps the handler on the request, which cache components require.
 */
export async function GET(request: Request) {
  await connection();
  if (!cronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ ok: false }, { status: 401 });
  }
  const store = await createWaitlistStore();
  return handleWelcomeCron(request, {
    env: process.env,
    store,
    send: (message) => sendWaitlistEmail(message, process.env),
    origin: siteOrigin(),
  });
}
