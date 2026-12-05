import { cookies } from "next/headers";
import { abuseHeaders, abuseMessage, abuseStatus } from "@/lib/abuse-quota";
import { consumeAbuseQuota } from "@/lib/abuse-guard";
import { isPermanentUser } from "@/lib/auth-user";
import { resolveGuestIp } from "@/lib/client-ip";
import { DEVICE_COOKIE } from "@/lib/download-policy";
import {
  deviceCookieOptions,
  downloadSigningSecret,
  hashClientIp,
  isDeviceId,
  mintDeviceId,
  type Env,
} from "@/lib/download-secret";
import {
  memoryDownloadStoreEnabled,
  openDownloadStore,
  type DownloadIdentity,
  type DownloadStore,
} from "@/lib/download-store";
import { isUserId } from "@/lib/guest-migrate";
import { DOWNLOADS_UNAVAILABLE } from "@/lib/pack-copy";
import { createClient } from "@/lib/supabase/server";

export async function openDownloadContext(
  request: Request,
  env: Env = process.env,
): Promise<
  | { ok: true; identity: DownloadIdentity; store: DownloadStore; secret: string }
  | { ok: false; status: number; error: string }
> {
  const secret = downloadSigningSecret(env);
  const ip = resolveGuestIp(request.headers, env.NODE_ENV);
  const store = openDownloadStore(env);
  if (!secret || !ip || !store) {
    return { ok: false, status: 503, error: DOWNLOADS_UNAVAILABLE };
  }

  const jar = await cookies();
  const current = jar.get(DEVICE_COOKIE)?.value;
  const deviceId = isDeviceId(current) ? current : mintDeviceId();
  if (deviceId !== current) {
    jar.set(DEVICE_COOKIE, deviceId, deviceCookieOptions(env));
  }

  let userId: string | null = null;
  let applyUserCap = false;
  if (!memoryDownloadStoreEnabled(env)) {
    try {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user && isUserId(user.id)) {
        userId = user.id;
        applyUserCap = isPermanentUser(user);
      }
    } catch {
      return { ok: false, status: 503, error: DOWNLOADS_UNAVAILABLE };
    }
  }

  return {
    ok: true,
    secret,
    store,
    identity: {
      deviceId,
      ipHash: hashClientIp(ip, secret),
      userId,
      applyUserCap,
    },
  };
}

/** Rate-limit a download or pack request. The dev memory fixture skips the database counter. */
export async function guardDownload(request: Request, env: Env = process.env): Promise<Response | null> {
  if (memoryDownloadStoreEnabled(env)) {
    return null;
  }
  const decision = await consumeAbuseQuota("download", request, env);
  if (decision.allowed) {
    return null;
  }
  return Response.json(
    { error: abuseMessage("download", decision) },
    { status: abuseStatus(decision), headers: abuseHeaders(decision) },
  );
}
