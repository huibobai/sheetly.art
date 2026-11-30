import type { Metadata } from "next";
import { LegalDocument, LegalLinks, LegalSection, SiteContactFacts } from "@/components/LegalDocument";

export const metadata: Metadata = {
  title: "Contact · sheetly.art",
  description: "How to email Sheetly about the site or a copyright notice.",
};

export default function ContactPage() {
  return (
    <LegalDocument
      title="Contact"
      lede="Email is how to reach the people who run Sheetly."
    >
      <LegalLinks current="contact" />

      <LegalSection title="How to reach us">
        <p>
          Questions about the site, and copyright or trademark notices, both go to this email. The report page says
          what a notice should include.
        </p>
        <SiteContactFacts linkTakedownPage />
      </LegalSection>
    </LegalDocument>
  );
}
