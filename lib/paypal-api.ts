import { approveUrlFromOrder, type PayPalCredentials } from "@/lib/paypal";

/**
 * Orders v2 REST. Wallet redirect only: the order asks PayPal to show the
 * wallet login, and the response's approve link is where the buyer goes.
 * Nothing here logs the access token, the client secret, or the response body.
 */

type TokenCache = { key: string; token: string; expiresAtMs: number };
let tokenCache: TokenCache | null = null;

export function resetPaypalTokenCache() {
  tokenCache = null;
}

export async function paypalAccessToken(
  creds: PayPalCredentials,
  fetchImpl: typeof fetch,
  nowMs: number,
): Promise<string | null> {
  const key = `${creds.base}|${creds.clientId}`;
  if (tokenCache && tokenCache.key === key && tokenCache.expiresAtMs > nowMs + 30_000) {
    return tokenCache.token;
  }
  let response: Response;
  try {
    response = await fetchImpl(`${creds.base}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${creds.clientId}:${creds.secret}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
      cache: "no-store",
    });
  } catch {
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }
  const token = payload && typeof payload === "object" ? (payload as { access_token?: unknown }).access_token : null;
  const expiresIn = payload && typeof payload === "object" ? (payload as { expires_in?: unknown }).expires_in : null;
  if (typeof token !== "string" || !token) {
    return null;
  }
  const seconds = typeof expiresIn === "number" && Number.isFinite(expiresIn) ? expiresIn : 300;
  tokenCache = { key, token, expiresAtMs: nowMs + seconds * 1000 };
  return token;
}

export async function paypalCreateOrder(input: {
  creds: PayPalCredentials;
  token: string;
  purchaseId: string;
  returnUrl: string;
  cancelUrl: string;
  fetchImpl: typeof fetch;
  env: Record<string, string | undefined>;
}): Promise<{ orderId: string; approveUrl: string } | null> {
  let response: Response;
  try {
    response = await input.fetchImpl(`${input.creds.base}/v2/checkout/orders`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [
          {
            custom_id: input.purchaseId,
            description: "5-sheet pack",
            amount: { currency_code: "USD", value: "3.99" },
          },
        ],
        payment_source: {
          paypal: {
            experience_context: {
              return_url: input.returnUrl,
              cancel_url: input.cancelUrl,
              shipping_preference: "NO_SHIPPING",
              user_action: "PAY_NOW",
              landing_page: "LOGIN",
              payment_method_preference: "IMMEDIATE_PAYMENT_REQUIRED",
            },
          },
        },
      }),
      cache: "no-store",
    });
  } catch {
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return null;
  }
  const orderId = payload && typeof payload === "object" ? (payload as { id?: unknown }).id : null;
  const approveUrl = approveUrlFromOrder(payload, input.env);
  if (typeof orderId !== "string" || !approveUrl) {
    return null;
  }
  return { orderId, approveUrl };
}

export async function paypalCaptureOrder(input: {
  creds: PayPalCredentials;
  token: string;
  orderId: string;
  fetchImpl: typeof fetch;
}): Promise<{ order: unknown; alreadyCaptured: boolean } | null> {
  let response: Response;
  try {
    response = await input.fetchImpl(`${input.creds.base}/v2/checkout/orders/${encodeURIComponent(input.orderId)}/capture`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${input.token}`,
        "content-type": "application/json",
        prefer: "return=representation",
      },
      body: "{}",
      cache: "no-store",
    });
  } catch {
    return null;
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (response.ok) {
    return { order: payload, alreadyCaptured: false };
  }
  const name = payload && typeof payload === "object" ? (payload as { name?: unknown }).name : null;
  if (response.status === 422 && name === "ORDER_ALREADY_CAPTURED") {
    return { order: null, alreadyCaptured: true };
  }
  return null;
}

export async function paypalGetOrder(input: {
  creds: PayPalCredentials;
  token: string;
  orderId: string;
  fetchImpl: typeof fetch;
}): Promise<unknown | null> {
  let response: Response;
  try {
    response = await input.fetchImpl(`${input.creds.base}/v2/checkout/orders/${encodeURIComponent(input.orderId)}`, {
      method: "GET",
      headers: { authorization: `Bearer ${input.token}` },
      cache: "no-store",
    });
  } catch {
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  try {
    return await response.json();
  } catch {
    return null;
  }
}
