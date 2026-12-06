import type { Metadata } from "next";
import { OpeningSoon } from "@/components/OpeningSoon";
import { isPrelaunch } from "@/lib/launch";
import { siteCopy } from "@/lib/site-copy";

const prelaunch = isPrelaunch();
const copy = siteCopy();

export const metadata: Metadata = {
  title: prelaunch ? "Opening soon · sheetly.art" : "sheetly.art",
  description: prelaunch ? copy.waitlistSoon : copy.waitlistOpen,
};

export default function WaitlistPage() {
  return (
    <div className="footer-page">
      <OpeningSoon source="waitlist" heading="h1" />
    </div>
  );
}
