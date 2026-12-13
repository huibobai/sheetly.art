import type { NextConfig } from "next";
import { noindexHeaderSources, noindexResponseHeaders } from "./lib/launch";

const robotsHeaders = noindexResponseHeaders();

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    return noindexHeaderSources().map((source) => ({
      source,
      headers: robotsHeaders,
    }));
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
