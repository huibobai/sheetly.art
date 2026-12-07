/** Printed-sheet test. Preview only. The $3.99 download pack is a different purchase. */

export const PRINTED_TEST_TAG = "printed-only-test";
export const PRINTED_PRICE_USD = "19.99";
export const PRINTED_CURRENCY = "USD";
export const PRINTED_PATH = "/printed-test";

/** Printful product 505, the white A5 kiss-cut sheet. Public catalog variant. */
export const PRINTFUL_PRODUCT_ID = 505;
export const PRINTFUL_VARIANT_ID = 12917;

export const PRINT_WIDTH_IN = 5.83;
export const PRINT_HEIGHT_IN = 8.27;
export const PRINT_DPI = 300;
export const PRINT_BORDER_IN = 0.12;
export const PRINT_GAP_IN = 0.25;
export const PRINT_COLUMNS = 2;
export const PRINT_ROWS = 2;

export const PROOF_MODEL = "fal-ai/flux-pro/kontext";
export const PROOF_USD = 0.04;
export const PROOF_CALL_CAP = 10;
export const PROOF_SPEND_CAP = 0.4;

export function inchesToPx(inches: number): number {
  return Math.round(inches * PRINT_DPI);
}

export const PRINT_WIDTH_PX = inchesToPx(PRINT_WIDTH_IN);
export const PRINT_HEIGHT_PX = inchesToPx(PRINT_HEIGHT_IN);
export const PRINT_BORDER_PX = inchesToPx(PRINT_BORDER_IN);
export const PRINT_GAP_PX = inchesToPx(PRINT_GAP_IN);
