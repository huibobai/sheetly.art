import { createHash } from "node:crypto";
import type { Env } from "./launch";
import { siteCopy } from "./site-copy";
import { absoluteUrl } from "./waitlist-token";

export const DEFAULT_WAITLIST_FROM = "Sheetly <hello@send.sheetly.art>";
export const STICKER_MAKER_URL = "https://www.sheetly.art";
export const EMAIL_FOOTER = "Sheetly · Unsubscribe anytime.";

export type WaitlistOutbound = {
  kind: "confirm" | "welcome" | "series-1" | "series-2";
  to: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  oneClickUrl: string;
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function emailKey(email: string): string {
  return createHash("sha256").update(email).digest("base64url").slice(0, 22);
}

type EmailBlock = string | { html: string };

function blockHtml(block: EmailBlock): string {
  const inner = typeof block === "string" ? escapeHtml(block) : block.html;
  return `<p style="margin:0 0 14px;font-size:16px;line-height:1.5;">${inner}</p>`;
}

function documentHtml(input: {
  title: string;
  preheader: string;
  before: EmailBlock[];
  action?: { href: string; label: string; button: boolean };
  after: EmailBlock[];
  unsubscribeUrl: string;
}): string {
  const action = input.action
    ? input.action.button
      ? `<p style="margin:28px 0 8px;"><a href="${escapeHtml(input.action.href)}" style="display:inline-block;background:#c4234a;color:#fffaf6;padding:14px 22px;border-radius:999px;font-weight:700;text-decoration:none;border:2px solid #241c33;">${escapeHtml(input.action.label)}</a></p><p style="margin:0 0 14px;font-size:14px;line-height:1.5;"><a href="${escapeHtml(input.action.href)}">${escapeHtml(input.action.href)}</a></p>`
      : `<p style="margin:28px 0 8px;font-size:16px;line-height:1.5;"><a href="${escapeHtml(input.action.href)}">${escapeHtml(input.action.label)}</a></p><p style="margin:0 0 14px;font-size:14px;line-height:1.5;"><a href="${escapeHtml(input.action.href)}">${escapeHtml(input.action.href)}</a></p>`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(input.title)}</title>
</head>
<body style="margin:0;padding:32px 16px;background:#f6f1e8;color:#241c33;font-family:Georgia,'Iowan Old Style',serif;">
<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(input.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;margin:0 auto;background:#fffaf3;border:2px solid #241c33;border-radius:18px;">
<tr><td style="padding:32px 28px;">
${input.before.map(blockHtml).join("")}
${action}
${input.after.map(blockHtml).join("")}
<p style="margin:28px 0 0;font-size:13px;line-height:1.5;color:#5c5670;">${escapeHtml(EMAIL_FOOTER)} <a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#5c5670;">Unsubscribe</a></p>
</td></tr>
</table>
</body>
</html>`;
}

export function confirmMessage(input: {
  to: string;
  confirmUrl: string;
  unsubscribeUrl: string;
  oneClickUrl: string;
  nowMs: number;
}): WaitlistOutbound {
  const intro = "Thanks for your interest in Sheetly. Please confirm your email so we can let you know when we open:";
  const ignore = "If you didn't sign up, ignore this email and you won't hear from us again.";
  const minute = Math.floor(input.nowMs / 60_000);
  return {
    kind: "confirm",
    to: input.to,
    subject: "Confirm your email for Sheetly",
    html: documentHtml({
      title: "Confirm your email for Sheetly",
      preheader: "One click and you're on the list.",
      before: ["Hi there,", intro],
      action: { href: input.confirmUrl, label: "Confirm my spot", button: true },
      after: [ignore, "Sheetly"],
      unsubscribeUrl: input.unsubscribeUrl,
    }),
    text: `Hi there,\n\n${intro}\n\nConfirm my spot\n${input.confirmUrl}\n\n${ignore}\n\nSheetly\n\n${EMAIL_FOOTER}\n${input.unsubscribeUrl}\n`,
    idempotencyKey: `waitlist-confirm/${emailKey(input.to)}/${minute}`,
    oneClickUrl: input.oneClickUrl,
  };
}

export function welcomeMessage(input: {
  to: string;
  unsubscribeUrl: string;
  oneClickUrl: string;
}): WaitlistOutbound {
  const confirmed = "You're confirmed. When Sheetly opens, you'll be among the first to hear about it.";
  const what =
    "Here's what Sheetly does: you upload a photo, pick a style, and get a sheet of stickers made from it. Pets, people you love, places you've been, whatever makes you smile.";
  const until =
    "Until then we'll send the occasional idea for photos that make great stickers. No spam, and you can leave whenever you like.";
  return {
    kind: "welcome",
    to: input.to,
    subject: "You're on the Sheetly list",
    html: documentHtml({
      title: "You're on the Sheetly list",
      preheader: "We'll email you when we open.",
      before: ["Hi there,", confirmed, what, until],
      action: { href: STICKER_MAKER_URL, label: "Try the sticker maker", button: false },
      after: ["Sheetly"],
      unsubscribeUrl: input.unsubscribeUrl,
    }),
    text: `Hi there,\n\n${confirmed}\n\n${what}\n\n${until}\n\nTry the sticker maker\n${STICKER_MAKER_URL}\n\nSheetly\n\n${EMAIL_FOOTER}\n${input.unsubscribeUrl}\n`,
    idempotencyKey: `waitlist-welcome/${emailKey(input.to)}`,
    oneClickUrl: input.oneClickUrl,
  };
}

const SERIES_COPY = {
  1: {
    subject: "How a photo becomes a sticker sheet",
    preview: "Three steps, no design skills needed.",
    lines: [
      "Hi there,",
      "Here's what making a sheet on Sheetly will look like:",
      "1. Upload a photo. A clear shot with one main subject works best, like your dog mid-zoomie or a favorite mug.",
      "2. Pick a style, from cartoon to watercolor to pixel art.",
      "3. Get your sheet. Each sticker comes with a cut line around it, ready to print.",
      "A tip for now: start saving photos with good light and a simple background. They make the cleanest stickers.",
      "Sheetly",
    ],
  },
  2: {
    subject: "Which style fits your photo?",
    preview: "A few pairings to try when we open.",
    lines: [
      "Hi there,",
      "One photo can look very different depending on the style you pick. Some pairings to try:",
      "- Pets: Cartoon or Clay for a bold, playful look.",
      "- Kids' drawings or doodles: Outline or Sketch to keep their lines.",
      "- Travel photos: Watercolor for soft, postcard-like stickers.",
      "- Favorite snacks and objects: Pixel Art for a retro feel.",
      "- Couples and friends: Kawaii or Anime for a cute, expressive version.",
      "Only use photos you took yourself or have permission to use, and please don't upload logos, characters or famous people.",
      "We'll email you when Sheetly opens.",
      "Sheetly",
    ],
  },
} as const;

/** Home link for brand email 1. Same helper as the other email links, so the href follows the site origin. */
function makerHome(origin: string): { text: string; html: string } {
  const base = origin.replace(/\/+$/, "");
  const href = absoluteUrl(base, "/");
  const lead = "The sticker maker is open now, try it at";
  const tail = siteCopy().emailTail;
  return {
    text: `${lead} ${base}. ${tail}`,
    html: `${lead} <a href="${escapeHtml(href)}">sheetly.art</a>. ${tail}`,
  };
}

function seriesBlocks(step: 1 | 2, origin: string): { text: string[]; html: EmailBlock[] } {
  const lines = [...SERIES_COPY[step].lines];
  if (step !== 1) {
    return { text: lines, html: lines };
  }
  const closing = makerHome(origin);
  const signoff = lines[lines.length - 1];
  const body = lines.slice(0, -1);
  return {
    text: [...body, closing.text, signoff],
    html: [...body, { html: closing.html }, signoff],
  };
}

/** Brand email 1 (about day 3) or 2 (about day 10). Same shell as the other waitlist mail. */
export function seriesMessage(input: {
  step: 1 | 2;
  to: string;
  unsubscribeUrl: string;
  oneClickUrl: string;
  /** Site origin for the sticker-maker link. Defaults to the public maker URL. */
  origin?: string;
}): WaitlistOutbound {
  const copy = SERIES_COPY[input.step];
  const blocks = seriesBlocks(input.step, input.origin ?? STICKER_MAKER_URL);
  return {
    kind: input.step === 1 ? "series-1" : "series-2",
    to: input.to,
    subject: copy.subject,
    html: documentHtml({
      title: copy.subject,
      preheader: copy.preview,
      before: blocks.html,
      after: [],
      unsubscribeUrl: input.unsubscribeUrl,
    }),
    text: `${blocks.text.join("\n\n")}\n\n${EMAIL_FOOTER}\n${input.unsubscribeUrl}\n`,
    idempotencyKey: `waitlist-series-${input.step}/${emailKey(input.to)}`,
    oneClickUrl: input.oneClickUrl,
  };
}

export function waitlistFrom(env: Env): string {
  const raw = env.RESEND_FROM?.trim();
  return raw || DEFAULT_WAITLIST_FROM;
}

export async function sendWaitlistEmail(
  message: WaitlistOutbound,
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const key = env.RESEND_API_KEY?.trim();
  if (!key) {
    return false;
  }
  const base = (env.RESEND_API_URL?.trim() || "https://api.resend.com").replace(/\/$/, "");
  try {
    const response = await fetchImpl(`${base}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "Idempotency-Key": message.idempotencyKey,
      },
      body: JSON.stringify({
        from: waitlistFrom(env),
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
        headers: {
          "List-Unsubscribe": `<${message.oneClickUrl}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      console.error("waitlist: email send failed", response.status);
      return false;
    }
    return true;
  } catch (error) {
    console.error("waitlist: email send failed", error instanceof Error ? error.name : "error");
    return false;
  }
}
