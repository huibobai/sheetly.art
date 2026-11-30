"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  POPUP_BUTTON,
  POPUP_CONSENT,
  POPUP_DISMISS,
  POPUP_EMAIL_PLACEHOLDER,
  POPUP_FOOTER,
  POPUP_HEADLINE,
  POPUP_PRIVACY_LABEL,
  POPUP_SUBLINE,
} from "@/lib/popup";
import { WAITLIST_CHECK_INBOX_BODY, WAITLIST_CHECK_INBOX_TITLE, WAITLIST_UNAVAILABLE } from "@/lib/waitlist";

export default function ExitPopupDialog({
  onDismiss,
  onJoined,
}: {
  onDismiss: () => void;
  onJoined: () => void;
}) {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState("");
  const dialogRef = useRef<HTMLDivElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const statusRef = useRef<HTMLHeadingElement>(null);
  const onDismissRef = useRef(onDismiss);
  const sendingRef = useRef(false);
  const titleId = useId();
  const descriptionId = useId();
  const emailId = useId();
  const errorId = useId();

  useEffect(() => {
    onDismissRef.current = onDismiss;
  });

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = window.requestAnimationFrame(() => {
      emailRef.current?.focus();
    });

    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onDismissRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) {
        return;
      }
      const nodes = [
        ...dialogRef.current.querySelectorAll<HTMLElement>(
          "button:not([disabled]), input:not([disabled]):not([tabindex='-1']), a[href]",
        ),
      ];
      if (!nodes.length) {
        event.preventDefault();
        dialogRef.current.focus();
        return;
      }
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && dialogRef.current.contains(active);
      if (event.shiftKey && (!inside || active === first || active === dialogRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
      previouslyFocused?.focus();
    };
  }, []);

  useEffect(() => {
    if (status === "done") {
      statusRef.current?.focus();
    }
  }, [status]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sendingRef.current) {
      return;
    }
    sendingRef.current = true;
    const honeypot = String(new FormData(event.currentTarget).get("fax_number") ?? "");
    setStatus("sending");
    setMessage("");
    try {
      const response = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          consent: true,
          source: "popup",
          fax_number: honeypot,
        }),
      });
      const data = (await response.json().catch(() => null)) as { message?: unknown } | null;
      if (response.ok) {
        onJoined();
        setStatus("done");
        return;
      }
      const text = typeof data?.message === "string" && data.message ? data.message : WAITLIST_UNAVAILABLE;
      setMessage(text);
      setStatus("error");
    } catch {
      setMessage(WAITLIST_UNAVAILABLE);
      setStatus("error");
    } finally {
      sendingRef.current = false;
    }
  }

  function onScrim(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) {
      onDismiss();
    }
  }

  const describedBy = status === "error" ? `${descriptionId} ${errorId}` : descriptionId;

  return createPortal(
    <div className="dialog-scrim exit-popup" onClick={onScrim}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        tabIndex={-1}
        className="dialog-panel"
      >
        <button type="button" className="exit-popup-close" aria-label="Close" onClick={onDismiss}>
          <span aria-hidden="true">×</span>
        </button>
        {status === "done" ? (
          <div className="stack" role="status">
            <h2 id={titleId} ref={statusRef} tabIndex={-1}>
              {WAITLIST_CHECK_INBOX_TITLE}
            </h2>
            <p id={descriptionId} className="lead">
              {WAITLIST_CHECK_INBOX_BODY}
            </p>
            <p className="exit-popup-note">{POPUP_FOOTER}</p>
          </div>
        ) : (
          <>
            <h2 id={titleId}>{POPUP_HEADLINE}</h2>
            <p id={descriptionId} className="lead">
              {POPUP_SUBLINE}
            </p>
            <form onSubmit={onSubmit} className="stack-lg" aria-busy={status === "sending"}>
              <p className="visually-hidden" aria-hidden="true">
                <label>
                  Fax number
                  <input type="text" name="fax_number" tabIndex={-1} autoComplete="off" defaultValue="" />
                </label>
              </p>
              <div className="stack">
                <label htmlFor={emailId}>Email</label>
                <input
                  ref={emailRef}
                  id={emailId}
                  name="email"
                  type="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  inputMode="email"
                  placeholder={POPUP_EMAIL_PLACEHOLDER}
                  required
                  maxLength={254}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="field"
                  aria-invalid={status === "error"}
                  aria-describedby={status === "error" ? errorId : undefined}
                />
              </div>
              {status === "error" ? (
                <p id={errorId} role="alert" className="form-error">
                  {message}
                </p>
              ) : null}
              <button type="submit" disabled={status === "sending"} className="btn btn-primary">
                {status === "sending" ? "Sending…" : POPUP_BUTTON}
              </button>
              <button type="button" className="exit-popup-skip" onClick={onDismiss}>
                {POPUP_DISMISS}
              </button>
            </form>
            <p className="exit-popup-note">
              {POPUP_CONSENT}{" "}
              <Link href="/privacy">{POPUP_PRIVACY_LABEL}</Link>
            </p>
            <p className="exit-popup-note">{POPUP_FOOTER}</p>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
