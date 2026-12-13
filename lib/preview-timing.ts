/**
 * Lightweight timing for style previews.
 * `window.__previewTimings` is always recorded so a headless browser can read it.
 * `console.debug` runs only when the page URL has `?perf=1`.
 */

export type PreviewTiming = {
  name: string;
  duration: number;
  startTime: number;
  photoId?: string;
  style?: string;
};

declare global {
  interface Window {
    __previewTimings?: PreviewTiming[];
  }
}

function perfLogging() {
  try {
    return new URLSearchParams(window.location.search).get("perf") === "1";
  } catch {
    return false;
  }
}

export function markPhotoAdded(photoId: string) {
  if (typeof performance === "undefined") {
    return;
  }
  performance.mark("photo-added");
  performance.mark(`photo-added:${photoId}`);
}

export function markPreviewsVisible(photoId: string) {
  if (typeof performance === "undefined" || typeof window === "undefined") {
    return;
  }
  performance.mark("previews-visible");
  let duration = 0;
  let startTime = performance.now();
  try {
    const measure = performance.measure(
      "photo-added-to-previews-visible",
      "photo-added",
      "previews-visible",
    );
    duration = measure.duration;
    startTime = measure.startTime;
  } catch {
    duration = 0;
  }
  const entry: PreviewTiming = {
    name: "photo-added-to-previews-visible",
    duration,
    startTime,
    photoId,
  };
  const list = window.__previewTimings ?? [];
  list.push(entry);
  window.__previewTimings = list;
  if (perfLogging()) {
    console.debug("[preview]", entry.name, entry);
  }
}

/** Starts the clock when a visitor picks a look. The paint mark closes it. */
export function markLookPicked(photoId: string, style: string) {
  if (typeof performance === "undefined") {
    return;
  }
  performance.mark(`look-pick:${photoId}:${style}`);
}

/** Records look-pick to the moment the styled preview is committed for paint. */
export function markLookPainted(photoId: string, style: string) {
  if (typeof performance === "undefined" || typeof window === "undefined") {
    return;
  }
  const start = `look-pick:${photoId}:${style}`;
  const end = `look-paint:${photoId}:${style}`;
  performance.mark(end);
  let duration = 0;
  let startTime = performance.now();
  try {
    const measure = performance.measure(`look-pick-to-paint:${photoId}:${style}`, start, end);
    duration = measure.duration;
    startTime = measure.startTime;
  } catch {
    duration = 0;
  }
  const entry: PreviewTiming = {
    name: "look-pick-to-paint",
    duration,
    startTime,
    photoId,
    style,
  };
  const list = window.__previewTimings ?? [];
  list.push(entry);
  window.__previewTimings = list;
  if (perfLogging()) {
    console.debug("[preview]", entry.name, entry);
  }
}
