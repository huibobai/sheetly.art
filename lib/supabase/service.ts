import { createClient as createAdminClient } from "@supabase/supabase-js";
import { supabaseUrl } from "@/lib/supabase/env";

const SERVICE_ROLE_ENV_NAMES = ["SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY"] as const;

export function serviceRoleKey(env: Record<string, string | undefined>) {
  for (const name of SERVICE_ROLE_ENV_NAMES) {
    const value = env[name]?.trim();
    if (value) {
      return value;
    }
  }
  return null;
}

/** Server-only client. Returns null when no service key is configured. */
export function createServiceClient(env: Record<string, string | undefined> = process.env) {
  const key = serviceRoleKey(env);
  if (!key) {
    return null;
  }
  return createAdminClient(supabaseUrl(), key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
