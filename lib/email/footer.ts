/**
 * Footer for mail this app sends.
 *
 * Built from the contact email in lib/site-contact.ts. Nothing in this repo
 * sends product mail yet. Order mail should append emailFooterHtml() and
 * emailFooterText() when that flow exists.
 *
 * The footer is the contact email and page links. It does not name the
 * company, and it has no street address or phone number.
 */

import { CONTACT_EMAIL } from "../site-contact.ts";

export const EMAIL_SITE_ORIGIN = "https://sheetly.art";

const FOOTER_LINKS = [
  { path: "/terms", label: "Terms" },
  { path: "/privacy", label: "Privacy" },
  { path: "/copyright", label: "Copyright" },
  { path: "/contact", label: "Contact" },
] as const;

function siteOrigin(origin: string): string {
  return origin.replace(/\/+$/, "");
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Plain-text footer: the contact email, then absolute links. */
export function emailFooterText(origin: string = EMAIL_SITE_ORIGIN): string {
  const base = siteOrigin(origin);
  const lines = [`Email: ${CONTACT_EMAIL}`];
  for (const link of FOOTER_LINKS) {
    lines.push(`${link.label}: ${base}${link.path}`);
  }
  return lines.join("\n");
}

/** HTML footer: the contact email, then links to the legal pages. */
export function emailFooterHtml(origin: string = EMAIL_SITE_ORIGIN): string {
  const base = siteOrigin(origin);
  const links = FOOTER_LINKS.map(
    (link) => `<a href="${escapeHtml(`${base}${link.path}`)}">${escapeHtml(link.label)}</a>`,
  ).join(" · ");
  return `<footer><p>Email: ${escapeHtml(CONTACT_EMAIL)}</p><p>${links}</p></footer>`;
}
