import { connection } from "next/server";
import { notFound } from "next/navigation";
import { LegalDocument, LegalSection, SupportEmailLink } from "@/components/LegalDocument";
import { LegalTextLink } from "@/components/LegalTextLink";
import { printedFlowEnabled } from "@/lib/printed-test/gate";

export const instant = false;

export const metadata = {
  title: "Refunds · sheetly.art",
  robots: { index: false, follow: false },
};

export default async function RefundsPage() {
  await connection();
  if (!printedFlowEnabled()) {
    notFound();
  }
  return (
    <div className="sheet-legal">
      <LegalDocument title="Refunds" lede="We do not take physical returns. There is no return address.">
        <LegalSection title="What you can report">
          <p>
            If a sheet arrives damaged or misprinted, or the parcel is lost, report it within 21 days of delivery and include photos.
            Use the <LegalTextLink href="/contact">contact form</LegalTextLink> or <SupportEmailLink />.
          </p>
          <p>The remedy is a free reprint or a refund. A refund is not sent until Printful accepts the claim.</p>
        </LegalSection>
      </LegalDocument>
    </div>
  );
}
