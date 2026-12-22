import { createServerClient } from "@supabase/ssr";
import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { friendlyAuthError, isPkceVerifierError } from "@/lib/auth-errors";
import { safeNext } from "@/lib/safe-next";

function decodeCookie(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

// Landing route for links in Supabase auth emails (confirm sign-up, reset
// password, magic link) and for OAuth/PKCE `code` redirects.
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const rawNext = searchParams.get("next");
  const authFlow = request.cookies.get("confu_auth_flow")?.value;
  const isOAuthFlow = authFlow === "google" || rawNext === "/welcome";
  const next = rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : isOAuthFlow ? "/welcome" : "/dashboard";

  // Collect every cookie Supabase writes and attach them directly onto the
  // outgoing redirect response so Set-Cookie headers are never dropped.
  const cookieJar = new Map(request.cookies.getAll().map((c) => [c.name, c.value]));
  const cookiesToApply: { name: string; value: string; options?: Record<string, unknown> }[] = [];
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return Array.from(cookieJar, ([name, value]) => ({ name, value }));
        },
        setAll(cookiesToSet) {
          for (const c of cookiesToSet) {
            cookiesToApply.push(c);
            if (c.value) cookieJar.set(c.name, c.value);
            else cookieJar.delete(c.name);
          }
        },
      },
    },
  );

  const finishRedirect = (url: URL, extra?: (res: NextResponse) => void) => {
    const res = NextResponse.redirect(url);
    for (const { name, value, options } of cookiesToApply) {
      res.cookies.set(name, value, options as Parameters<typeof res.cookies.set>[2]);
    }
    extra?.(res);
    return res;
  };

  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const code = searchParams.get("code");
  const flowId = searchParams.get("sb_flow_id") ?? undefined;
  const oauthError = searchParams.get("error");
  const oauthErrorCode = searchParams.get("error_code");
  const oauthErrorDesc = searchParams.get("error_description");

  let failure: { code?: string; message?: string } | null = null;

  if (oauthError || oauthErrorCode || oauthErrorDesc) {
    failure = {
      code: oauthErrorCode ?? oauthError ?? undefined,
      message: oauthErrorDesc ?? oauthError ?? "Sign-in failed",
    };
  } else if (tokenHash && type) {
    const res = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    failure = res.error;
  } else if (code) {
    let res = await supabase.auth.exchangeCodeForSession(code, flowId ? { flowId } : undefined);
    // If an explicit flowId missed its slot (e.g. rotated cookie), try the default verifier slot once.
    if (res.error && flowId && isPkceVerifierError(res.error)) {
      res = await supabase.auth.exchangeCodeForSession(code);
    }
    failure = res.error;
  } else {
    failure = { message: "Invalid or expired link" };
  }

  // A link tapped twice, or one that finished in another tab, fails here even
  // though they're signed in already: just carry on (unless resetting password).
  if (failure && next !== "/reset-password" && !oauthError && (await supabase.auth.getClaims()).data?.claims) {
    failure = null;
  }

  // Google OAuth PKCE hiccup (e.g. stale verifier overwritten by an earlier
  // email sign-up or concurrent tab): auto-retry Google sign-in cleanly ONCE
  // instead of stranding the user on a confusing "different browser" error.
  if (failure && isOAuthFlow && isPkceVerifierError(failure) && !request.cookies.get("confu_oauth_retry")?.value) {
    const retryUrl = request.nextUrl.clone();
    retryUrl.pathname = "/auth/google";
    retryUrl.search = "";
    const savedDest = safeNext(decodeCookie(request.cookies.get("confu_next")?.value));
    retryUrl.searchParams.set("next", savedDest);
    return finishRedirect(retryUrl, (res) => {
      res.cookies.set("confu_oauth_retry", "1", {
        path: "/",
        maxAge: 60,
        sameSite: "lax",
        httpOnly: true,
        secure: request.nextUrl.protocol === "https:",
      });
    });
  }

  const error = failure ? friendlyAuthError(failure, isOAuthFlow ? "oauth" : "link").error : null;

  const url = request.nextUrl.clone();
  url.search = "";
  if (error) {
    url.pathname = "/login";
    url.searchParams.set("error", error);
    return finishRedirect(url, (res) => {
      res.cookies.delete("confu_auth_flow");
      res.cookies.delete("confu_oauth_retry");
    });
  }

  url.pathname = next;
  // Returning Google users (including people who already signed up with email
  // & password before linking Google) have answered the sign-up questions:
  // skip /welcome and go straight on, so they never see it flash past.
  if (next === "/welcome") {
    const { data: auth } = await supabase.auth.getClaims();
    const userId = auth?.claims?.sub;
    const { data } = userId ? await supabase.from("profiles").select("*").eq("id", userId).maybeSingle() : { data: null };
    const answered = !data || (data as { occupation?: string | null }).occupation != null;
    if (answered) {
      url.pathname = safeNext(decodeCookie(request.cookies.get("confu_next")?.value));
      return finishRedirect(url, (res) => {
        res.cookies.delete("confu_next");
        res.cookies.delete("confu_auth_flow");
        res.cookies.delete("confu_oauth_retry");
      });
    }
  }

  return finishRedirect(url, (res) => {
    res.cookies.delete("confu_auth_flow");
    res.cookies.delete("confu_oauth_retry");
  });
}
