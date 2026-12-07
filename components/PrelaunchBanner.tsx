import Link from "next/link";
import { isPrelaunch } from "@/lib/launch";
import { siteCopy } from "@/lib/site-copy";

export function PrelaunchBanner() {
  if (!isPrelaunch()) {
    return null;
  }
  const copy = siteCopy();

  return (
    <div className="prelaunch-banner">
      <div className="container">
        <span className="prelaunch-badge">{copy.bannerBadge}</span>
        <p>
          {copy.bannerLead} <Link href={copy.bannerHref}>{copy.bannerLink}</Link>
        </p>
      </div>
    </div>
  );
}
