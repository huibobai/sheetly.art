import { connection } from "next/server";
import { notFound } from "next/navigation";
import { LegalDocument, LegalSection, SupportEmailLink } from "@/components/LegalDocument";
import { LegalTextLink } from "@/components/LegalTextLink";
import { printedFlowEnabled } from "@/lib/printed-test/gate";

export const instant = false;

export const metadata = {
  title: "Shipping · sheetly.art",
  robots: { index: false, follow: false },
};

export default async function ShippingPage() {
  await connection();
  if (!printedFlowEnabled()) {
    notFound();
  }
  return (
    <div className="sheet-legal">
      <LegalDocument
        title="Shipping"
        lede="We print an A5 sticker sheet and ship it to a United States address for $19.99."
      >
        <LegalSection title="Where we ship">
          <p>This order ships in the United States. A person checks the sheet before it prints. It is not sent to print on its own.</p>
        </LegalSection>
        <LegalSection title="If something is wrong">
          <p>
            If a sheet arrives damaged or misprinted, or the parcel is lost, report it within 21 days of delivery and include photos.
            Use the <LegalTextLink href="/contact">contact form</LegalTextLink> or <SupportEmailLink />.
            The remedy is a free reprint or a refund. A refund is not sent until Printful accepts the claim.
          </p>
        </LegalSection>
        <LegalSection title="Returns">
          <p>We do not take physical returns. There is no return address.</p>
        </LegalSection>
      </LegalDocument>
    </div>
  );
}
