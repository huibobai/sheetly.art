import type { Env } from "@/lib/download-secret";
import { printedTestEnabled } from "@/lib/printed-test/gate";

/** Public sentences. Printed mode only replaces claims that are false for a shipped A5 sheet. */
export function siteCopy(env: Env = process.env) {
  const printed = printedTestEnabled(env);
  return {
    printed,
    heroLead: printed
      ? "Add a picture, pick a look, and we print and ship it."
      : "Add a picture, pick a look, and print it at home.",
    step3Title: printed ? "Check the sheet" : "Download the file",
    step3Body: printed ? "An A5 sheet, $19.99, to the US." : "A PNG you can print at home.",
    printHeading: printed ? "We print and ship" : "Print at home today",
    printBody: printed
      ? "An A5 sticker sheet. $19.99, shipped in the US."
      : "Free to try. No app needed. Download a file you can print at home.",
    printStatement: printed
      ? "A person checks every sheet before it prints."
      : "Printed and delivered to your door is coming soon.",
    metaDescription: printed
      ? "Add a picture, pick a look, and watch your sticker sheet come together. We print and ship it."
      : "Add a picture, pick a look, and watch your sticker sheet come together. Print it at home.",
    bannerBadge: printed ? "$19.99" : "Opening soon",
    bannerLead: printed
      ? "Try the sticker maker. We print an A5 sheet and ship it to the US."
      : "Try the sticker maker. Printed sheets are not for sale yet.",
    bannerLink: printed ? "Order a sheet" : "Get an email when we open",
    bannerHref: printed ? "/printed-test" : "/waitlist",
    openingLead: printed
      ? "Make a sticker sheet on the home page. We print an A5 sheet and ship it to the US."
      : "Make a sticker sheet on the home page. You can download it and print it at home.",
    openingSoonLead: printed
      ? "You can try the sticker maker. We print an A5 sheet and ship it to the US for $19.99."
      : "You can try the sticker maker and download a sheet to print at home. Printed sheets are not for sale yet, and there is no checkout.",
    waitlistSoon: printed
      ? "We print an A5 sticker sheet and ship it to the US for $19.99."
      : "Sheetly is opening soon. Leave your email and we'll write when printed sticker sheets are for sale.",
    waitlistOpen: printed
      ? "Sheetly is open. We print an A5 sticker sheet and ship it to the US for $19.99."
      : "Sheetly is open. Make a sticker sheet and print it at home.",
    termsWhat: printed
      ? "Sheetly turns photos you add into a sticker sheet. We print an A5 sheet and ship it to the US for $19.99. You can keep the photo as it is, or ask for an AI style. The first 3 downloads are free. After that, a 5-sheet pack is $3.99 and adds 5 more downloads."
      : "Sheetly turns photos you add into a sticker sheet you can download and print at home. You can keep the photo as it is, or ask for an AI style. The first 3 downloads are free. After that, a 5-sheet pack is $3.99 and adds 5 more downloads. Printed sheets delivered to your door are not offered yet. That service is coming soon.",
    termsDelivery: printed
      ? "We print an A5 sticker sheet and ship it to the US for $19.99. A person reviews a sheet before it is printed. No sheet may be sent to print unless that review mark is approved. You cannot set the mark yourself. We do not take physical returns. There is no return address. If a sheet arrives damaged or misprinted, or the parcel is lost, report it within 21 days of delivery and include photos. Use the contact form or the contact email. The remedy is a free reprint or a refund. A refund is not sent until the print provider accepts the claim."
      : "Print-and-deliver is coming soon. When it exists, a person will review a sheet before it is printed. No sheet may be sent to print unless that review mark is approved. You cannot set the mark yourself. Until that service exists, there is nothing to order and nothing is printed by us.",
    emailTail: printed
      ? "We print an A5 sheet and ship it to the US for $19.99."
      : "Printed sheets are coming soon.",
    photoStill: printed ? "You can still use this photo." : "You can still print this photo.",
  };
}

/** Swap the home-print ending when this browser is in printed mode. */
export function printedVisitorLine(message: string, printed: boolean) {
  if (!printed) {
    return message;
  }
  return message.replaceAll("You can still print this photo.", "You can still use this photo.");
}
