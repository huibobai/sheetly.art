/**
 * How to reach Sheetly.
 *
 * The only published contact is this email. Do not add a street address, a
 * phone number, or a registration number here. Terms, Privacy, the copyright
 * page, /contact, and lib/email/footer.ts read the address from this file.
 */

export const CONTACT_EMAIL = "contact@sheetly.art";

export const SITE_CONTACT = {
  email: CONTACT_EMAIL,
} as const;

export type SiteContactField = keyof typeof SITE_CONTACT;

export const TAKEDOWN_EMAIL = SITE_CONTACT.email;
export const SUPPORT_EMAIL = SITE_CONTACT.email;

const MAILBOX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** First token, when it is an email address. */
export function contactMailtoAddress(value: string): string | null {
  const candidate = value.trim().split(/\s+/)[0] ?? "";
  if (!MAILBOX.test(candidate)) {
    return null;
  }
  return candidate;
}
