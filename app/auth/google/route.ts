import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/safe-next";
import { SITE } from "@/lib/site";

function requestOrigin(request: NextRequest): string {
  const proto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(/:$/, "");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? request.nextUrl.host;
  return `${proto}://${host}`;
}

// Server-initiated Google OAuth start.
// Runs on the server so the PKCE code verifier is written via HTTP Set-Cookie
// directly onto the redirect response (no browser document.cookie race, no
// stale verifier from an earlier email-signup or aborted sign-in, and a clean
// query-free /auth/confirm callback URL that always matches Supabase's allow-list).
export async function GET(request: NextRequest) {
  const origin = requestOrigin(request);
  const dest = safeNext(request.nextUrl.searchParams.get("next"));

  // Canonicalise www.<siteHost> -> <siteHost> before writing host-only PKCE cookies.
  try {
    const site = new URL(SITE.url);
    const reqUrl = new URL(origin);
    if (reqUrl.hostname.toLowerCase() === `www.${site.hostname.toLowerCase()}`) {
      const target = new URL("/auth/google", site.origin);
      target.searchParams.set("next", dest);
      return NextResponse.redirect(target);
    }
  } catch {}

  const pendingCookies: { name: string; value: string; options?: Record<string, unknown> }[] = [];

  // Clear any leftover PKCE verifier cookies from earlier email/OAuth attempts
  // before starting a fresh flow so the callback never reads a mismatched verifier.
  const staleVerifierNames = request.cookies
    .getAll()
    .map((c) => c.name)
    .filter((name) => name.includes("-code-verifier"));

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll().filter((c) => !c.name.includes("-code-verifier"));
        },
        setAll(cookiesToSet) {
          for (const c of cookiesToSet) pendingCookies.push(c);
        },
      },
    },
  );

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${origin}/auth/confirm`,
      queryParams: { prompt: "select_account" },
      skipBrowserRedirect: true,
    },
  });

  if (error || !data?.url) {
    const login = new URL("/login", origin);
    const msg = error?.message.includes("not enabled")
      ? "Google sign-in isn't switched on yet."
      : error?.message || "Couldn't start Google sign-in. Try again.";
    login.searchParams.set("error", msg);
    return NextResponse.redirect(login);
  }

  const res = NextResponse.redirect(data.url);
  const secure = origin.startsWith("https://");

  for (const name of staleVerifierNames) {
    if (!pendingCookies.some((c) => c.name === name)) {
      res.cookies.set(name, "", { path: "/", maxAge: 0, sameSite: "lax", secure });
    }
  }
  for (const { name, value, options } of pendingCookies) {
    res.cookies.set(name, value, options as Parameters<typeof res.cookies.set>[2]);
  }

  res.cookies.set("confu_next", encodeURIComponent(dest), {
    path: "/",
    maxAge: 600,
    sameSite: "lax",
    httpOnly: true,
    secure,
  });
  res.cookies.set("confu_auth_flow", "google", {
    path: "/",
    maxAge: 600,
    sameSite: "lax",
    httpOnly: true,
    secure,
  });

  return res;
}
