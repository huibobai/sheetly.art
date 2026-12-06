import type { Env } from "@/lib/download-secret";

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

export function printedMessage(kind: PrintedMailKind, orderId: string): PrintedMessage {
  const copy = COPY[kind];
  const text = `${copy.text}\n\n${PRINTED_EMAIL_FOOTER}`;
  const html = `<!DOCTYPE html><html lang="en"><body><p>${escapeHtml(copy.text)}</p><p>${PRINTED_EMAIL_FOOTER}</p></body></html>`;
  return {
    to: PRINTED_TEST_INBOX,
    kind,
    subject: copy.subject,
    html,
    text,
    idempotencyKey: `printed-test-${kind}-${orderId}`,
  };
}

export async function sendPrintedMessage(
  message: PrintedMessage,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<"sent" | "skipped" | "refused"> {
  if (!allowPrintedRecipient(message.to)) {
    return "refused";
  }
  const key = env.RESEND_API_KEY?.trim();
  if (!key) {
    return "skipped";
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
    if (!response.ok) {
      console.error("printed-test: email send failed", response.status);
      return "skipped";
    }
    return "sent";
  } catch {
    console.error("printed-test: email send failed");
    return "skipped";
  }
}
