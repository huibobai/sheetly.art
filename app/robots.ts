import type { MetadataRoute } from "next";
import { robotsFile, siteOrigin } from "@/lib/launch";

export default function robots(): MetadataRoute.Robots {
  return robotsFile(siteOrigin());
}
