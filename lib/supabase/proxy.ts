import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SITE } from "@/lib/site";

const PROTECTED_PREFIXES = ["/dashboard", "/session", "/doc", "/settings", "/reset-password", "/welcome", "/review", "/admin", "/rooms", "/friends", "/threads", "/spaces", "/wrapped", "/map"];
const AUTH_PAGES = ["/login", "/signup"];
const AUTH_CALLBACK_PARAMS = ["code", "sb_flow_id", "token_hash", "type", "error", "error_code", "error_description", "next"] as const;

// Refreshes the Supabase session cookie on every request and performs an
// optimistic redirect. Real authorization happens in the DAL and RLS.
export async function updateSession(request: NextRequest) {
  const { pathname, searchParams } = request.nextUrl;

  // Keep www.<host> aligned with the canonical SITE host before any auth flow
  // starts, so host-only PKCE cookies are never split across www vs apex.
  try {
    const site = new URL(SITE.url);
    const reqHost = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? request.nextUrl.hostname)
      .split(":")[0]
      .toLowerCase();
    if (reqHost === `www.${site.hostname.toLowerCase()}` && !searchParams.has("code") && !searchParams.has("token_hash")) {
      const target = request.nextUrl.clone();
      target.protocol = site.protocol;
      target.host = site.host;
      return NextResponse.redirect(target);
    }
  } catch {}

  // Let /auth/* Route Handlers own their cookies completely without proxy
  // refreshing or mutating a previous account's session mid-callback.
  if (pathname.startsWith("/auth/")) {
    return NextResponse.next({ request });
  }

  // A sign-in code, token_hash, or OAuth error that landed somewhere other than
  // /auth/confirm (Supabase falls back to the Site URL when a redirect isn't
  // allow-listed): forward every auth param cleanly instead of dropping them.
  const hasCode = Boolean(searchParams.get("code"));
  const hasTokenHash = Boolean(searchParams.get("token_hash") && searchParams.get("type"));
  const hasOAuthError = Boolean(searchParams.get("error") && (searchParams.get("error_code") || searchParams.get("error_description")));
  if (hasCode || hasTokenHash || hasOAuthError) {
    const url = request.nextUrl.clone();
    url.pathname = "/auth/confirm";
    url.search = "";
    for (const key of AUTH_CALLBACK_PARAMS) {
      const val = searchParams.get(key);
      if (val) url.searchParams.set(key, val);
    }
    if (hasCode && !url.searchParams.has("next")) {
      url.searchParams.set("next", "/welcome");
    }
    return NextResponse.redirect(url);
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet, headers) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
          Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
        },
      },
    },
  );

  // Do not run code between createServerClient and getClaims().
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims);

  const redirectTo = (path: string) => {
    const url = request.nextUrl.clone();
    url.pathname = path;
    url.search = "";
    if (path === "/login") url.searchParams.set("next", pathname);
    const redirect = NextResponse.redirect(url);
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    return redirect;
  };

  if (!signedIn && PROTECTED_PREFIXES.some((p) => pathname.startsWith(p))) {
    return redirectTo("/login");
  }
  if (signedIn && AUTH_PAGES.includes(pathname)) {
    return redirectTo("/dashboard");
  }

  return response;
}
