/**
 * Visitor-facing pack copy. The only payment-company name is the button label.
 */

import { PACK_NAME } from "@/lib/download-policy";

export const PACK_OFFER_TITLE = "You've used your 3 free downloads.";
export const PACK_OFFER_BODY = `A ${PACK_NAME} is $3.99. That's 5 more downloads.`;
export const PACK_BUTTON_LABEL = "Pay with PayPal";
export const PAYMENTS_UNAVAILABLE = "Payments aren't available right now. Please try again later.";
export const DOWNLOADS_UNAVAILABLE = "Downloads aren't available right now. Please try again later.";
export const PACK_READY_NOTE = "You're set. 5 downloads are ready.";
export const PACK_CANCEL_NOTE = "No charge. Your sheet is still here.";
export const PACK_ERROR_NOTE = "We couldn't confirm that payment. If you paid and the downloads are missing, email us.";

export function freeLeftLabel(count: number): string {
  return count === 1 ? "1 free download left" : `${count} free downloads left`;
}

export function packLeftLabel(count: number): string {
  return count === 1 ? "1 download left on your pack" : `${count} downloads left on your pack`;
}

export function packNoteFromQuery(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (raw === "ready") {
    return PACK_READY_NOTE;
  }
  if (raw === "cancel") {
    return PACK_CANCEL_NOTE;
  }
  if (raw === "error") {
    return PACK_ERROR_NOTE;
  }
  return null;
}
