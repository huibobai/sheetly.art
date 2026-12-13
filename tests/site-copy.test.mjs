import assert from "node:assert/strict";
import { test } from "node:test";
import { printedVisitorLine, siteCopy } from "../lib/site-copy.ts";

const off = siteCopy({});
const on = siteCopy({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "preview" });
const production = siteCopy({ SHEETLY_PRINTED_TEST: "1", VERCEL_ENV: "production" });

test("printed mode replaces home-print claims and production keeps them", () => {
  assert.equal(off.heroLead, "Add a picture, pick a look, and print it at home.");
  assert.equal(on.heroLead, "Add a picture, pick a look, and we print and ship it.");
  assert.equal(production.heroLead, off.heroLead);
  assert.equal(off.step3Title, "Download the file");
  assert.equal(on.step3Title, "Check the sheet");
  assert.equal(off.step3Body, "A PNG you can print at home.");
  assert.match(on.step3Body, /\$19\.99/);
  assert.match(on.step3Body, /US/);
  assert.equal(off.printHeading, "Print at home today");
  assert.equal(on.printHeading, "We print and ship");
  assert.match(off.printBody, /print at home/);
  assert.match(on.printBody, /\$19\.99/);
  assert.match(off.printStatement, /coming soon/);
  assert.match(on.printStatement, /checks every sheet/);
  assert.equal(on.printHeading, "We print and ship");
  assert.match(off.bannerLead, /not for sale/);
  assert.doesNotMatch(on.bannerLead, /not for sale|print at home|coming soon/);
  assert.equal(on.bannerHref, "/order-sheet");
  assert.equal(off.bannerHref, "/waitlist");
  assert.match(off.termsWhat, /print at home/);
  assert.match(off.termsWhat, /\$3\.99/);
  assert.match(on.termsWhat, /\$19\.99/);
  assert.doesNotMatch(on.termsWhat, /\$3\.99/);
  assert.match(off.termsDelivery, /coming soon/);
  assert.match(on.termsDelivery, /\$19\.99/);
  assert.match(off.emailTail, /coming soon/);
  assert.match(on.emailTail, /\$19\.99/);
  assert.equal(printedVisitorLine("You can still print this photo.", false), "You can still print this photo.");
  assert.equal(printedVisitorLine("You can still print this photo.", true), "You can still use this photo.");
});
