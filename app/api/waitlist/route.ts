import { connection } from "next/server";
import { siteOrigin } from "@/lib/launch";
import { createWaitlistLimiter } from "@/lib/waitlist";
import { sendWaitlistEmail } from "@/lib/waitlist-email";
import { handleWaitlistPost } from "@/lib/waitlist-flow";
import { createWaitlistStore } from "@/lib/waitlist-store";

export const maxDuration = 15;

const limiter = createWaitlistLimiter();

export async function POST(request: Request) {
  await connection();
  const store = await createWaitlistStore();
  return handleWaitlistPost(request, {
    env: process.env,
    nowMs: Date.now(),
    limiter,
    store,
    origin: siteOrigin(),
    send: (message) => sendWaitlistEmail(message, process.env),
  });
}
