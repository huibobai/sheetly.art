import { abuseLimitsFromEnv, interpretAbuseResult, type AbuseDecision, type AbuseScope } from "@/lib/abuse-quota";
import { resolveGuestIp } from "@/lib/client-ip";
import { createServiceClient } from "@/lib/supabase/service";

/**
 * Count one unit of work. Paid callers must treat `unavailable` as a hard stop.
 * The service key never leaves this server module.
 */
export async function consumeAbuseQuota(
  scope: AbuseScope,
  request: Request,
  env: Record<string, string | undefined> = process.env,
): Promise<AbuseDecision> {
  const ip = resolveGuestIp(request.headers, env.NODE_ENV);
  if (!ip) {
    return { allowed: false, reason: "unavailable" };
  }
  let client: ReturnType<typeof createServiceClient>;
  try {
    client = createServiceClient(env);
  } catch (error) {
    console.error("abuse quota: client unavailable", scope, error instanceof Error ? error.message : "error");
    return { allowed: false, reason: "unavailable" };
  }
  if (!client) {
    console.error("abuse quota: service key is not set", scope);
    return { allowed: false, reason: "unavailable" };
  }
  const limits = abuseLimitsFromEnv(env, scope);
  const { data, error } = await client.rpc("consume_abuse_quota", {
    p_scope: scope,
    p_ip: ip,
    p_ip_hour_limit: limits.ipHour,
    p_ip_day_limit: limits.ipDay,
    p_global_day_limit: limits.globalDay,
  });
  if (error) {
    console.error("abuse quota: counter unavailable", scope, error.message);
    return { allowed: false, reason: "unavailable" };
  }
  return interpretAbuseResult(data);
}
