import { createHash } from "node:crypto";
import type { Env } from "./launch";

export const DEFAULT_WAITLIST_FROM = "Sheetly <hello@send.sheetly.art>";
export const STICKER_MAKER_URL = "https://www.sheetly.art";
export const EMAIL_FOOTER = "Sheetly · Unsubscribe anytime.";

export type WaitlistOutbound = {
  kind: "confirm" | "welcome";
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

function documentHtml(input: {
  title: string;
  preheader: string;
  heading: string;
  paragraphs: string[];
  action?: { href: string; label: string };
  unsubscribeUrl: string;
}): string {
  const action = input.action
    ? `<p style="margin:28px 0;"><a href="${escapeHtml(input.action.href)}" style="display:inline-block;background:#c4234a;color:#fffaf6;padding:14px 22px;border-radius:999px;font-weight:700;text-decoration:none;border:2px solid #241c33;">${escapeHtml(input.action.label)}</a></p>`
    : "";
  const paragraphs = input.paragraphs
    .map((paragraph) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.5;">${escapeHtml(paragraph)}</p>`)
    .join("");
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
<h1 style="margin:0 0 16px;font-size:28px;line-height:1.15;font-family:'Trebuchet MS','Segoe UI',sans-serif;">${escapeHtml(input.heading)}</h1>
${paragraphs}
${action}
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
  const heading = "Confirm your spot";
  const body = "You asked us to email you when Sheetly opens. Use the button and you're on the list.";
  const ignore = "If you didn't ask for this, you can ignore this email.";
  const minute = Math.floor(input.nowMs / 60_000);
  return {
    kind: "confirm",
    to: input.to,
    subject: "Confirm your spot",
    html: documentHtml({
      title: "Confirm your spot",
      preheader: "One click and we'll email you when Sheetly opens.",
      heading,
      paragraphs: [body, ignore],
      action: { href: input.confirmUrl, label: "Confirm my spot" },
      unsubscribeUrl: input.unsubscribeUrl,
    }),
    text: `${heading}\n\n${body}\n\nConfirm my spot\n${input.confirmUrl}\n\n${ignore}\n\n${EMAIL_FOOTER}\n${input.unsubscribeUrl}\n`,
    idempotencyKey: `waitlist-confirm/${emailKey(input.to)}/${minute}`,
    oneClickUrl: input.oneClickUrl,
  };
}

export function welcomeMessage(input: {
  to: string;
  unsubscribeUrl: string;
  oneClickUrl: string;
}): WaitlistOutbound {
  const heading = "You're on the list";
  const thanks = "Thanks for confirming. We'll email you when Sheetly opens.";
  const next = "Until then, try the sticker maker and print a sheet at home.";
  return {
    kind: "welcome",
    to: input.to,
    subject: "You're on the list",
    html: documentHtml({
      title: "You're on the list",
      preheader: "We'll email you when Sheetly opens.",
      heading,
      paragraphs: [thanks, next],
      action: { href: STICKER_MAKER_URL, label: "Try the sticker maker" },
      unsubscribeUrl: input.unsubscribeUrl,
    }),
    text: `${heading}\n\n${thanks}\n\n${next}\n${STICKER_MAKER_URL}\n\n${EMAIL_FOOTER}\n${input.unsubscribeUrl}\n`,
    idempotencyKey: `waitlist-welcome/${emailKey(input.to)}`,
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
