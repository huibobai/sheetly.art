/**
 * Abuse caps for open access. The database function `consume_abuse_quota`
 * does the atomic increment (see supabase/migrations/20261202130000_abuse_quota.sql).
 * These defaults are what the server sends. A missing or nonsense env value
 * falls back to the default. Values outside 1..100000 fall back too.
 *
 * Paid image calls fail closed when this counter cannot be read. The messages
 * below are the only text a visitor should see for a cap.
 *
 * Generate (paid image), per IP and for the whole site, UTC clock windows:
 * - ABUSE_GENERATE_IP_HOUR     default 12
 * - ABUSE_GENERATE_IP_DAY      default 24
 * - ABUSE_GENERATE_GLOBAL_DAY  default 60
 *
 * Uploads (the step before a paid call can run):
 * - ABUSE_UPLOAD_IP_HOUR       default 40
 * - ABUSE_UPLOAD_IP_DAY        default 80
 * - ABUSE_UPLOAD_GLOBAL_DAY    default 1500
 *
 * Sheet image loads (the heavy image proxy, not a paid call):
 * - ABUSE_SHEET_IP_HOUR        default 240
 * - ABUSE_SHEET_IP_DAY         default 1200
 * - ABUSE_SHEET_GLOBAL_DAY     default 20000
 *
 * Downloads and pack creation (not the image bytes; those stay on the sheet scope):
 * - ABUSE_DOWNLOAD_IP_HOUR     default 40
 * - ABUSE_DOWNLOAD_IP_DAY      default 80
 * - ABUSE_DOWNLOAD_GLOBAL_DAY  default 4000
 */

export const ABUSE_SCOPES = ["generate", "upload", "sheet", "download"] as const;
export type AbuseScope = (typeof ABUSE_SCOPES)[number];

export type AbuseLimits = {
  ipHour: number;
  ipDay: number;
  globalDay: number;
};

export const DEFAULT_ABUSE_LIMITS: Record<AbuseScope, AbuseLimits> = {
  generate: { ipHour: 12, ipDay: 24, globalDay: 60 },
  upload: { ipHour: 40, ipDay: 80, globalDay: 1500 },
  sheet: { ipHour: 240, ipDay: 1200, globalDay: 20000 },
  download: { ipHour: 40, ipDay: 80, globalDay: 4000 },
};

const ENV_KEYS: Record<AbuseScope, { ipHour: string; ipDay: string; globalDay: string }> = {
  generate: {
    ipHour: "ABUSE_GENERATE_IP_HOUR",
    ipDay: "ABUSE_GENERATE_IP_DAY",
    globalDay: "ABUSE_GENERATE_GLOBAL_DAY",
  },
  upload: {
    ipHour: "ABUSE_UPLOAD_IP_HOUR",
    ipDay: "ABUSE_UPLOAD_IP_DAY",
    globalDay: "ABUSE_UPLOAD_GLOBAL_DAY",
  },
  sheet: {
    ipHour: "ABUSE_SHEET_IP_HOUR",
    ipDay: "ABUSE_SHEET_IP_DAY",
    globalDay: "ABUSE_SHEET_GLOBAL_DAY",
  },
  download: {
    ipHour: "ABUSE_DOWNLOAD_IP_HOUR",
    ipDay: "ABUSE_DOWNLOAD_IP_DAY",
    globalDay: "ABUSE_DOWNLOAD_GLOBAL_DAY",
  },
};

const MAX_LIMIT = 100_000;

function parseLimit(raw: string | undefined, fallback: number) {
  if (raw === undefined || raw.trim() === "" || !/^\d+$/.test(raw.trim())) {
    return fallback;
  }
  const value = Number(raw.trim());
  return value >= 1 && value <= MAX_LIMIT ? value : fallback;
}

export function abuseLimitsFromEnv(env: Record<string, string | undefined>, scope: AbuseScope): AbuseLimits {
  const keys = ENV_KEYS[scope];
  const defaults = DEFAULT_ABUSE_LIMITS[scope];
  return {
    ipHour: parseLimit(env[keys.ipHour], defaults.ipHour),
    ipDay: parseLimit(env[keys.ipDay], defaults.ipDay),
    globalDay: parseLimit(env[keys.globalDay], defaults.globalDay),
  };
}

export type AbuseReason = "ip_hour" | "ip_day" | "global_day";

export type AbuseDecision =
  | { allowed: true }
  | { allowed: false; reason: AbuseReason; retryAfterSeconds: number }
  | { allowed: false; reason: "unavailable" };

export function interpretAbuseResult(data: unknown): AbuseDecision {
  if (!data || typeof data !== "object") {
    return { allowed: false, reason: "unavailable" };
  }
  const record = data as { allowed?: unknown; reason?: unknown; retry_after_seconds?: unknown };
  if (record.allowed === true) {
    return { allowed: true };
  }
  const reason = record.reason;
  if (record.allowed === false && (reason === "ip_hour" || reason === "ip_day" || reason === "global_day")) {
    const fallback = reason === "ip_hour" ? 60 : 3600;
    const retry =
      typeof record.retry_after_seconds === "number" && Number.isFinite(record.retry_after_seconds)
        ? Math.min(Math.max(Math.ceil(record.retry_after_seconds), 1), 86400)
        : fallback;
    return { allowed: false, reason, retryAfterSeconds: retry };
  }
  return { allowed: false, reason: "unavailable" };
}

const MESSAGES: Record<AbuseScope, Record<AbuseReason | "unavailable", string>> = {
  generate: {
    ip_hour: "That's a lot of styles in one hour. Please wait a bit and try again.",
    ip_day: "That's enough styles for today. Please try again tomorrow, or use the Photo look.",
    global_day: "Styles are busy today. Please try again tomorrow, or use the Photo look.",
    unavailable: "Styles aren't available right now. Please try again later, or use the Photo look.",
  },
  upload: {
    ip_hour: "That's a lot of photos in one hour. Please wait and try again.",
    ip_day: "That's enough photos for today. Please try again tomorrow.",
    global_day: "Photo uploads are busy today. Please try again tomorrow.",
    unavailable: "We couldn't save that photo just now. You can still preview it here.",
  },
  sheet: {
    ip_hour: "That's a lot of sheet updates in one hour. Please wait and try again.",
    ip_day: "That's enough sheet updates for today. Please try again tomorrow.",
    global_day: "Sheets are busy today. Please try again tomorrow.",
    unavailable: "We couldn't load that image just now. Please try again later.",
  },
  download: {
    ip_hour: "That's a lot of downloads in one hour. Please wait and try again.",
    ip_day: "That's enough downloads for today. Please try again tomorrow.",
    global_day: "Downloads are busy today. Please try again tomorrow.",
    unavailable: "Downloads aren't available right now. Please try again later.",
  },
};

export function abuseMessage(scope: AbuseScope, decision: Exclude<AbuseDecision, { allowed: true }>) {
  return MESSAGES[scope][decision.reason];
}

export function abuseStatus(decision: Exclude<AbuseDecision, { allowed: true }>) {
  return decision.reason === "unavailable" ? 503 : 429;
}

export function abuseHeaders(decision: Exclude<AbuseDecision, { allowed: true }>) {
  if (decision.reason === "unavailable") {
    return undefined;
  }
  return { "Retry-After": String(decision.retryAfterSeconds) };
}
