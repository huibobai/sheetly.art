import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { NoticePage } from "@/components/NoticePage";
import { PopupMemory } from "@/components/PopupMemory";
import { NOINDEX_ROBOTS, siteOrigin } from "@/lib/launch";
import { clockMs } from "@/lib/waitlist-token";
import { confirmWaitlistAddress } from "@/lib/waitlist-flow";
import { sendWaitlistEmail } from "@/lib/waitlist-email";
import { createWaitlistStore } from "@/lib/waitlist-store";

export const metadata: Metadata = {
  title: "Confirm your spot · sheetly.art",
  description: "Confirm your email and we'll write when Sheetly opens.",
  robots: NOINDEX_ROBOTS,
};

function first(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }
  return value ?? "";
}

export default function ConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ e?: string | string[]; t?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<p className="muted container footer-page">Checking that link…</p>}>
      <ConfirmResult searchParams={searchParams} />
    </Suspense>
  );
}

async function ConfirmResult({
  searchParams,
}: {
  searchParams: Promise<{ e?: string | string[]; t?: string | string[] }>;
}) {
  await connection();
  const params = await searchParams;
  const store = await createWaitlistStore();
  const result = await confirmWaitlistAddress({
    email: first(params.e),
    token: first(params.t),
    store,
    env: process.env,
    origin: siteOrigin(),
    nowMs: clockMs(),
    send: (message) => sendWaitlistEmail(message, process.env),
  });

  if (result === "confirmed") {
    return (
      <>
        <NoticePage
          title="You're on the list"
          body="Thanks for confirming. We'll email you when Sheetly opens."
          action={{ href: "/", label: "Try the sticker maker" }}
        />
        <PopupMemory mode="subscribed" />
      </>
    );
  }

  if (result === "unavailable") {
    return (
      <NoticePage
        title="We couldn't confirm that"
        body="Please try the link again in a little while."
      />
    );
  }

  return (
    <NoticePage
      title="That link doesn't work"
      body="It may have expired. Join again from the home page and we'll send a new email."
      action={{ href: "/", label: "Back to Sheetly" }}
    />
  );
}
