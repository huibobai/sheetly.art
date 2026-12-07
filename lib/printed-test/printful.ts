import type { UsAddress } from "@/lib/printed-test/address";
import { PRINTFUL_PRODUCT_ID, PRINTFUL_VARIANT_ID } from "@/lib/printed-test/spec";

/** Read and write access to orders: create a draft and delete it. No other scope. */
export const PRINTFUL_SCOPES = ["orders"] as const;

export type DraftPayload = {
  confirm: false;
  external_id: string;
  shipping: "STANDARD";
  recipient: {
    name: string;
    address1: string;
    address2?: string;
    city: string;
    state_code: string;
    country_code: "US";
    zip: string;
  };
  items: [
    {
      variant_id: number;
      quantity: 1;
      name: string;
      files: [{ type: "default"; url: string }];
    },
  ];
};

export function printfulDraftPayload(input: { orderId: string; address: UsAddress; fileUrl: string }): DraftPayload {
  return {
    confirm: false,
    external_id: input.orderId,
    shipping: "STANDARD",
    recipient: {
      name: input.address.fullName,
      address1: input.address.line1,
      address2: input.address.line2 || undefined,
      city: input.address.city,
      state_code: input.address.state,
      country_code: "US",
      zip: input.address.postalCode,
    },
    items: [
      {
        variant_id: PRINTFUL_VARIANT_ID,
        quantity: 1,
        name: `Kiss-cut sticker sheet ${PRINTFUL_PRODUCT_ID}`,
        files: [{ type: "default", url: input.fileUrl }],
      },
    ],
  };
}

export function draftIsUnconfirmed(payload: { confirm: boolean }): payload is DraftPayload {
  return payload.confirm === false;
}

export type DraftResult =
  | { mode: "dry-run"; created: 0; deleted: 0; scopes: typeof PRINTFUL_SCOPES }
  | { mode: "deleted"; created: number; deleted: number }
  | { mode: "refused"; created: number; deleted: number };

/**
 * Draft only. confirm is false, and this function never calls the confirm endpoint.
 * With no token it logs the payload and makes no request.
 */
export async function createDraftAndDelete(input: {
  token: string | undefined;
  payload: DraftPayload;
  fetchImpl?: typeof fetch;
}): Promise<DraftResult> {
  if (!draftIsUnconfirmed(input.payload)) {
    return { mode: "refused", created: 0, deleted: 0 };
  }
  const token = input.token?.trim() ?? "";
  if (!token) {
    console.info(
      "printed-test printful dry-run",
      JSON.stringify({
        confirm: input.payload.confirm,
        productId: PRINTFUL_PRODUCT_ID,
        variantId: input.payload.items[0].variant_id,
        scopes: PRINTFUL_SCOPES,
        envName: "PRINTFUL_API_TOKEN",
      }),
    );
    return { mode: "dry-run", created: 0, deleted: 0, scopes: PRINTFUL_SCOPES };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const created = await fetchImpl("https://api.printful.com/orders", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(input.payload),
  });
  let body: unknown = null;
  try {
    body = await created.json();
  } catch {
    body = null;
  }
  const result = body && typeof body === "object" ? (body as { result?: { id?: unknown; status?: unknown } }).result : undefined;
  const id = typeof result?.id === "number" ? result.id : null;
  const status = typeof result?.status === "string" ? result.status : "";
  if (!created.ok || id === null || status !== "draft") {
    if (id !== null) {
      await fetchImpl(`https://api.printful.com/orders/${id}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${token}` },
      }).catch(() => undefined);
      return { mode: "refused", created: 1, deleted: 1 };
    }
    return { mode: "refused", created: 0, deleted: 0 };
  }
  const removed = await fetchImpl(`https://api.printful.com/orders/${id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
  });
  if (!removed.ok) {
    return { mode: "refused", created: 1, deleted: 0 };
  }
  return { mode: "deleted", created: 1, deleted: 1 };
}

export type DraftView = {
  httpStatus: number;
  id: number | null;
  status: string;
  costs: Record<string, string> | null;
  error: string;
};

const COST_KEYS = ["currency", "subtotal", "discount", "shipping", "tax", "vat", "total"] as const;

function safeMessage(value: unknown): string {
  const text = typeof value === "string" ? value : "";
  return text
    .replace(/https?:\/\/\S+/g, "[url]")
    .replace(/bearer\s+\S+/gi, "bearer redacted")
    .replace(/x-vercel-protection-bypass=\S+/gi, "bypass redacted")
    .slice(0, 240);
}

function draftView(httpStatus: number, body: unknown): DraftView {
  const record = body && typeof body === "object" ? (body as { result?: unknown; error?: { message?: unknown } }) : {};
  const result = record.result && typeof record.result === "object" ? (record.result as { id?: unknown; status?: unknown; costs?: unknown }) : undefined;
  const errorText = safeMessage(record.error?.message ?? (typeof record.result === "string" ? record.result : ""));
  const costsIn = result?.costs && typeof result.costs === "object" ? (result.costs as Record<string, unknown>) : null;
  const costs: Record<string, string> = {};
  if (costsIn) {
    for (const key of COST_KEYS) {
      const value = costsIn[key];
      if (typeof value === "string" || typeof value === "number") {
        costs[key] = String(value);
      }
    }
  }
  return {
    httpStatus,
    id: typeof result?.id === "number" ? result.id : null,
    status: typeof result?.status === "string" ? result.status : "",
    costs: costsIn ? costs : null,
    error: errorText,
  };
}

function logDraft(step: "create" | "read" | "delete", view: DraftView) {
  console.info("printed-test printful", {
    step,
    httpStatus: view.httpStatus,
    id: view.id,
    status: view.status,
    costs: view.costs,
    error: view.error,
  });
}

/** Create one draft. The payload type fixes confirm to false, and this never charges or submits. */
export async function createUnconfirmedDraft(input: {
  token: string | undefined;
  payload: DraftPayload;
  fetchImpl?: typeof fetch;
}): Promise<DraftView> {
  if (!draftIsUnconfirmed(input.payload)) {
    return { httpStatus: 0, id: null, status: "", costs: null, error: "" };
  }
  const token = input.token?.trim() ?? "";
  if (!token) {
    return { httpStatus: 0, id: null, status: "", costs: null, error: "" };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const response = await fetchImpl("https://api.printful.com/orders", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(input.payload),
  });
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const view = draftView(response.status, body);
  logDraft("create", view);
  return view;
}

export async function readDraft(input: {
  token: string | undefined;
  id: number;
  fetchImpl?: typeof fetch;
}): Promise<DraftView> {
  const token = input.token?.trim() ?? "";
  if (!token || !Number.isInteger(input.id)) {
    return { httpStatus: 0, id: null, status: "", costs: null, error: "" };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const response = await fetchImpl(`https://api.printful.com/orders/${input.id}`, {
    method: "GET",
    headers: { authorization: `Bearer ${token}` },
  });
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const view = draftView(response.status, body);
  logDraft("read", view);
  return view;
}

export async function deleteDraft(input: {
  token: string | undefined;
  id: number;
  fetchImpl?: typeof fetch;
}): Promise<DraftView> {
  const token = input.token?.trim() ?? "";
  if (!token || !Number.isInteger(input.id)) {
    return { httpStatus: 0, id: null, status: "", costs: null, error: "" };
  }
  const fetchImpl = input.fetchImpl ?? fetch;
  const response = await fetchImpl(`https://api.printful.com/orders/${input.id}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${token}` },
  });
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  const view = draftView(response.status, body);
  logDraft("delete", view);
  return view;
}
