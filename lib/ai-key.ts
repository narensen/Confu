import { looksLikeProviderKey } from "@/lib/ai-providers";

// Shared between client and server.
export const KEY_ERRORS = {
  required: "GROQ_KEY_REQUIRED",
  invalid: "GROQ_KEY_INVALID",
} as const;

export function looksLikeGroqKey(key: string) {
  return looksLikeProviderKey("groq", key);
}
