import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { KEY_ERRORS } from "@/lib/ai-key";
import { groqClient, type Groq } from "@/lib/groq";
import { loadKey } from "@/lib/groq-keys";
import { poolFetch, poolSize } from "@/lib/groq-pool";
import { isHosted, isOwner, type Role } from "@/lib/plans";
import { createMeter, type Feature, type KeyRef, type Meter } from "@/lib/usage";
import { logError } from "@/lib/log";

// Usage on the server's key pool (Pro and the owner) is recorded under this ref.
export const POOL_KEY_REF: KeyRef = "pro";

export const userKeyRef = (keyId: string): KeyRef => `key:${keyId}`;

// Pro is a live subscription (role) or a paid period that hasn't run out
// (pro_until). It means nothing on a server without keys, so there it's Free.
export async function getRole(supabase: SupabaseClient, userId: string): Promise<Role> {
  const full = await supabase.from("profiles").select("role, pro_until").eq("id", userId).maybeSingle();
  // Before migration 0042 there's no pro_until.
  const { data } = full.error ? await supabase.from("profiles").select("role").eq("id", userId).maybeSingle() : full;
  const row = data as { role?: string | null; pro_until?: string | null } | null;
  if (row?.role === "admin") return "admin";
  const paid = row?.role === "pro" || (row?.pro_until ? Date.parse(row.pro_until) > Date.now() : false);
  return paid && poolSize() > 0 ? "pro" : null;
}

export const proDailyTokens = () => Number(process.env.PRO_DAILY_TOKENS) || 200_000;

// Tokens this account used on the server's keys in the last 24 hours.
export async function poolUsedLast24h(supabase: SupabaseClient, userId: string): Promise<number> {
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { data } = await supabase
    .from("ai_usage")
    .select("total_tokens")
    .eq("user_id", userId)
    .eq("key_ref", POOL_KEY_REF)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(20_000);
  return ((data ?? []) as { total_tokens: number }[]).reduce((s, r) => s + r.total_tokens, 0);
}

// Whether this account has an AI to run on: the server's keys or a saved one.
export async function hasOwnAccess(supabase: SupabaseClient, userId: string, sessionId: string | null) {
  if (isHosted(await getRole(supabase, userId))) return poolSize() > 0;
  return Boolean(await loadKey(supabase, userId, sessionId));
}

// Decide which Groq key(s) a request runs on.
//   owner    -> the server's key pool
//   pro      -> the pool, up to the daily allowance; then their own key if they saved one
//   everyone -> their own key: the session's if set, else their account key
// The returned meter records usage (and, for own keys, Groq's limits);
// call meter.flush() once the route's AI work is done.
export async function resolveGroq(
  supabase: SupabaseClient,
  userId: string,
  sessionId: string | null,
  feature: Feature,
): Promise<{ groq: Groq; meter: Meter } | { error: Response }> {
  const role = await getRole(supabase, userId);
  const spent = role === "pro" && (await poolUsedLast24h(supabase, userId)) >= proDailyTokens();
  if (isOwner(role) || (role === "pro" && !spent)) {
    if (!poolSize()) return { error: Response.json({ error: "The server's GROQ_API_KEYS aren't configured." }, { status: 500 }) };
    const meter = createMeter(supabase, { userId, sessionId, keyRef: POOL_KEY_REF, feature, baseFetch: poolFetch, trackQuota: false });
    // The pool sets the real key per request; the SDK just needs a placeholder.
    return { groq: groqClient("gsk_pool", meter.fetch), meter };
  }

  const found = await loadKey(supabase, userId, sessionId);
  if (!found && spent) {
    return {
      error: Response.json(
        { error: "You've used today's Pro allowance. It frees up gradually over the next hours; the free local AI (under Tutors) keeps working meanwhile.", code: "PRO_DAILY_LIMIT" },
        { status: 429 },
      ),
    };
  }
  if (!found) {
    return {
      error: Response.json({ error: "Add your Groq API key to use the tutor. It's free at console.groq.com.", code: KEY_ERRORS.required }, { status: 428 }),
    };
  }
  const meter = createMeter(supabase, { userId, sessionId, keyRef: userKeyRef(found.id), feature });
  return { groq: groqClient(found.key, meter.fetch), meter };
}

// Turn a Groq SDK failure into a response the client understands. A rejected
// key is reported distinctly so the client can ask for a new one.
export function groqErrorResponse(err: unknown, fallback: string): Response {
  const status = (err as { status?: number })?.status;
  const message = String((err as { message?: string })?.message ?? "");
  if (/type.?:?\s*"?pool|Confu's keys|server Groq keys/i.test(message)) {
    return Response.json({ error: "The server's Groq keys are at capacity right now. Try again in a minute." }, { status: 503 });
  }
  if (status === 401 || status === 403) {
    return Response.json({ error: "Groq rejected your saved API key. Replace it in Settings or below.", code: KEY_ERRORS.invalid }, { status: 401 });
  }
  if (status === 429) {
    if (/tokens per day|TPD/i.test(message)) {
      return Response.json(
        { error: "This Groq key has used its daily token allowance. It frees up gradually over the next hours; see Settings → Usage.", code: "GROQ_DAILY_LIMIT" },
        { status: 429 },
      );
    }
    return Response.json({ error: "Groq's per-minute limit was reached. Wait a minute and try again." }, { status: 429 });
  }
  logError(fallback, err);
  return Response.json({ error: fallback }, { status: 502 });
}
