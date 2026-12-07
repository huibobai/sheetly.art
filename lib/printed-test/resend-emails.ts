import type { Env } from "@/lib/download-secret";
import { deliverPrintedMessage, printedMessage, type PrintedMailKind } from "@/lib/printed-test/email";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import type { PrintedOrder } from "@/lib/printed-test/order";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = ["paid", "proof_ready", "approved", "in_review"] as const;
const GAP_MS = 60_000;
const recent = new Map<string, number>();

const LABEL: Record<(typeof KINDS)[number], "payment" | "proof_ready" | "approved" | "in_review"> = {
  paid: "payment",
  proof_ready: "proof_ready",
  approved: "approved",
  in_review: "in_review",
};

export type ResendMailRow = {
  kind: "payment" | "proof_ready" | "approved" | "in_review";
  ok: boolean;
  resendId?: string;
  status?: number;
  errorName?: string;
  errorMessage?: string;
};

/** Four test mails for one order. Item and price come from the printed-test constants, not the cookie. */
export async function resendOrderMails(input: {
  orderId: string;
  orders: PrintedOrder[] | null;
  env: Env;
  requestUrl?: string;
  fetchImpl?: typeof fetch;
  now?: number;
}): Promise<{ status: number; body: { error?: string; ok?: boolean; mails?: ResendMailRow[] } }> {
  if (!printedTestEnabled(input.env)) {
    return { status: 404, body: { error: "Not found" } };
  }
  if (!UUID.test(input.orderId)) {
    return { status: 400, body: { error: "That order id is not valid." } };
  }
  const known = input.orders ?? [];
  if (known.length > 0 && !known.some((order) => order.id === input.orderId)) {
    return { status: 400, body: { error: "That order is not in this browser." } };
  }
  const now = input.now ?? Date.now();
  const last = recent.get(input.orderId);
  if (last !== undefined && now - last < GAP_MS) {
    return { status: 429, body: { error: "Those test emails were just sent. Wait a minute and try again." } };
  }
  recent.set(input.orderId, now);
  const fetchImpl = input.fetchImpl ?? fetch;
  const mails: ResendMailRow[] = [];
  for (const kind of KINDS) {
    const message = printedMessage(kind as PrintedMailKind, input.orderId, input.env, input.requestUrl);
    const replay = { ...message, idempotencyKey: `${message.idempotencyKey}-replay-${now}` };
    const delivered = await deliverPrintedMessage(replay, input.orderId, input.env, fetchImpl);
    const row: ResendMailRow = { kind: LABEL[kind], ok: delivered.ok };
    if (delivered.resendId) {
      row.resendId = delivered.resendId;
    }
    if (delivered.status !== null) {
      row.status = delivered.status;
    }
    if (delivered.errorName) {
      row.errorName = delivered.errorName;
    }
    if (delivered.errorMessage) {
      row.errorMessage = delivered.errorMessage;
    }
    mails.push(row);
  }
  return { status: 200, body: { ok: mails.every((mail) => mail.ok), mails } };
}
