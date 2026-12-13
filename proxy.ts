import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isBlockedOrderPath, isNoindexPath, ORDER_CLOSED_MESSAGE, ROBOTS_TAG } from "@/lib/launch";
import { sheetLinkDenial } from "@/lib/sheet-order/gate";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";

export async function proxy(request: NextRequest) {
  const denied = sheetLinkDenial(request.nextUrl.pathname, process.env);
  if (denied) {
    return denied;
  }
  if (isBlockedOrderPath(request.nextUrl.pathname)) {
    return new NextResponse(ORDER_CLOSED_MESSAGE, {
      status: 404,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
        "X-Robots-Tag": ROBOTS_TAG,
      },
    });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    supabaseUrl(),
    supabaseAnonKey(),
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => {
            request.cookies.set(name, value);
          });
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  await supabase.auth.getUser();

  if (isNoindexPath(request.nextUrl.pathname)) {
    response.headers.set("X-Robots-Tag", ROBOTS_TAG);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
