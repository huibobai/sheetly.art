import type { Env } from "@/lib/download-secret";
import { siteOrigin } from "@/lib/launch";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { PRINTED_PRICE_USD } from "@/lib/printed-test/spec";

/** Resend's delivered test inbox. Order mail never goes to a customer address. */
export const PRINTED_TEST_INBOX = "delivered@resend.dev";
export const PRINTED_EMAIL_FOOTER = "Sheetly";

export type PrintedMailKind = "paid" | "proof_ready" | "approved" | "in_review" | "shipped";

export type PrintedMessage = {
  to: typeof PRINTED_TEST_INBOX;
  kind: PrintedMailKind;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
};

const COPY: Record<PrintedMailKind, { subject: string; text: string }> = {
  paid: {
    subject: "Sheetly test: payment received",
    text: "The sandbox payment for the printed sheet test was received. The proof is made after that payment is confirmed.",
  },
  proof_ready: {
    subject: "Sheetly test: proof ready",
    text: "The proof is ready. You can approve it, or use the one free redo and then approve.",
  },
  approved: {
    subject: "Sheetly test: proof approved",
    text: "You approved the proof.",
  },
  in_review: {
    subject: "Sheetly test: in review",
    text: "A person will review the sheet. It is not sent to print on its own.",
  },
  shipped: {
    subject: "Sheetly test: shipped",
    text: "The printed sheet has shipped. This note is only sent after a person marks it shipped.",
  },
};

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export function allowPrintedRecipient(to: string): to is typeof PRINTED_TEST_INBOX {
  return to.trim().toLowerCase() === PRINTED_TEST_INBOX;
}

/** Same returns sentences as the flag-on Terms page. Not a new policy. */
const RETURNS_LINE =
  "We do not take physical returns. There is no return address. If a sheet arrives damaged or misprinted, or the parcel is lost, report it within 21 days of delivery and include photos. Use the contact form or the contact email. The remedy is a free reprint or a refund. A refund is not sent until the print provider accepts the claim.";

/** Preview return page. Production mail must not use this path. */
const PREVIEW_ORDER_PATH = "/printed-test/return";

/**
 * Live order page, appended to the canonical site URL.
 * TODO: set this when that page exists, for example "/order".
 * Empty on purpose. Production mail omits the link until then, and a value
 * that points at /printed-test is ignored.
 */
export const LIVE_ORDER_PATH = "";

function httpsOrigin(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) {
    return null;
  }
  try {
    const url = new URL(raw.includes("://") ? raw : `https://${raw}`);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

function branchAlias(origin: string): boolean {
  try {
    return new URL(origin).hostname.includes("-git-");
  } catch {
    return false;
  }
}

/** Preview host for the order link. The branch alias wins over the deployment URL and the request. */
export function previewMailOrigin(env: Env, requestUrl?: string): string | null {
  const branch = httpsOrigin(env.VERCEL_BRANCH_URL);
  if (branch) {
    return branch;
  }
  const requested = httpsOrigin(requestUrl);
  const deployment = httpsOrigin(env.VERCEL_URL);
  if (requested && branchAlias(requested)) {
    return requested;
  }
  return deployment ?? requested;
}

function liveOrderPath(): string | null {
  const path = LIVE_ORDER_PATH.trim();
  if (!path.startsWith("/") || path.includes("?") || path.includes("#") || path.includes("printed-test")) {
    return null;
  }
  return path;
}

function withOrder(origin: string, path: string, orderId: string): string {
  const url = new URL(path, origin);
  url.search = "";
  url.hash = "";
  url.searchParams.set("order", orderId);
  return url.toString();
}

/** Order link for a buyer mail. Only the `order` query is set. Null means omit the line. */
export function printedOrderHref(env: Env, orderId: string, requestUrl?: string): string | null {
  if (env.VERCEL_ENV === "production") {
    const path = liveOrderPath();
    if (!path) {
      return null;
    }
    return withOrder(siteOrigin(env), path, orderId);
  }
  if (env.VERCEL_ENV === "preview") {
    const origin = previewMailOrigin(env, requestUrl);
    if (!origin) {
      return null;
    }
    return withOrder(origin, PREVIEW_ORDER_PATH, orderId);
  }
  const origin = httpsOrigin(requestUrl) ?? siteOrigin(env);
  return withOrder(origin, PREVIEW_ORDER_PATH, orderId);
}

function launchText(kind: PrintedMailKind, orderId: string, href: string | null) {
  const open =
    kind === "paid"
      ? "We received your payment."
      : kind === "proof_ready"
        ? "Your proof is ready. You can approve it, or use the one free redo and then approve."
        : kind === "approved"
          ? "You approved the proof."
          : "A person will review the sheet. It is not sent to print on its own.";
  const lines = [open, "", `Order ${orderId}`, `A5 sticker sheet, $${PRINTED_PRICE_USD} shipped, US.`, ""];
  if (href) {
    lines.push(`Your order: ${href}`, "");
  }
  lines.push("Questions? contact@sheetly.art", "", RETURNS_LINE, "", PRINTED_EMAIL_FOOTER);
  return lines.join("\n");
}

function launchHtml(kind: PrintedMailKind, orderId: string, href: string | null) {
  const text = launchText(kind, orderId, href);
  const blocks = text
    .split("\n\n")
    .filter((block) => block !== PRINTED_EMAIL_FOOTER)
    .map((block) => {
      if (block.startsWith("Your order: ")) {
        const hrefText = block.slice("Your order: ".length);
        return `<p>Your order: <a href="${escapeHtml(hrefText)}">${escapeHtml(hrefText)}</a></p>`;
      }
      return `<p>${escapeHtml(block).replaceAll("\n", "<br>")}</p>`;
    });
  return `<!DOCTYPE html><html lang="en"><body>${blocks.join("")}<p>${PRINTED_EMAIL_FOOTER}</p></body></html>`;
}

export function printedMessage(kind: PrintedMailKind, orderId: string, env: Env = process.env, requestUrl?: string): PrintedMessage {
  const copy = COPY[kind];
  const launch = printedTestEnabled(env);
  const href = printedOrderHref(env, orderId, requestUrl);
  const text = launch ? launchText(kind, orderId, href) : `${copy.text}\n\n${PRINTED_EMAIL_FOOTER}`;
  const html = launch
    ? launchHtml(kind, orderId, href)
    : `<!DOCTYPE html><html lang="en"><body><p>${escapeHtml(copy.text)}</p><p>${PRINTED_EMAIL_FOOTER}</p></body></html>`;
  return {
    to: PRINTED_TEST_INBOX,
    kind,
    subject: copy.subject,
    html,
    text,
    idempotencyKey: `printed-test-${kind}-${orderId}`,
  };
}

export type PrintedMailResult = {
  ok: boolean;
  status: number | null;
  resendId: string | null;
  errorName: string | null;
  errorMessage: string | null;
  result: "sent" | "skipped" | "refused";
};

const MAIL_LOG_KIND: Record<PrintedMailKind, string> = {
  paid: "payment",
  proof_ready: "proof_ready",
  approved: "approved",
  in_review: "in_review",
  shipped: "shipped",
};

function resendErrorFields(body: unknown): { errorName: string | null; errorMessage: string | null } {
  if (!body || typeof body !== "object") {
    return { errorName: null, errorMessage: null };
  }
  const record = body as { name?: unknown; message?: unknown; error?: { name?: unknown; message?: unknown } };
  const name = typeof record.name === "string" ? record.name : record.error?.name;
  const message = typeof record.message === "string" ? record.message : record.error?.message;
  return {
    errorName: typeof name === "string" ? name.slice(0, 80) : null,
    errorMessage: typeof message === "string" ? message.slice(0, 200) : null,
  };
}

function logField(value: string | null): string {
  if (!value) {
    return "";
  }
  return value
    .replace(/\s+/g, " ")
    .replace(/re_[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/bearer\s+\S+/gi, "[redacted]")
    .slice(0, 200);
}

function logSendFailure(orderId: string, kind: PrintedMailKind, status: number | null, errorName: string | null, errorMessage: string | null) {
  console.error(
    `printed-test email failed order=${orderId} mail=${MAIL_LOG_KIND[kind]} status=${status ?? ""} errorName=${logField(errorName)} errorMessage=${logField(errorMessage)}`,
  );
}

export async function deliverPrintedMessage(
  message: PrintedMessage,
  orderId: string,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<PrintedMailResult> {
  if (!allowPrintedRecipient(message.to)) {
    return { ok: false, status: null, resendId: null, errorName: null, errorMessage: null, result: "refused" };
  }
  const key = env.RESEND_API_KEY?.trim();
  if (!key) {
    return { ok: false, status: null, resendId: null, errorName: null, errorMessage: null, result: "skipped" };
  }
  const from = env.RESEND_FROM?.trim() || "Sheetly <hello@send.sheetly.art>";
  const base = (env.RESEND_API_URL?.trim() || "https://api.resend.com").replace(/\/$/, "");
  try {
    const response = await fetchImpl(`${base}/emails`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "idempotency-key": message.idempotencyKey,
      },
      body: JSON.stringify({
        from,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
      }),
    });
    let parsed: unknown = null;
    try {
      parsed = await response.json();
    } catch {
      parsed = null;
    }
    if (!response.ok) {
      const errors = resendErrorFields(parsed);
      logSendFailure(orderId, message.kind, response.status, errors.errorName, errors.errorMessage);
      return { ok: false, status: response.status, resendId: null, ...errors, result: "skipped" };
    }
    const resendId = parsed && typeof parsed === "object" && typeof (parsed as { id?: unknown }).id === "string" ? (parsed as { id: string }).id : null;
    return { ok: true, status: response.status, resendId, errorName: null, errorMessage: null, result: "sent" };
  } catch {
    logSendFailure(orderId, message.kind, null, null, null);
    return { ok: false, status: null, resendId: null, errorName: null, errorMessage: null, result: "skipped" };
  }
}

export async function sendPrintedMessage(
  message: PrintedMessage,
  env: Env,
  fetchImpl: typeof fetch = fetch,
  orderId = "",
): Promise<"sent" | "skipped" | "refused"> {
  const delivered = await deliverPrintedMessage(message, orderId, env, fetchImpl);
  return delivered.result;
}
