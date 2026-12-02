"use server";

import { z } from "zod";
import {
  cleanProviderModel,
  isLlmProviderId,
  LLM_PROVIDERS,
  looksLikeProviderKey,
  type LlmProviderId,
} from "@/lib/ai-providers";
import { isEncryptionConfigured } from "@/lib/crypto";
import { requireUser } from "@/lib/dal";
import { groqClient } from "@/lib/groq";
import { getKeyInfo, removeKey, storeKey, updateStoredKeyModel, type KeyInfo } from "@/lib/groq-keys";
import { SITE } from "@/lib/site";
import { createClient } from "@/lib/supabase/server";

const SessionId = z.uuid().nullable();

export type SaveKeyResult = { ok: true; info: KeyInfo } | { ok: false; error: string };

async function verifyProviderKey(provider: LlmProviderId, key: string): Promise<string | null> {
  const info = LLM_PROVIDERS[provider];
  if (provider === "groq") {
    try {
      await groqClient(key).models.list();
      return null;
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 401 || status === 403) return `Groq rejected this key. Copy it again from ${info.keyUrlLabel}.`;
      return "Couldn't reach Groq to check the key. Try again.";
    }
  }

  if (provider === "openrouter") {
    try {
      const res = await fetch(`${info.baseUrl}/auth/key`, {
        headers: {
          Authorization: `Bearer ${key}`,
          "HTTP-Referer": SITE.url,
          "X-Title": "Confu",
        },
        signal: AbortSignal.timeout(10_000),
      });
      if (res.status === 401 || res.status === 403) {
        return `OpenRouter rejected this key. Copy it again from ${info.keyUrlLabel}.`;
      }
      if (!res.ok) return "Couldn't verify the key with OpenRouter. Try again.";
      return null;
    } catch {
      return "Couldn't reach OpenRouter to check the key. Try again.";
    }
  }

  // OpenCode Zen: verify against /zen/v1/models with Bearer auth.
  try {
    const res = await fetch(`${info.baseUrl}/models`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      return `OpenCode rejected this key. Copy it again from ${info.keyUrlLabel}.`;
    }
    if (!res.ok) return "Couldn't verify the key with OpenCode. Try again.";
    return null;
  } catch {
    return "Couldn't reach OpenCode to check the key. Try again.";
  }
}

// Verify an API key with the selected LLM provider (Groq, OpenRouter, or OpenCode),
// then store it encrypted as the account default (sessionId = null) or for one session.
export async function saveApiKey(
  rawKey: string,
  sessionId: string | null,
  rawProvider: LlmProviderId = "groq",
  rawModel?: string | null,
): Promise<SaveKeyResult> {
  const user = await requireUser();
  const provider: LlmProviderId = isLlmProviderId(rawProvider) ? rawProvider : "groq";
  const info = LLM_PROVIDERS[provider];
  const key = String(rawKey ?? "").trim();
  const model = provider === "groq" ? null : cleanProviderModel(rawModel);

  if (!SessionId.safeParse(sessionId).success) return { ok: false, error: "Invalid session." };
  if (!looksLikeProviderKey(provider, key)) {
    return { ok: false, error: `That doesn't look like a ${info.name} API key (${info.keyHint}).` };
  }
  if (!isEncryptionConfigured()) return { ok: false, error: "Key storage isn't configured on the server yet (KEY_ENCRYPTION_SECRET)." };

  const verifyError = await verifyProviderKey(provider, key);
  if (verifyError) return { ok: false, error: verifyError };

  const supabase = await createClient();
  try {
    await storeKey(supabase, user.id, sessionId, key, provider, model);
  } catch {
    return { ok: false, error: "Couldn't save the key. Try again." };
  }
  const saved = await getKeyInfo(supabase, user.id, sessionId);
  return saved ? { ok: true, info: saved } : { ok: false, error: "Couldn't save the key. Try again." };
}

// Backwards-compatible alias.
export async function saveGroqKey(rawKey: string, sessionId: string | null): Promise<SaveKeyResult> {
  return saveApiKey(rawKey, sessionId, "groq", null);
}

// Update the preferred model on a saved OpenRouter or OpenCode key without re-entering the key.
export async function updateApiKeyModel(sessionId: string | null, rawModel: string | null): Promise<SaveKeyResult> {
  const user = await requireUser();
  if (!SessionId.safeParse(sessionId).success) return { ok: false, error: "Invalid session." };
  const model = rawModel?.trim() ? cleanProviderModel(rawModel) : null;
  if (rawModel?.trim() && !model) return { ok: false, error: "That doesn't look like a valid model ID." };

  const supabase = await createClient();
  try {
    const info = await updateStoredKeyModel(supabase, user.id, sessionId, model);
    return info ? { ok: true, info } : { ok: false, error: "No saved key found to update." };
  } catch {
    return { ok: false, error: "Couldn't save the model. Try again." };
  }
}

// Remove a stored key. Returns what the session falls back to (if anything).
export async function deleteGroqKey(sessionId: string | null): Promise<KeyInfo | null> {
  const user = await requireUser();
  if (!SessionId.safeParse(sessionId).success) return null;
  const supabase = await createClient();
  await removeKey(supabase, user.id, sessionId);
  return getKeyInfo(supabase, user.id, sessionId);
}
