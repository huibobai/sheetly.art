/**
 * Pre-launch mode. On until launch day.
 *
 * The switch is `NEXT_PUBLIC_PRELAUNCH_MODE`. A server-only `PRELAUNCH_MODE`
 * is used when the public variable is unset or blank. Unset means ON.
 * Set either value to `false`, `0`, `off`, or `no`, then redeploy. Anything
 * else (including `true`) leaves pre-launch on, so a typo cannot open orders
 * by accident.
 *
 * Public pages stay open to search engines in every mode. `robots.txt` always
 * allows `/`, hides `/api/` and `/auth/`, and lists the sitemap. Private paths
 * and order paths stay `noindex`. Indexing does not follow the pre-launch flag.
 *
 * `NEXT_PUBLIC_` values are read when the site is built. Changing the flag
 * in the host dashboard does nothing until the next deployment.
 */

export type Env = Record<string, string | undefined>;

export const ROBOTS_TAG = "noindex, nofollow";
export const ORDER_CLOSED_MESSAGE = "Opening soon. Sheetly isn't taking orders yet.";
/** Live site is served on www. The apex host redirects there. */
export const DEFAULT_SITE_ORIGIN = "https://www.sheetly.art";
export const NOINDEX_ROBOTS = { index: false, follow: false } as const;

const APEX_HOST = "sheetly.art";
const OFF_VALUES = new Set(["false", "0", "off", "no"]);

/** First path segment, or the segment after `/api`, that must not take payment. */
const ORDER_SEGMENTS = new Set([
  "order",
  "orders",
  "checkout",
  "buy",
  "cart",
  "pay",
  "payment",
  "payments",
]);

/**
 * HTML and route prefixes that stay out of the index in every mode.
 * Order segments are added separately so they cannot drift from `isBlockedOrderPath`.
 */
const PRIVATE_PREFIXES = [
  "/sheets",
  "/unsubscribe",
  "/waitlist/confirm",
  "/auth",
  "/api",
  "/printed-test",
  "/my-sheet",
  "/pack/return",
] as const;

/** Public URLs a sitemap may list. Included only when that page file exists, except `/`. */
export const SITEMAP_CANDIDATES = ["/terms", "/privacy", "/copyright", "/contact", "/waitlist"] as const;

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

export function isPrelaunch(env: Env = process.env): boolean {
  const raw = nonEmpty(env.NEXT_PUBLIC_PRELAUNCH_MODE) ?? nonEmpty(env.PRELAUNCH_MODE);
  if (raw === undefined) {
    return true;
  }
  return !OFF_VALUES.has(raw.toLowerCase());
}

/**
 * Call at the start of any future order or checkout handler.
 * Throws while pre-launch is on. There is no payment code yet.
 */
export function assertNotPrelaunch(env: Env = process.env): void {
  if (isPrelaunch(env)) {
    const error = new Error(ORDER_CLOSED_MESSAGE);
    error.name = "PrelaunchBlockedError";
    throw error;
  }
}

function pathnameOnly(pathname: string): string {
  const raw = (pathname.split("?")[0] ?? "").split("#")[0] ?? "";
  if (raw === "" || raw === "/") {
    return "/";
  }
  const withSlash = raw.startsWith("/") ? raw : `/${raw}`;
  return withSlash.length > 1 && withSlash.endsWith("/") ? withSlash.slice(0, -1) : withSlash;
}

/** Prefixes whose responses carry `X-Robots-Tag: noindex` in every mode. */
export function noindexPrefixes(): string[] {
  const orderPrefixes = [...ORDER_SEGMENTS].map((segment) => `/${segment}`);
  return [...PRIVATE_PREFIXES, ...orderPrefixes];
}

export function isNoindexPath(pathname: string): boolean {
  const path = pathnameOnly(pathname).toLowerCase();
  if (path === "/") {
    return false;
  }
  if (isBlockedOrderPath(path)) {
    return true;
  }
  return noindexPrefixes().some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** Meta robots for one path. Public pages return undefined so no noindex tag is emitted. */
export function layoutRobots(pathname: string): typeof NOINDEX_ROBOTS | undefined {
  if (!isNoindexPath(pathname)) {
    return undefined;
  }
  return NOINDEX_ROBOTS;
}

export function noindexResponseHeaders(): { key: string; value: string }[] {
  return [{ key: "X-Robots-Tag", value: ROBOTS_TAG }];
}

/** `next.config` header sources. `:path*` matches the prefix and anything under it. */
export function noindexHeaderSources(): string[] {
  return noindexPrefixes().map((prefix) => `${prefix}/:path*`);
}

export type RobotsFile = {
  rules: { userAgent: string; allow: string; disallow: string[] };
  sitemap: string;
};

/** Crawling rules do not depend on the pre-launch flag. */
export function robotsFile(origin: string): RobotsFile {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/auth/"],
    },
    sitemap: `${origin}/sitemap.xml`,
  };
}

/** Plain robots.txt body. Tests check this; `app/robots.ts` returns `robotsFile`. */
export function robotsTxt(origin: string): string {
  const file = robotsFile(origin);
  const lines = [
    `User-Agent: ${file.rules.userAgent}`,
    `Allow: ${file.rules.allow}`,
    ...file.rules.disallow.map((path) => `Disallow: ${path}`),
    "",
    `Sitemap: ${file.sitemap}`,
  ];
  return `${lines.join("\n")}\n`;
}

function preferredOrigin(origin: string): string | undefined {
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return undefined;
    }
    if (url.hostname === APEX_HOST) {
      url.hostname = `www.${APEX_HOST}`;
    }
    return url.origin;
  } catch {
    return undefined;
  }
}

export function siteOrigin(env: Env = process.env): string {
  const explicit = nonEmpty(env.NEXT_PUBLIC_SITE_URL) ?? nonEmpty(env.SITE_URL);
  if (explicit) {
    const origin = preferredOrigin(explicit);
    if (origin) {
      return origin;
    }
  }
  const production = nonEmpty(env.VERCEL_PROJECT_PRODUCTION_URL);
  if (production) {
    const origin = preferredOrigin(`https://${production.replace(/^https?:\/\//, "").replace(/\/$/, "")}`);
    if (origin) {
      return origin;
    }
  }
  const preview = nonEmpty(env.VERCEL_URL);
  if (preview) {
    const origin = preferredOrigin(`https://${preview.replace(/^https?:\/\//, "").replace(/\/$/, "")}`);
    if (origin) {
      return origin;
    }
  }
  return DEFAULT_SITE_ORIGIN;
}

export function publicPagePaths(pageExists: (pathname: string) => boolean): string[] {
  const paths = ["/"];
  for (const pathname of SITEMAP_CANDIDATES) {
    if (pageExists(pathname)) {
      paths.push(pathname);
    }
  }
  return paths;
}

export function sitemapEntries(origin: string, pageExists: (pathname: string) => boolean) {
  return publicPagePaths(pageExists).map((pathname) => ({
    url: pathname === "/" ? origin : `${origin}${pathname}`,
    changeFrequency: "monthly" as const,
    priority: pathname === "/" ? 1 : 0.4,
  }));
}

export function isBlockedOrderPath(pathname: string): boolean {
  const path = pathname.split("?")[0] ?? "";
  const parts = path.split("/").filter(Boolean);
  const head = (parts[0] ?? "").toLowerCase();
  if (head === "api") {
    return ORDER_SEGMENTS.has((parts[1] ?? "").toLowerCase());
  }
  return ORDER_SEGMENTS.has(head);
}
