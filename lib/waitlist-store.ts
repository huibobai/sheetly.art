import { createClient as createAdminClient } from "@supabase/supabase-js";
import type { Env } from "./launch";
import { createClient } from "./supabase/server";
import { classifyWaitlistRpcError, classifyWaitlistWriteError } from "./waitlist";
import type { WaitlistMembership, WaitlistStore } from "./waitlist-flow";
import { waitlistDbProof, type WaitlistProofAction } from "./waitlist-token";
import type { WelcomeSeriesStep } from "./welcome-series";

type PostgrestError = { code?: string; message?: string };

interface Result extends PromiseLike<{ data: unknown; error: PostgrestError | null }> {
  eq: (column: string, value: string) => Result;
  is: (column: string, value: null) => Result;
  select: (columns?: string) => Result;
  maybeSingle: () => Promise<{ data: Record<string, unknown> | null; error: PostgrestError | null }>;
}

interface WaitlistQuery {
  from: (table: "waitlist") => {
    insert: (row: { email: string; source: string; consent: boolean }) => Promise<{ error: PostgrestError | null }>;
    select: (columns: string) => Result;
    update: (row: Record<string, unknown>) => Result;
  };
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: PostgrestError | null }>;
}

export const SERVICE_ROLE_ENV_NAMES = ["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"] as const;

export function serviceRoleKey(env: Env): string | null {
  for (const name of SERVICE_ROLE_ENV_NAMES) {
    const value = env[name]?.trim();
    if (value) {
      return value;
    }
  }
  return null;
}

function asQuery(client: unknown): WaitlistQuery {
  return client as WaitlistQuery;
}

function membershipOf(row: Record<string, unknown> | null): WaitlistMembership {
  if (!row) {
    return "missing";
  }
  if (row.unsubscribed_at) {
    return "unsubscribed";
  }
  if (row.confirmed_at) {
    return "confirmed";
  }
  return "unconfirmed";
}

function quotaFromRpc(data: unknown, error: PostgrestError | null): Awaited<ReturnType<WaitlistStore["consumeQuota"]>> {
  if (error) {
    return classifyWaitlistRpcError(error, "consume_waitlist_ip_quota") === "missing"
      ? "missing-function"
      : { allowed: false, reason: "unavailable" };
  }
  if (!data || typeof data !== "object") {
    return { allowed: false, reason: "unavailable" };
  }
  const record = data as { allowed?: unknown; reason?: unknown; retry_after_seconds?: unknown };
  if (record.allowed === true) {
    return { allowed: true };
  }
  if (record.allowed === false && (record.reason === "minute" || record.reason === "daily")) {
    const fallback = record.reason === "minute" ? 60 : 3600;
    const retry =
      typeof record.retry_after_seconds === "number" && Number.isFinite(record.retry_after_seconds)
        ? Math.min(Math.max(Math.ceil(record.retry_after_seconds), 1), 86400)
        : fallback;
    return { allowed: false, reason: record.reason, retryAfterSeconds: retry };
  }
  return { allowed: false, reason: "unavailable" };
}

function emailsFromRpc(data: unknown): string[] | null {
  if (data == null) {
    return [];
  }
  if (!Array.isArray(data)) {
    return null;
  }
  const emails: string[] = [];
  for (const item of data) {
    if (typeof item === "string") {
      emails.push(item);
      continue;
    }
    if (item && typeof item === "object" && typeof (item as { email?: unknown }).email === "string") {
      emails.push((item as { email: string }).email);
      continue;
    }
    return null;
  }
  return emails;
}

function missingColumn(error: PostgrestError | null, column: string): boolean {
  if (!error) {
    return false;
  }
  const message = (error.message ?? "").toLowerCase();
  return error.code === "42703" || (message.includes(column) && message.includes("does not exist"));
}

function anonStore(db: WaitlistQuery, secret: string): WaitlistStore {
  const proof = (action: WaitlistProofAction, subject: string) => waitlistDbProof(action, subject, secret);
  return {
    consumeQuota(ip, limits) {
      return db
        .rpc("consume_waitlist_ip_quota", {
          p_ip: ip,
          p_minute_limit: limits.perMinute,
          p_daily_limit: limits.perDay,
        })
        .then((result) => quotaFromRpc(result.data, result.error));
    },
    async insert(email, source) {
      const { error } = await db.from("waitlist").insert({ email, source, consent: true });
      if (!error) {
        return "inserted";
      }
      const kind = classifyWaitlistWriteError(error);
      if (kind === "duplicate") {
        return "duplicate";
      }
      if (kind === "missing") {
        console.error("waitlist: table is not installed", error.message);
        return "missing-table";
      }
      console.error("waitlist: insert failed", error.message);
      return "unavailable";
    },
    async state(email) {
      const { data, error } = await db.rpc("waitlist_signup_state", {
        p_email: email,
        p_proof: proof("state", email),
      });
      if (error) {
        if (classifyWaitlistRpcError(error, "waitlist_signup_state") === "missing") {
          return "missing-function";
        }
        console.error("waitlist: state lookup failed", error.message);
        return "unavailable";
      }
      if (data === "missing" || data === "unconfirmed" || data === "confirmed" || data === "unsubscribed") {
        return data;
      }
      return "unavailable";
    },
    async reopen(email, source) {
      const { data, error } = await db.rpc("reopen_waitlist", {
        p_email: email,
        p_source: source,
        p_proof: proof("reopen", email),
      });
      if (error) {
        if (classifyWaitlistRpcError(error, "reopen_waitlist") === "missing") {
          return "missing-function";
        }
        console.error("waitlist: reopen failed", error.message);
        return "unavailable";
      }
      return data === "ok" ? "ok" : "unavailable";
    },
    async confirm(email) {
      const { data, error } = await db.rpc("confirm_waitlist", {
        p_email: email,
        p_proof: proof("confirm", email),
      });
      if (error) {
        if (classifyWaitlistRpcError(error, "confirm_waitlist") === "missing") {
          return "missing-function";
        }
        console.error("waitlist: confirm failed", error.message);
        return "unavailable";
      }
      if (
        data === "newly" ||
        data === "already" ||
        data === "missing" ||
        data === "unsubscribed"
      ) {
        return data;
      }
      return "unavailable";
    },
    async unsubscribe(email) {
      const { data, error } = await db.rpc("unsubscribe_waitlist", {
        p_email: email,
        p_proof: proof("unsub", email),
      });
      if (error) {
        if (classifyWaitlistRpcError(error, "unsubscribe_waitlist") === "missing") {
          return "missing-function";
        }
        console.error("waitlist: unsubscribe failed", error.message);
        return "unavailable";
      }
      if (data === "ok" || data === "missing") {
        return data;
      }
      return "unavailable";
    },
    async claimConfirmSend(email, nowMs) {
      if (!Number.isFinite(nowMs)) {
        return "unavailable";
      }
      const { data, error } = await db.rpc("claim_waitlist_confirm_send", {
        p_email: email,
        p_proof: proof("confirm_send", email),
      });
      if (error) {
        if (classifyWaitlistRpcError(error, "claim_waitlist_confirm_send") === "missing") {
          return "missing-function";
        }
        console.error("waitlist: confirm send claim failed", error.message);
        return "unavailable";
      }
      if (data === "send" || data === "wait" || data === "missing") {
        return data;
      }
      return "unavailable";
    },
    async releaseConfirmSend(email) {
      const { data, error } = await db.rpc("release_waitlist_confirm_send", {
        p_email: email,
        p_proof: proof("confirm_release", email),
      });
      if (error) {
        if (classifyWaitlistRpcError(error, "release_waitlist_confirm_send") === "missing") {
          return "missing-function";
        }
        console.error("waitlist: confirm stamp release failed", error.message);
        return "unavailable";
      }
      return data === "ok" ? "ok" : "unavailable";
    },
    async dueWelcome(step: WelcomeSeriesStep, limit: number) {
      const { data, error } = await db.rpc("waitlist_due_welcome", {
        p_step: step,
        p_limit: limit,
        p_proof: proof("due", String(step)),
      });
      if (error) {
        if (classifyWaitlistRpcError(error, "waitlist_due_welcome") === "missing") {
          return { ok: false, reason: "missing-function" };
        }
        console.error("welcome series: due lookup failed", error.message);
        return { ok: false, reason: "unavailable" };
      }
      const emails = emailsFromRpc(data);
      if (!emails) {
        console.error("welcome series: due lookup failed");
        return { ok: false, reason: "unavailable" };
      }
      return { ok: true, emails };
    },
    async markWelcomeSent(email, step: WelcomeSeriesStep) {
      const { data, error } = await db.rpc("mark_welcome_sent", {
        p_email: email,
        p_step: step,
        p_proof: proof("mark", `${step}|${email}`),
      });
      if (error) {
        if (classifyWaitlistRpcError(error, "mark_welcome_sent") === "missing") {
          return "missing-function";
        }
        console.error("welcome series: mark failed", error.message);
        return "unavailable";
      }
      if (data === "marked" || data === "already" || data === "skipped") {
        return data;
      }
      return "unavailable";
    },
  };
}

function rowsOf(data: unknown): unknown[] {
  return Array.isArray(data) ? data : [];
}

function serviceWrites(admin: WaitlistQuery, session: WaitlistQuery, secret: string): WaitlistStore {
  const base = anonStore(session, secret);
  return {
    consumeQuota: (ip, limits) => base.consumeQuota(ip, limits),
    insert: (email, source) => base.insert(email, source),
    claimConfirmSend: (email, nowMs) => base.claimConfirmSend(email, nowMs),
    releaseConfirmSend: (email) => base.releaseConfirmSend(email),
    dueWelcome: (step, limit) => base.dueWelcome(step, limit),
    markWelcomeSent: (email, step) => base.markWelcomeSent(email, step),
    async state(email) {
      const read = await admin.from("waitlist").select("confirmed_at, unsubscribed_at").eq("email", email).maybeSingle();
      if (read.error) {
        console.error("waitlist: state lookup failed", read.error.message);
        return classifyWaitlistRpcError(read.error, "waitlist") === "missing" ? "missing-function" : "unavailable";
      }
      return membershipOf(read.data);
    },
    async reopen(email, source) {
      const read = await admin.from("waitlist").select("unsubscribed_at").eq("email", email).maybeSingle();
      if (read.error || !read.data?.unsubscribed_at) {
        return "unavailable";
      }
      const basePatch = { unsubscribed_at: null, confirmed_at: null, consent: true, source };
      let updated = await admin
        .from("waitlist")
        .update({ ...basePatch, confirm_sent_at: null })
        .eq("email", email)
        .select("email");
      if (updated.error && missingColumn(updated.error, "confirm_sent_at")) {
        updated = await admin.from("waitlist").update(basePatch).eq("email", email).select("email");
      }
      if (updated.error) {
        console.error("waitlist: reopen failed", updated.error.message);
        return "unavailable";
      }
      return rowsOf(updated.data).length > 0 ? "ok" : "unavailable";
    },
    async confirm(email) {
      const read = await admin.from("waitlist").select("confirmed_at, unsubscribed_at").eq("email", email).maybeSingle();
      if (read.error) {
        console.error("waitlist: confirm failed", read.error.message);
        return "unavailable";
      }
      const state = membershipOf(read.data);
      if (state === "missing") {
        return "missing";
      }
      if (state === "unsubscribed") {
        return "unsubscribed";
      }
      if (state === "confirmed") {
        return "already";
      }
      const updated = await admin
        .from("waitlist")
        .update({ confirmed_at: new Date().toISOString() })
        .eq("email", email)
        .is("confirmed_at", null)
        .is("unsubscribed_at", null)
        .select("email");
      if (updated.error) {
        console.error("waitlist: confirm failed", updated.error.message);
        return "unavailable";
      }
      return rowsOf(updated.data).length > 0 ? "newly" : "already";
    },
    async unsubscribe(email) {
      const updated = await admin
        .from("waitlist")
        .update({ unsubscribed_at: new Date().toISOString() })
        .eq("email", email)
        .is("unsubscribed_at", null)
        .select("email");
      if (updated.error) {
        console.error("waitlist: unsubscribe failed", updated.error.message);
        return "unavailable";
      }
      if (rowsOf(updated.data).length > 0) {
        return "ok";
      }
      const read = await admin.from("waitlist").select("email").eq("email", email).maybeSingle();
      if (read.error) {
        return "unavailable";
      }
      return read.data ? "ok" : "missing";
    },
  };
}

export async function createWaitlistStore(env: Env = process.env): Promise<WaitlistStore> {
  const session = asQuery(await createClient());
  const secret = env.WAITLIST_SIGNING_SECRET?.trim() ?? "";
  const key = serviceRoleKey(env);
  const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!key || !url) {
    return anonStore(session, secret);
  }
  const admin = asQuery(
    createAdminClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    }),
  );
  return serviceWrites(admin, session, secret);
}
