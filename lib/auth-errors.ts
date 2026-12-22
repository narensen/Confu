// Supabase auth errors, in plain words. Matched on the error code first, then
// on the message (older endpoints only send a message).

type AuthLikeError = { code?: string; message?: string; status?: number } | null | undefined;

export type FriendlyError = { error: string; action?: "resend" | "reset" | "signin" | "signup" };

export function isPkceVerifierError(err: AuthLikeError): boolean {
  const code = err?.code ?? "";
  const msg = (err?.message ?? "").toLowerCase();
  return (
    code === "bad_code_verifier" ||
    code === "pkce_code_verifier_not_found" ||
    code === "flow_state_not_found" ||
    code === "flow_state_expired" ||
    msg.includes("code verifier") ||
    msg.includes("code challenge") ||
    msg.includes("flow state")
  );
}

export function friendlyAuthError(err: AuthLikeError, context: "signin" | "signup" | "reset" | "update" | "link" | "oauth" = "signin"): FriendlyError {
  const code = err?.code ?? "";
  const msg = (err?.message ?? "").toLowerCase();
  const has = (...words: string[]) => words.some((w) => msg.includes(w));

  if (code === "invalid_credentials" || has("invalid login credentials"))
    return {
      error: "That email and password don't match. If you originally used Google, click Sign in with Google above — otherwise check for typos or reset your password.",
      action: "reset",
    };
  if (code === "email_not_confirmed" || has("email not confirmed"))
    return { error: "You haven't confirmed your email yet. Check your inbox (and Spam) for the link, or send it again.", action: "resend" };
  if (
    code === "user_already_exists" ||
    code === "email_exists" ||
    code === "identity_already_exists" ||
    code === "email_conflict_identity_not_deletable" ||
    code === "manual_linking_disabled" ||
    code === "provider_email_needs_verification" ||
    has("already registered", "already been registered", "identity already", "already linked")
  )
    return {
      error: "There's already an account with this email. Sign in with your original method (Google or email & password), or reset your password.",
      action: "signin",
    };
  if (code === "access_denied" || has("access_denied", "user cancelled", "canceled"))
    return { error: "Google sign-in was cancelled. Click Sign in with Google whenever you're ready to try again.", action: "signin" };
  if (code === "bad_oauth_state" || code === "bad_oauth_callback" || has("oauth state", "oauth callback"))
    return { error: "That Google sign-in session expired or was interrupted. Click Sign in with Google to try again.", action: "signin" };
  if (has("database error saving new user"))
    return {
      error: "We couldn't finish signing you in — there may already be an account with this email. Try signing in with email and password, or try Google again.",
      action: "signin",
    };
  if (code === "captcha_failed" || has("captcha"))
    return { error: "We couldn't verify you're human. Complete the check below and try again." };
  if (code === "over_email_send_rate_limit" || has("email rate limit", "for security purposes, you can only request this"))
    return { error: "We've just sent you an email. Wait a minute before asking for another." };
  if (code === "over_request_rate_limit" || err?.status === 429 || has("rate limit", "too many requests"))
    return { error: "Too many attempts. Wait a minute, then try again." };
  if (code === "weak_password" || has("password should", "weak password"))
    return { error: "Choose a stronger password: at least 8 characters, mixing letters and numbers." };
  if (code === "same_password" || has("should be different from the old"))
    return { error: "That's your current password. Choose a new one." };
  if (code === "email_address_invalid" || has("invalid email", "unable to validate email"))
    return { error: "That email address doesn't look right. Check it and try again." };
  if (code === "signup_disabled" || has("signups not allowed"))
    return { error: "New sign-ups are paused right now. Please try again later." };
  if (code === "otp_expired" || has("expired", "invalid or has expired"))
    return context === "link" || context === "oauth"
      ? { error: "That link has expired or was already used. Sign in, or ask for a new link.", action: "signin" }
      : { error: "That code has expired. Ask for a new one." };
  // PKCE: separate copy for Google OAuth vs email confirmation/reset links.
  if (isPkceVerifierError(err)) {
    if (context === "oauth") {
      return {
        error: "Google sign-in couldn't finish because the sign-in session expired or clashed with another login attempt. Click Sign in with Google to try again.",
        action: "signin",
      };
    }
    return {
      error: "That link opened in a different browser from the one you started in (email apps often do this). If you were confirming your email, it's done: just sign in. Otherwise, start again here.",
      action: "signin",
    };
  }
  if (has("fetch failed", "network"))
    return { error: "We couldn't reach the server. Check your connection and try again." };
  if (context === "oauth") return { error: "Google sign-in couldn't finish. Click Sign in with Google to try again, or sign in with email.", action: "signin" };
  if (context === "link") return { error: "That link didn't work. Sign in, or ask for a new link.", action: "signin" };
  return { error: err?.message || "Something went wrong. Please try again." };
}
