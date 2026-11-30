import { connection } from "next/server";
import { unsubscribeWaitlistAddress } from "@/lib/waitlist-flow";
import { createWaitlistStore } from "@/lib/waitlist-store";

export const maxDuration = 15;

export async function POST(request: Request) {
  await connection();
  const url = new URL(request.url);
  const store = await createWaitlistStore();
  const result = await unsubscribeWaitlistAddress({
    email: url.searchParams.get("e") ?? "",
    token: url.searchParams.get("t") ?? "",
    store,
    env: process.env,
  });
  if (result !== "done") {
    return new Response(null, { status: result === "unavailable" ? 503 : 400 });
  }
  return new Response(null, { status: 200 });
}
