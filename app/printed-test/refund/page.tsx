import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { LegalDocument, LegalSection, SupportEmailLink } from "@/components/LegalDocument";
import { PrintedDraftNav } from "@/components/PrintedDraftNav";
import { LegalTextLink } from "@/components/LegalTextLink";
import { printedTestEnabled } from "@/lib/printed-test/gate";

export const metadata: Metadata = {
  title: "Draft printed refunds · sheetly.art",
  robots: { index: false, follow: false },
};

export default function PrintedRefundPage() {
  return (
    <Suspense fallback={<p className="container printed-test">Opening the draft…</p>}>
      <RefundDraft />
    </Suspense>
  );
}

async function RefundDraft() {
  await connection();
  if (!printedTestEnabled()) {
    notFound();
  }
  return (
    <LegalDocument
      title="Printed sheet refunds (draft)"
      lede="Draft for the printed-sheet test on this preview. It is not the published notice."
    >
      <PrintedDraftNav current="refund" />
      <LegalSection title="No physical returns">
        <p>We do not take physical returns. There is no return address. Do not send a sheet back.</p>
      </LegalSection>
      <LegalSection title="What you can report">
        <p>If a sheet arrives damaged or misprinted, or the parcel is lost, report it within 21 days of delivery. Include photos.</p>
        <ul>
          <li>
            Use the <LegalTextLink href="/contact">contact form</LegalTextLink> or <SupportEmailLink />.
          </li>
          <li>The remedy is a free reprint or a refund.</li>
          <li>A refund is not sent until Printful, the print partner, accepts the claim.</li>
        </ul>
      </LegalSection>
    </LegalDocument>
  );
}
