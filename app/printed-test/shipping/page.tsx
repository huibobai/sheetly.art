import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { LegalDocument, LegalSection, SupportEmailLink } from "@/components/LegalDocument";
import { PrintedDraftNav } from "@/components/PrintedDraftNav";
import { LegalTextLink } from "@/components/LegalTextLink";
import { printedTestEnabled } from "@/lib/printed-test/gate";

export const metadata: Metadata = {
  title: "Draft printed shipping · sheetly.art",
  robots: { index: false, follow: false },
};

export default function PrintedShippingPage() {
  return (
    <Suspense fallback={<p className="container printed-test">Opening the draft…</p>}>
      <ShippingDraft />
    </Suspense>
  );
}

async function ShippingDraft() {
  await connection();
  if (!printedTestEnabled()) {
    notFound();
  }
  return (
    <LegalDocument
      title="Printed sheet shipping (draft)"
      lede="Draft for the printed-sheet test on this preview. It is not the published notice."
    >
      <PrintedDraftNav current="shipping" />
      <LegalSection title="Where this test ships">
        <p>
          This test accepts a United States address and a $19.99 payment. Printful produces and ships the sheet after a
          person reviews it. This preview does not submit orders for fulfilment.
        </p>
      </LegalSection>
      <LegalSection title="Lost parcels">
        <p>
          If the parcel is lost, or the sheet arrives damaged or misprinted, report it within 21 days of delivery.
          Include photos. Use the <LegalTextLink href="/contact">contact form</LegalTextLink> or <SupportEmailLink />.
          The remedy is a free reprint or a refund. A refund is not sent until Printful accepts the claim.
        </p>
      </LegalSection>
      <LegalSection title="No return shipment">
        <p>We do not take physical returns. There is no return address. Do not send a sheet back.</p>
      </LegalSection>
    </LegalDocument>
  );
}
