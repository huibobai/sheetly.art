import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { LegalDocument, LegalSection, SupportEmailLink } from "@/components/LegalDocument";
import { PrintedDraftNav } from "@/components/PrintedDraftNav";
import { LegalTextLink } from "@/components/LegalTextLink";
import { printedTestEnabled } from "@/lib/printed-test/gate";

export const metadata: Metadata = {
  title: "Draft printed terms · sheetly.art",
  robots: { index: false, follow: false },
};

export default function PrintedTermsPage() {
  return (
    <Suspense fallback={<p className="container printed-test">Opening the draft…</p>}>
      <TermsDraft />
    </Suspense>
  );
}

async function TermsDraft() {
  await connection();
  if (!printedTestEnabled()) {
    notFound();
  }
  return (
    <LegalDocument
      title="Printed sheet terms (draft)"
      lede="Draft for the printed-sheet test on this preview. It is not the published notice, and it is not on the live site."
    >
      <PrintedDraftNav current="terms" />
      <LegalSection title="Who runs this">
        <p>
          Questions go to <SupportEmailLink />.
        </p>
        <p className="text-xs leading-5 text-muted">Sheetly is operated by BrainStock Co., Ltd. [BRAINSTOCK_HK_ADDRESS]</p>
      </LegalSection>
      <LegalSection title="What this test is">
        <p>
          This preview can take a United States shipping address and a $19.99 payment in the PayPal sandbox for one
          printed sticker sheet. The free in-browser looks stay free and do not use a model. The $3.99 download pack is
          a separate purchase and is unchanged.
        </p>
      </LegalSection>
      <LegalSection title="Your photos">
        <p>You warrant, for every photo you add, that:</p>
        <ul>
          <li>you own it, or you have the rights you need to use it here, and</li>
          <li>the people in it agree to that use.</li>
        </ul>
      </LegalSection>
      <LegalSection title="Proof, redo, and review">
        <p>
          A proof is made only after the sandbox payment is confirmed on our server. You may approve that proof, or use
          one free redo and then approve. After you approve, a person reviews the sheet. Nothing is sent to print on
          its own, and you cannot mark the review yourself.
        </p>
      </LegalSection>
      <LegalSection title="Damage, misprint, or a lost parcel">
        <p>
          If a sheet arrives damaged or misprinted, or the parcel is lost, report it within 21 days of delivery. Include
          photos. Use the <LegalTextLink href="/contact">contact form</LegalTextLink> or <SupportEmailLink />. The
          remedy is a free reprint or a refund. A refund is not sent until Printful, the print partner, accepts the
          claim.
        </p>
      </LegalSection>
      <LegalSection title="No physical returns">
        <p>We do not take physical returns. There is no return address. Do not send a sheet back.</p>
      </LegalSection>
    </LegalDocument>
  );
}
