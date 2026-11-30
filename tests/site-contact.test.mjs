import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { emailFooterHtml, emailFooterText } from "../lib/email/footer.ts";
import { CONTACT_EMAIL, SITE_CONTACT, contactMailtoAddress } from "../lib/site-contact.ts";

const DECIDED_INBOX = "contact@sheetly.art";

test("the only published contact is the site email", () => {
  assert.equal(CONTACT_EMAIL, DECIDED_INBOX);
  assert.deepEqual(SITE_CONTACT, { email: DECIDED_INBOX });
  assert.equal(contactMailtoAddress(CONTACT_EMAIL), DECIDED_INBOX);
  assert.equal(Object.hasOwn(SITE_CONTACT, "phone"), false);
  assert.equal(Object.hasOwn(SITE_CONTACT, "postalAddress"), false);
  assert.equal(Object.hasOwn(SITE_CONTACT, "companyLegalName"), false);
});

test("email footer is the contact email and legal links, with no company details", () => {
  const origin = "https://sheetly.art";
  const html = emailFooterHtml(origin);
  const text = emailFooterText(origin);
  assert.equal(html.includes(DECIDED_INBOX), true);
  assert.equal(text.includes(`Email: ${DECIDED_INBOX}`), true);
  for (const path of ["/terms", "/privacy", "/copyright", "/contact"]) {
    const href = `${origin}${path}`;
    assert.equal(html.includes(`href="${href}"`), true, href);
    assert.equal(text.includes(href), true, href);
  }
  for (const banned of ["BrainStock", "phone", "address", "PLACEHOLDER", "TBD"]) {
    assert.equal(html.toLowerCase().includes(banned.toLowerCase()), false, banned);
    assert.equal(text.toLowerCase().includes(banned.toLowerCase()), false, banned);
  }
});

test("the contact module does not keep placeholder fields", () => {
  const source = readFileSync(new URL("../lib/site-contact.ts", import.meta.url), "utf8");
  for (const banned of ["PLACEHOLDER", "OPERATOR", "TBD", "postalAddress", "companyLegalName", "BrainStock", "registered address"]) {
    assert.equal(source.includes(banned), false, banned);
  }
  assert.equal(/^\s*phone\s*:/m.test(source), false);
});
