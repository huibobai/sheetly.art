import { PRINTED_PRICE_USD } from "@/lib/printed-test/spec";

export type SheetOffer = {
  item: string;
  priceUsd: string;
  country: string;
};

/** The printed sheet we sell. Stored on each order and printed by the same line. */
export const SHEET_OFFER: SheetOffer = {
  item: "A5 sticker sheet",
  priceUsd: PRINTED_PRICE_USD,
  country: "US",
};

export function sheetOrderIdLine(orderId: string): string {
  return `Order ${orderId}`;
}

export function sheetOfferLine(offer: SheetOffer): string {
  return `${offer.item}, $${offer.priceUsd} shipped, ${offer.country}.`;
}
