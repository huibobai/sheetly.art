import type { Env } from "@/lib/download-secret";
import { siteOrigin } from "@/lib/launch";
import { printedLaunchEnabled, printedTestEnabled } from "@/lib/printed-test/gate";
import { sheetOfferLine, sheetOrderIdLine, SHEET_OFFER } from "@/lib/printed-test/offer";
import { mintReviewToken } from "@/lib/sheet-order/review";
import { mintSheetToken } from "@/lib/sheet-order/token";

/** Resend's delivered test inbox. Order mail never goes to a customer address. */
export const PRINTED_TEST_INBOX = "delivered@resend.dev";
export const PRINTED_EMAIL_FOOTER = "Sheetly";

export type PrintedMailKind = "paid" | "proof_ready" | "approved" | "in_review" | "shipped";

export type PrintedMessage = {
  to: string;
  kind: PrintedMailKind;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
};

const CUSTOMER_COPY: Record<PrintedMailKind, { subject: string; text: string }> = {
  paid: {
    subject: "Sheetly: payment received",
    text: "We received your payment. The proof is made after that payment is confirmed.",
  },
  proof_ready: {
    subject: "Sheetly: proof ready",
    text: "The proof is ready. You can approve it, or use the one free redo and then approve.",
  },
  approved: {
    subject: "Sheetly: proof approved",
    text: "You approved the proof.",
  },
  in_review: {
    subject: "Sheetly: in review",
    text: "A person will review the sheet. It is not sent to print on its own.",
  },
  shipped: {
    subject: "Sheetly: shipped",
    text: "The printed sheet has shipped. This note is sent after a person marks it shipped.",
  },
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

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Preview review notes stay on the test inbox.
 * When the launch switch is on, a note is sent only if SHEETLY_OPERATOR_EMAIL is already a real address.
 * That name is not set. This does not invent one, and it does not use the test inbox for a launch note.
 */
export function operatorReviewRecipient(env: Env): string | null {
  if (!printedLaunchEnabled(env)) {
    return PRINTED_TEST_INBOX;
  }
  const value = env.SHEETLY_OPERATOR_EMAIL?.trim().toLowerCase() ?? "";
  if (!EMAIL.test(value) || value === PRINTED_TEST_INBOX) {
    return null;
  }
  return value;
}

/** Preview mail stays on the test inbox. A real recipient is used only when the launch switch is on. */
export function orderMailRecipient(env: Env, email?: string | null): string {
  if (printedLaunchEnabled(env)) {
    const next = email?.trim().toLowerCase() ?? "";
    if (EMAIL.test(next)) {
      return next;
    }
  }
  return PRINTED_TEST_INBOX;
}

export function allowPrintedRecipient(to: string, env: Env = process.env): to is string {
  return to.trim().toLowerCase() === orderMailRecipient(env, to);
}

/** Same returns sentences as the flag-on Terms page. Not a new policy. */
export const RETURNS_LINE =
  "We do not take physical returns. There is no return address. If a sheet arrives damaged or misprinted, or the parcel is lost, report it within 21 days of delivery and include photos. Use the contact form or the contact email. The remedy is a free reprint or a refund. A refund is not sent until the print provider accepts the claim.";

/**
 * Buyer order page. The signed token is one more path segment.
 * Never point this at /printed-test or at a bare order id.
 */
export const LIVE_ORDER_PATH = "/my-sheet";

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

function orderPagePath(): string | null {
  const path = LIVE_ORDER_PATH.trim();
  if (path !== "/my-sheet") {
    return null;
  }
  return path;
}

/** Order link for a buyer mail. The path is /my-sheet/<token> and the query is empty. */
export function printedOrderHref(env: Env, orderId: string, requestUrl?: string, nowMs = Date.now()): string | null {
  const page = orderPagePath();
  const token = mintSheetToken(env, orderId, 1, nowMs);
  if (!page || !token) {
    return null;
  }
  const requested = httpsOrigin(requestUrl);
  const origin =
    env.VERCEL_ENV === "preview"
      ? previewMailOrigin(env, requestUrl)
      : env.VERCEL_ENV === "production"
        ? siteOrigin(env)
        : requested ?? siteOrigin(env);
  if (!origin) {
    return null;
  }
  const url = new URL(`${page}/${token}`, origin);
  url.search = "";
  url.hash = "";
  return url.toString();
}

function launchText(kind: PrintedMailKind, orderId: string, href: string | null) {
  const open =
    kind === "paid"
      ? "We received your payment."
      : kind === "proof_ready"
        ? "Your proof is ready. You can approve it, or use the one free redo and then approve."
        : kind === "approved"
          ? "You approved the proof."
          : kind === "shipped"
            ? "The printed sheet has shipped."
            : "A person will review the sheet. It is not sent to print on its own.";
  const lines = [open, "", sheetOrderIdLine(orderId), sheetOfferLine(SHEET_OFFER), ""];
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

export function printedMessage(
  kind: PrintedMailKind,
  orderId: string,
  env: Env = process.env,
  requestUrl?: string,
  nowMs = Date.now(),
  buyerEmail?: string | null,
): PrintedMessage {
  const customerLaunch = printedLaunchEnabled(env);
  const copy = customerLaunch ? CUSTOMER_COPY[kind] : COPY[kind];
  const launch = printedTestEnabled(env) || env.VERCEL_ENV === "production" || customerLaunch;
  const href = printedOrderHref(env, orderId, requestUrl, nowMs);
  const text = launch ? launchText(kind, orderId, href) : `${copy.text}\n\n${PRINTED_EMAIL_FOOTER}`;
  const html = launch
    ? launchHtml(kind, orderId, href)
    : `<!DOCTYPE html><html lang="en"><body><p>${escapeHtml(copy.text)}</p><p>${PRINTED_EMAIL_FOOTER}</p></body></html>`;
  return {
    to: orderMailRecipient(env, buyerEmail),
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
  if (!allowPrintedRecipient(message.to, env)) {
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

/** Mail kinds for one order action. Cookie and /my-sheet both use this list. */
export const SHEET_ACTION_MAILS = {
  paid: ["paid"],
  generate: ["proof_ready"],
  redo: ["proof_ready"],
  approve: ["approved", "in_review"],
  shipped: ["shipped"],
} as const;

export type SheetMailAction = keyof typeof SHEET_ACTION_MAILS;

export function sheetActionMailKinds(action: SheetMailAction): PrintedMailKind[] {
  return [...SHEET_ACTION_MAILS[action]];
}

/** Sends the mails for a transition that just happened. `changed: false` sends nothing. */
export async function sendSheetActionMails(input: {
  action: SheetMailAction;
  orderId: string;
  env: Env;
  requestUrl?: string;
  fetchImpl?: typeof fetch;
  changed?: boolean;
  email?: string | null;
}): Promise<PrintedMailKind[]> {
  if (input.changed === false) {
    return [];
  }
  const kinds = sheetActionMailKinds(input.action);
  const fetchImpl = input.fetchImpl ?? fetch;
  for (const kind of kinds) {
    await sendPrintedMessage(
      printedMessage(kind, input.orderId, input.env, input.requestUrl, Date.now(), input.email),
      input.env,
      fetchImpl,
      input.orderId,
    );
  }
  if (input.action === "approve") {
    await sendOperatorReviewNote({
      orderId: input.orderId,
      env: input.env,
      requestUrl: input.requestUrl,
      fetchImpl,
    });
  }
  return kinds;
}

async function sendOperatorReviewNote(input: {
  orderId: string;
  env: Env;
  requestUrl?: string;
  fetchImpl: typeof fetch;
}) {
  const to = operatorReviewRecipient(input.env);
  if (!to) {
    return;
  }
  const token = mintReviewToken(input.env, input.orderId);
  const origin = input.env.VERCEL_ENV === "preview" ? previewMailOrigin(input.env, input.requestUrl) : siteOrigin(input.env);
  if (!token || !origin) {
    return;
  }
  const href = new URL(`/sheet-review/${token}`, origin);
  href.search = "";
  href.hash = "";
  const text = [
    "A sheet is waiting for a person to review it.",
    "",
    sheetOrderIdLine(input.orderId),
    "",
    `Private review: ${href.toString()}`,
    "",
    "This link is not for the buyer. Open a draft there before you mark it shipped.",
    "",
    PRINTED_EMAIL_FOOTER,
  ].join("\n");
  await sendPrintedMessage(
    {
      to,
      kind: "in_review",
      subject: "Sheetly: review this sheet",
      text,
      html: `<!DOCTYPE html><html lang="en"><body><p>${escapeHtml(text).replaceAll("\n", "<br>")}</p></body></html>`,
      idempotencyKey: `printed-test-review-notice-${input.orderId}`,
    },
    input.env,
    input.fetchImpl,
    input.orderId,
  );
}
