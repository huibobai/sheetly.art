const STATES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "IA", "ID", "IL", "IN",
  "KS", "KY", "LA", "MA", "MD", "ME", "MI", "MN", "MO", "MS", "MT", "NC", "ND", "NE", "NH", "NJ",
  "NM", "NV", "NY", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VA", "VT", "WA",
  "WI", "WV", "WY",
]);

export type UsAddress = {
  fullName: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  postalCode: string;
  country: "US";
};

export type AddressInput = {
  fullName?: unknown;
  line1?: unknown;
  line2?: unknown;
  city?: unknown;
  state?: unknown;
  postalCode?: unknown;
  country?: unknown;
};

function line(value: unknown, max: number, required: boolean): string | null {
  if (value === undefined || value === null || value === "") {
    return required ? null : "";
  }
  if (typeof value !== "string") {
    return null;
  }
  const text = value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  if (required && !text) {
    return null;
  }
  if (text.length > max) {
    return null;
  }
  return text;
}

export function parseUsAddress(input: AddressInput): { ok: true; address: UsAddress } | { ok: false } {
  const country = typeof input.country === "string" ? input.country.trim().toUpperCase() : "US";
  if (country !== "US") {
    return { ok: false };
  }
  const fullName = line(input.fullName, 80, true);
  const line1 = line(input.line1, 80, true);
  const line2 = line(input.line2, 80, false);
  const city = line(input.city, 60, true);
  const state = typeof input.state === "string" ? input.state.trim().toUpperCase() : "";
  const postalCode = typeof input.postalCode === "string" ? input.postalCode.trim() : "";
  if (!fullName || !line1 || line2 === null || !city || !STATES.has(state) || !/^\d{5}(-\d{4})?$/.test(postalCode)) {
    return { ok: false };
  }
  return {
    ok: true,
    address: { fullName, line1, line2, city, state, postalCode, country: "US" },
  };
}
