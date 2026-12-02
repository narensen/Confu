import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cleanProviderModel, isLlmProviderId, type LlmProviderId } from "@/lib/ai-providers";
import { seal, unseal } from "@/lib/crypto";

// What the UI may know about a stored key: never the key itself.
// `id` identifies this exact key (replacing a key creates a new id), which is
// what usage is tracked against.
export type KeyInfo = {
  id: string;
  source: "session" | "account";
  last4: string;
  provider: LlmProviderId;
  model: string | null;
};

type Row = { id: string; session_id: string | null; ciphertext: string; iv: string; auth_tag: string; last4: string };
type DecodedSecret = { provider: LlmProviderId; key: string; model: string | null };

function encodeSecret(provider: LlmProviderId, key: string, model: string | null): string {
  const cleanModel = cleanProviderModel(model);
  return JSON.stringify({ v: 1, provider, key, ...(cleanModel ? { model: cleanModel } : {}) });
}

function decodeSecret(raw: string): DecodedSecret {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { v?: number; provider?: unknown; key?: unknown; model?: unknown };
      if (isLlmProviderId(parsed.provider) && typeof parsed.key === "string" && parsed.key.trim()) {
        return {
          provider: parsed.provider,
          key: parsed.key.trim(),
          model: cleanProviderModel(typeof parsed.model === "string" ? parsed.model : null),
        };
      }
    } catch {
      // Fall through to legacy plain-string Groq key.
    }
  }
  return { provider: "groq", key: trimmed, model: null };
}

// The session's own key wins over the account key.
async function findRow(supabase: SupabaseClient, userId: string, sessionId: string | null): Promise<Row | null> {
  const { data } = await supabase
    .from("groq_keys")
    .select("id, session_id, ciphertext, iv, auth_tag, last4")
    .eq("user_id", userId)
    .or(sessionId ? `session_id.is.null,session_id.eq.${sessionId}` : "session_id.is.null");
  const rows = (data ?? []) as Row[];
  return rows.find((r) => r.session_id && r.session_id === sessionId) ?? rows.find((r) => !r.session_id) ?? null;
}

export async function getKeyInfo(supabase: SupabaseClient, userId: string, sessionId: string | null): Promise<KeyInfo | null> {
  const row = await findRow(supabase, userId, sessionId);
  if (!row) return null;
  let provider: LlmProviderId = "groq";
  let model: string | null = null;
  try {
    const decoded = decodeSecret(unseal(row, userId));
    provider = decoded.provider;
    model = decoded.model;
  } catch {
    return null;
  }
  return { id: row.id, source: row.session_id ? "session" : "account", last4: row.last4, provider, model };
}

export async function listSessionKeyInfos(
  supabase: SupabaseClient,
  userId: string,
): Promise<{ id: string; sessionId: string; last4: string; title: string; provider: LlmProviderId; model: string | null }[]> {
  const { data } = await supabase
    .from("groq_keys")
    .select("id, session_id, ciphertext, iv, auth_tag, last4, study_sessions(title)")
    .eq("user_id", userId)
    .not("session_id", "is", null);

  type OverrideRow = Row & { study_sessions: { title: string } | null };
  const rows = (data ?? []) as unknown as OverrideRow[];
  const out: { id: string; sessionId: string; last4: string; title: string; provider: LlmProviderId; model: string | null }[] = [];
  for (const r of rows) {
    if (!r.session_id) continue;
    let provider: LlmProviderId = "groq";
    let model: string | null = null;
    try {
      const decoded = decodeSecret(unseal(r, userId));
      provider = decoded.provider;
      model = decoded.model;
    } catch {
      continue;
    }
    out.push({
      id: r.id,
      sessionId: r.session_id,
      last4: r.last4,
      title: r.study_sessions?.title ?? "Untitled session",
      provider,
      model,
    });
  }
  return out;
}

export async function loadKey(
  supabase: SupabaseClient,
  userId: string,
  sessionId: string | null,
): Promise<{ id: string; key: string; source: KeyInfo["source"]; provider: LlmProviderId; model: string | null } | null> {
  const row = await findRow(supabase, userId, sessionId);
  if (!row) return null;
  try {
    const decoded = decodeSecret(unseal(row, userId));
    return {
      id: row.id,
      key: decoded.key,
      source: row.session_id ? "session" : "account",
      provider: decoded.provider,
      model: decoded.model,
    };
  } catch {
    // Wrong or rotated encryption secret: treat as missing so the user re-enters it.
    return null;
  }
}

export async function storeKey(
  supabase: SupabaseClient,
  userId: string,
  sessionId: string | null,
  key: string,
  provider: LlmProviderId = "groq",
  model: string | null = null,
) {
  await removeKey(supabase, userId, sessionId);
  const { error } = await supabase.from("groq_keys").insert({
    user_id: userId,
    session_id: sessionId,
    ...seal(encodeSecret(provider, key, model), userId),
    last4: key.slice(-4),
  });
  if (error) throw new Error(error.message);
}

export async function updateStoredKeyModel(
  supabase: SupabaseClient,
  userId: string,
  sessionId: string | null,
  model: string | null,
): Promise<KeyInfo | null> {
  const query = supabase
    .from("groq_keys")
    .select("id, session_id, ciphertext, iv, auth_tag, last4")
    .eq("user_id", userId);
  const { data } = await (sessionId ? query.eq("session_id", sessionId) : query.is("session_id", null)).maybeSingle();
  if (!data) return null;
  const row = data as Row;
  let decoded: DecodedSecret;
  try {
    decoded = decodeSecret(unseal(row, userId));
  } catch {
    return null;
  }
  const cleanModel = cleanProviderModel(model);
  const { error } = await supabase
    .from("groq_keys")
    .update(seal(encodeSecret(decoded.provider, decoded.key, cleanModel), userId))
    .eq("id", row.id);
  if (error) throw new Error(error.message);
  return {
    id: row.id,
    source: row.session_id ? "session" : "account",
    last4: row.last4,
    provider: decoded.provider,
    model: cleanModel,
  };
}

export async function removeKey(supabase: SupabaseClient, userId: string, sessionId: string | null) {
  const query = supabase.from("groq_keys").delete().eq("user_id", userId);
  await (sessionId ? query.eq("session_id", sessionId) : query.is("session_id", null));
}
