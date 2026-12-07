import Link from "next/link";
import { WaitlistForm } from "@/components/WaitlistForm";
import { isPrelaunch } from "@/lib/launch";
import { siteCopy } from "@/lib/site-copy";
import type { WaitlistSource } from "@/lib/waitlist";

export function OpeningSoon({
  source,
  heading = "h2",
}: {
  source: WaitlistSource;
  heading?: "h1" | "h2";
}) {
  const Title = heading;

  const copy = siteCopy();

  if (copy.printed) {
    return (
      <section className="band">
        <div className="container stack-lg">
          <Title>Order a sheet</Title>
          <p className="lead">An A5 sticker sheet. $19.99, shipped in the US. A person checks every sheet before it prints.</p>
          <Link href="/printed-test" className="btn btn-primary">
            Order a sheet
          </Link>
        </div>
      </section>
    );
  }

  if (!isPrelaunch()) {
    return (
      <section className="band">
        <div className="container stack-lg">
          <Title>Sheetly is open</Title>
          <p className="lead">{copy.openingLead}</p>
          <Link href="/" className="btn btn-primary">
            Make a sheet
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section id="opening-soon" aria-labelledby="opening-soon-heading" className="band">
      <div className="container stack-lg">
        <div className="section-head">
          <p className="prelaunch-badge">{copy.bannerBadge}</p>
          <Title id="opening-soon-heading">{copy.printed ? "We print and ship" : "Sheetly is opening soon"}</Title>
          <p className="lead">{copy.openingSoonLead}</p>
        </div>
        <WaitlistForm source={source} />
      </div>
    </section>
  );
}
