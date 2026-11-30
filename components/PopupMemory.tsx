"use client";

import { useEffect } from "react";
import {
  POPUP_DISMISSED_KEY,
  POPUP_DISMISS_SECONDS,
  POPUP_SUBSCRIBED_KEY,
  POPUP_SUBSCRIBED_SECONDS,
  clearClientCookie,
  clientCookie,
} from "@/lib/popup";

function secureCookie(): boolean {
  return window.location.protocol === "https:";
}

export function rememberSubscribedBrowser(): void {
  try {
    window.localStorage.setItem(POPUP_SUBSCRIBED_KEY, "1");
  } catch {
    // Private mode can block storage. The cookie still applies.
  }
  document.cookie = clientCookie(POPUP_SUBSCRIBED_KEY, "1", POPUP_SUBSCRIBED_SECONDS, secureCookie());
}

export function clearSubscribedBrowser(): void {
  try {
    window.localStorage.removeItem(POPUP_SUBSCRIBED_KEY);
  } catch {
    // Ignore storage failures. The cookie clear still runs.
  }
  document.cookie = clearClientCookie(POPUP_SUBSCRIBED_KEY);
}

export function rememberDismissedBrowser(): void {
  const until = Date.now() + POPUP_DISMISS_SECONDS * 1000;
  try {
    window.localStorage.setItem(POPUP_DISMISSED_KEY, String(until));
  } catch {
    // The cookie is enough when storage is blocked.
  }
  document.cookie = clientCookie(POPUP_DISMISSED_KEY, "1", POPUP_DISMISS_SECONDS, secureCookie());
}

export function PopupMemory({ mode }: { mode: "subscribed" | "cleared" }) {
  useEffect(() => {
    if (mode === "subscribed") {
      rememberSubscribedBrowser();
      return;
    }
    clearSubscribedBrowser();
  }, [mode]);
  return null;
}
