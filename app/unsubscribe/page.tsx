import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { NoticePage } from "@/components/NoticePage";
import { PopupMemory } from "@/components/PopupMemory";
import { NOINDEX_ROBOTS } from "@/lib/launch";
import { unsubscribeWaitlistAddress } from "@/lib/waitlist-flow";
import { createWaitlistStore } from "@/lib/waitlist-store";

export const metadata: Metadata = {
  title: "Unsubscribe · sheetly.art",
  description: "Stop emails about Sheetly opening.",
  robots: NOINDEX_ROBOTS,
};

function first(value: string | string[] | undefined): string {
  if (Array.isArray(value)) {
    return value[0] ?? "";
  }
  return value ?? "";
}

export default function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ e?: string | string[]; t?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<p className="muted container footer-page">Updating your email…</p>}>
      <UnsubscribeResult searchParams={searchParams} />
    </Suspense>
  );
}

async function UnsubscribeResult({
  searchParams,
}: {
  searchParams: Promise<{ e?: string | string[]; t?: string | string[] }>;
}) {
  await connection();
  const params = await searchParams;
  const store = await createWaitlistStore();
  const result = await unsubscribeWaitlistAddress({
    email: first(params.e),
    token: first(params.t),
    store,
    env: process.env,
  });

  if (result === "done") {
    return (
      <>
        <NoticePage
          title="You're unsubscribed"
          body="We won't email you about Sheetly opening."
        />
        <PopupMemory mode="cleared" />
      </>
    );
  }

  if (result === "unavailable") {
    return (
      <NoticePage
        title="We couldn't update that"
        body="Please try the link again in a little while."
      />
    );
  }

  return (
    <NoticePage
      title="That link doesn't work"
      body="The unsubscribe link is incomplete. Use the link from the email."
    />
  );
}
