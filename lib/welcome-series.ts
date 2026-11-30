import { timingSafeEqual } from "node:crypto";
import { siteOrigin, type Env } from "./launch";
import { normalizeWaitlistEmail } from "./waitlist";
import { seriesMessage, type WaitlistOutbound } from "./waitlist-email";
import { absoluteUrl, oneClickUnsubscribePath, unsubscribePath } from "./waitlist-token";

export const WELCOME_SERIES_STEPS = [1, 2] as const;
export type WelcomeSeriesStep = (typeof WELCOME_SERIES_STEPS)[number];

/** Keep these in step with the intervals in supabase/migrations/20261130200000_welcome_series.sql. */
export const WELCOME_SERIES_DELAY_MS: Record<WelcomeSeriesStep, number> = {
  1: 3 * 24 * 60 * 60 * 1000,
  2: 10 * 24 * 60 * 60 * 1000,
};

export const CONFIRM_RESEND_MS = 60 * 60 * 1000;

/** Per step, per cron run. The SQL function also refuses a limit above 50. */
export const WELCOME_SERIES_BATCH = 25;

/** Stop claiming more mail before the Hobby function limit. One send may still finish. */
export const WELCOME_SERIES_BUDGET_MS = 45_000;

export type WelcomeDueResult =
  | { ok: true; emails: string[] }
  | { ok: false; reason: "missing-function" | "unavailable" };

export type WelcomeMarkResult = "marked" | "already" | "skipped" | "missing-function" | "unavailable";

export type WelcomeSeriesStore = {
  dueWelcome(step: WelcomeSeriesStep, limit: number): Promise<WelcomeDueResult>;
  markWelcomeSent(email: string, step: WelcomeSeriesStep): Promise<WelcomeMarkResult>;
};

/**
 * True when this row should receive the step.
 * Created and confirmed on or after the series start, still subscribed,
 * not sent yet, and old enough. The database applies the same rules.
 */
export function isWelcomeDue(input: {
  createdAtMs: number | null;
  confirmedAtMs: number | null;
  unsubscribedAtMs: number | null;
  welcomeSentAtMs: number | null;
  step: WelcomeSeriesStep;
  nowMs: number;
  seriesStartMs: number;
}): boolean {
  const createdAtMs = input.createdAtMs;
  const confirmedAtMs = input.confirmedAtMs;
  if (createdAtMs === null || confirmedAtMs === null) {
    return false;
  }
  if (input.unsubscribedAtMs !== null || input.welcomeSentAtMs !== null) {
    return false;
  }
  if (createdAtMs < input.seriesStartMs || confirmedAtMs < input.seriesStartMs) {
    return false;
  }
  return input.nowMs - confirmedAtMs >= WELCOME_SERIES_DELAY_MS[input.step];
}

/** True when an unconfirmed address may be sent the confirm email again. */
export function confirmResendAllowed(confirmSentAtMs: number | null, nowMs: number): boolean {
  if (confirmSentAtMs === null) {
    return true;
  }
  return nowMs - confirmSentAtMs >= CONFIRM_RESEND_MS;
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) {
    timingSafeEqual(a, a);
    return false;
  }
  return timingSafeEqual(a, b);
}

/** Vercel Cron sends `Authorization: Bearer <CRON_SECRET>`. Missing config refuses the call. */
export function cronAuthorized(authorization: string | null, secret: string | undefined): boolean {
  const expected = secret?.trim() ?? "";
  if (!expected) {
    return false;
  }
  const header = authorization ?? "";
  const space = header.indexOf(" ");
  const scheme = space > 0 ? header.slice(0, space) : "";
  const token = space > 0 ? header.slice(space + 1) : "";
  if (scheme !== "Bearer" || token.length === 0) {
    return false;
  }
  return safeEqual(token, expected);
}

export type WelcomeStepReport = {
  step: WelcomeSeriesStep;
  due: number;
  sent: number;
  failed: number;
  skipped: number;
};

export type WelcomeRunResult =
  | { ok: true; skipped: "migration" | "config" }
  | { ok: true; steps: WelcomeStepReport[] }
  | { ok: false; reason: "unavailable" };

export type WelcomeCronDeps = {
  env: Env;
  store: WelcomeSeriesStore;
  send: (message: WaitlistOutbound) => Promise<boolean>;
  origin?: string;
  limit?: number;
  budgetMs?: number;
  clock?: () => number;
};

function clampBatch(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1) {
    return 1;
  }
  return Math.min(limit, 50);
}

function seriesOutbound(email: string, step: WelcomeSeriesStep, deps: WelcomeCronDeps): WaitlistOutbound {
  const secret = deps.env.WAITLIST_SIGNING_SECRET?.trim() ?? "";
  const origin = deps.origin ?? siteOrigin(deps.env);
  return seriesMessage({
    step,
    to: email,
    origin,
    unsubscribeUrl: absoluteUrl(origin, unsubscribePath(email, secret)),
    oneClickUrl: absoluteUrl(origin, oneClickUnsubscribePath(email, secret)),
  });
}

/**
 * Send due brand emails. Claiming the row before the send makes a retry skip it.
 * A failed send stays claimed so the address is mailed at most once.
 */
export async function runWelcomeSeries(deps: WelcomeCronDeps): Promise<WelcomeRunResult> {
  if (!deps.env.RESEND_API_KEY?.trim() || !deps.env.WAITLIST_SIGNING_SECRET?.trim()) {
    console.error("welcome series: mail is not configured");
    return { ok: true, skipped: "config" };
  }

  const limit = clampBatch(deps.limit ?? WELCOME_SERIES_BATCH);
  const budgetMs = deps.budgetMs ?? WELCOME_SERIES_BUDGET_MS;
  const clock = deps.clock ?? Date.now;
  const started = clock();
  const steps: WelcomeStepReport[] = [];

  for (const step of WELCOME_SERIES_STEPS) {
    const due = await deps.store.dueWelcome(step, limit);
    if (!due.ok) {
      if (due.reason === "missing-function") {
        console.error("welcome series: migration is not applied; skipping");
        return { ok: true, skipped: "migration" };
      }
      console.error("welcome series: due lookup failed");
      return { ok: false, reason: "unavailable" };
    }

    const report: WelcomeStepReport = { step, due: due.emails.length, sent: 0, failed: 0, skipped: 0 };
    for (let index = 0; index < due.emails.length; index += 1) {
      const raw = due.emails[index];
      if (clock() - started >= budgetMs) {
        report.skipped += due.emails.length - index;
        break;
      }
      const email = normalizeWaitlistEmail(raw);
      if (!email) {
        report.skipped += 1;
        continue;
      }
      const marked = await deps.store.markWelcomeSent(email, step);
      if (marked === "missing-function") {
        console.error("welcome series: migration is not applied; skipping");
        return { ok: true, skipped: "migration" };
      }
      if (marked === "unavailable") {
        console.error("welcome series: mark failed");
        return { ok: false, reason: "unavailable" };
      }
      if (marked !== "marked") {
        report.skipped += 1;
        continue;
      }
      const sent = await deps.send(seriesOutbound(email, step, deps));
      if (sent) {
        report.sent += 1;
      } else {
        report.failed += 1;
        console.error("welcome series: send failed", { step });
      }
    }
    steps.push(report);
  }

  return { ok: true, steps };
}

export async function handleWelcomeCron(request: Request, deps: WelcomeCronDeps): Promise<Response> {
  if (!cronAuthorized(request.headers.get("authorization"), deps.env.CRON_SECRET)) {
    return Response.json({ ok: false }, { status: 401 });
  }
  const result = await runWelcomeSeries(deps);
  if (!result.ok) {
    return Response.json({ ok: false }, { status: 503 });
  }
  return Response.json(result);
}
