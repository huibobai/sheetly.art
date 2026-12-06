import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { LegalDocument, LegalSection, SupportEmailLink } from "@/components/LegalDocument";
import { PrintedDraftNav } from "@/components/PrintedDraftNav";
import { printedTestEnabled } from "@/lib/printed-test/gate";

export const metadata: Metadata = {
  title: "Draft printed privacy · sheetly.art",
  robots: { index: false, follow: false },
};

export default function PrintedPrivacyPage() {
  return (
    <Suspense fallback={<p className="container printed-test">Opening the draft…</p>}>
      <PrivacyDraft />
    </Suspense>
  );
}

async function PrivacyDraft() {
  await connection();
  if (!printedTestEnabled()) {
    notFound();
  }
  return (
    <LegalDocument
      title="Printed sheet privacy (draft)"
      lede="Draft for the printed-sheet test on this preview. It is not the published privacy notice."
    >
      <PrintedDraftNav current="privacy" />
      <LegalSection title="What this test uses">
        <p>
          The test uses the photo you add, the look you pick, a United States shipping address, and the payment status
          PayPal returns. We do not store card numbers. PayPal processes the sandbox payment.
        </p>
      </LegalSection>
      <LegalSection title="The free preview">
        <p>Choosing a look on the free preview paints it in your browser. That step does not send the photo to a model.</p>
      </LegalSection>
      <LegalSection title="Printful">
        <p>
          Printful is the print partner and the processor for production. After you pay and approve the proof, the
          print file and the shipping details go to Printful so the sheet can be produced and shipped. They go there
          only after that payment and that approval, and only once a person has reviewed the order.
        </p>
      </LegalSection>
      <LegalSection title="Questions">
        <p>
          Email <SupportEmailLink />.
        </p>
      </LegalSection>
    </LegalDocument>
  );
}
