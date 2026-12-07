import type { Env } from "@/lib/download-secret";
import { printedTestEnabled } from "@/lib/printed-test/gate";
import { readSheetToken } from "@/lib/sheet-order/token";

/** Closed before the page streams. A bad, expired, or raw id is an HTTP 404. */
export function sheetLinkDenial(pathname: string, env: Env, nowMs = Date.now()): Response | null {
  const path = pathname.split("?")[0] ?? "";
  const parts = path.split("/").filter(Boolean);
  const page = parts[0] === "my-sheet";
  const api = parts[0] === "api" && parts[1] === "my-sheet";
  if (!page && !api) {
    return null;
  }
  const token = decodeURIComponent((page ? parts[1] : parts[2]) ?? "");
  if (!printedTestEnabled(env) || !readSheetToken(token, env, nowMs)) {
    return new Response("Not found", {
      status: 404,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  }
  return null;
}
