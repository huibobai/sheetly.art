"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { rememberDismissedBrowser, rememberSubscribedBrowser } from "@/components/PopupMemory";
import {
  POPUP_DISMISSED_KEY,
  POPUP_EXIT_DELAY_MS,
  POPUP_SCROLL_UP_PX,
  POPUP_SUBSCRIBED_KEY,
  armMouseExit,
  armTouchReturn,
  isFastScrollUp,
  isPopupExcludedPath,
  isPopupPreview,
  isTopEdgeExit,
  readCookie,
  shouldShowAfterHide,
  shouldSuppressPopup,
  type ScrollSample,
} from "@/lib/popup";

let previewSnapshot: boolean | null = null;

function readPreviewSnapshot(): boolean {
  if (previewSnapshot === null) {
    previewSnapshot = isPopupPreview(window.location.search);
  }
  return previewSnapshot;
}

function usePopupPreview(): boolean {
  return useSyncExternalStore(
    () => () => {},
    readPreviewSnapshot,
    () => false,
  );
}

const ExitPopupDialog = dynamic(() => import("@/components/ExitPopupDialog"), {
  ssr: false,
});

function storageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function ExitPopup({ enabled }: { enabled: boolean }) {
  const pathname = usePathname();
  const preview = usePopupPreview();
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(false);
  const openOnce = useRef(false);
  const excluded = isPopupExcludedPath(pathname);

  useEffect(() => {
    if (!enabled || preview || excluded || openOnce.current) {
      return;
    }
    if (suppressed()) {
      return;
    }

    const started = performance.now();
    let samples: ScrollSample[] = [];
    let maxY = window.scrollY;
    let wasHidden = false;
    let stopped = false;
    const fine = window.matchMedia("(pointer: fine)").matches;
    const coarse = window.matchMedia("(pointer: coarse)").matches;

    function suppressed(): boolean {
      return shouldSuppressPopup({
        pathname,
        search: window.location.search,
        dismissedCookie: readCookie(document.cookie, POPUP_DISMISSED_KEY),
        dismissedUntil: storageGet(POPUP_DISMISSED_KEY),
        subscribedCookie: readCookie(document.cookie, POPUP_SUBSCRIBED_KEY),
        subscribedStorage: storageGet(POPUP_SUBSCRIBED_KEY),
        nowMs: Date.now(),
        preview: false,
      });
    }

    function show() {
      if (stopped || openOnce.current || suppressed()) {
        return;
      }
      openOnce.current = true;
      setOpen(true);
    }

    function onMouseOut(event: MouseEvent) {
      if (isTopEdgeExit(event.clientY, performance.now() - started)) {
        show();
      }
    }

    function onScroll() {
      const current = { y: window.scrollY, t: performance.now() };
      if (current.y > maxY) {
        maxY = current.y;
      }
      if (
        performance.now() - started >= POPUP_EXIT_DELAY_MS &&
        isFastScrollUp({ scrolledDown: maxY >= POPUP_SCROLL_UP_PX, samples, current })
      ) {
        show();
      }
      samples = samples.filter((sample) => current.t - sample.t <= 1_000);
      samples.push(current);
    }

    function onVisibility() {
      if (document.visibilityState === "hidden") {
        wasHidden = true;
        return;
      }
      if (
        shouldShowAfterHide({
          wasHidden,
          visible: document.visibilityState === "visible",
          elapsedMs: performance.now() - started,
        })
      ) {
        show();
      }
    }

    if (armMouseExit(fine)) {
      document.addEventListener("mouseout", onMouseOut);
    }
    if (armTouchReturn(coarse, fine)) {
      window.addEventListener("scroll", onScroll, { passive: true });
      document.addEventListener("visibilitychange", onVisibility);
    }

    return () => {
      stopped = true;
      document.removeEventListener("mouseout", onMouseOut);
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, excluded, pathname, preview]);

  const visible = enabled && !closed && (preview || open) && (preview || !excluded);
  if (!visible) {
    return null;
  }

  return (
    <ExitPopupDialog
      onDismiss={() => {
        if (!preview) {
          rememberDismissedBrowser();
        }
        openOnce.current = true;
        setClosed(true);
      }}
      onJoined={() => {
        rememberSubscribedBrowser();
        openOnce.current = true;
      }}
    />
  );
}
