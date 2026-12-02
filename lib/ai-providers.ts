// Cloud LLM providers a student can bring via API key (shared by client and server).
// Nothing secret lives here: names, links, key checks, and default/suggested models.

export type LlmProviderId = "groq" | "openrouter" | "opencode";

export type ProviderModelOption = { id: string; name: string };

export type LlmProviderInfo = {
  id: LlmProviderId;
  name: string;
  blurb: string;
  baseUrl: string;
  keyUrl: string;
  keyUrlLabel: string;
  keyPlaceholder: string;
  keyHint: string;
  defaultModels: { chat: string; fast: string; vision: string };
  suggestedModels: ProviderModelOption[];
};

export const LLM_PROVIDER_IDS: readonly LlmProviderId[] = ["groq", "openrouter", "opencode"] as const;

export const LLM_PROVIDERS: Record<LlmProviderId, LlmProviderInfo> = {
  groq: {
    id: "groq",
    name: "Groq",
    blurb: "Fast open models with a generous free tier.",
    baseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    keyUrlLabel: "console.groq.com/keys",
    keyPlaceholder: "gsk_…",
    keyHint: "Starts with gsk_",
    defaultModels: {
      chat: "openai/gpt-oss-120b",
      fast: "openai/gpt-oss-20b",
      vision: "qwen/qwen3.8-27b",
    },
    suggestedModels: [],
  },
  openrouter: {
    id: "openrouter",
    name: "OpenRouter",
    blurb: "Hundreds of models (Claude, GPT, Gemini, DeepSeek) with one key and optional :online web search.",
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/settings/keys",
    keyUrlLabel: "openrouter.ai/settings/keys",
    keyPlaceholder: "sk-or-v1-…",
    keyHint: "Starts with sk-or-",
    defaultModels: {
      chat: "openrouter/auto",
      fast: "google/gemini-2.5-flash-lite",
      vision: "google/gemini-2.5-flash",
    },
    suggestedModels: [
      { id: "openrouter/auto", name: "Auto Router (default)" },
      { id: "openrouter/auto:online", name: "Auto Router (Web Search)" },
      { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
      { id: "openai/gpt-5-mini", name: "GPT-5 Mini" },
      { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash" },
      { id: "deepseek/deepseek-chat-v3-0324", name: "DeepSeek V3" },
    ],
  },
  opencode: {
    id: "opencode",
    name: "OpenCode",
    blurb: "OpenCode Zen — curated fast models, including free options.",
    baseUrl: "https://opencode.ai/zen/v1",
    keyUrl: "https://opencode.ai/auth",
    keyUrlLabel: "opencode.ai/auth",
    keyPlaceholder: "sk-…",
    keyHint: "Your OpenCode Zen API key",
    defaultModels: {
      chat: "big-pickle",
      fast: "big-pickle",
      vision: "big-pickle",
    },
    suggestedModels: [
      { id: "big-pickle", name: "Big Pickle (default)" },
      { id: "glm-4.7-free", name: "GLM 4.7 Free" },
      { id: "kimi-k2.5-free", name: "Kimi K2.5 Free" },
      { id: "claude-sonnet-4-5", name: "Claude Sonnet 4.5" },
      { id: "gpt-5-nano", name: "GPT-5 Nano" },
    ],
  },
};

export function isLlmProviderId(v: unknown): v is LlmProviderId {
  return v === "groq" || v === "openrouter" || v === "opencode";
}

export function looksLikeProviderKey(provider: LlmProviderId, raw: string): boolean {
  const key = raw.trim();
  if (provider === "groq") return /^gsk_[A-Za-z0-9]{20,}$/.test(key);
  if (provider === "openrouter") return /^sk-or-[A-Za-z0-9_-]{16,}$/.test(key);
  return key.length >= 16 && !/\s/.test(key);
}

export function cleanProviderModel(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  return /^[A-Za-z0-9@][A-Za-z0-9._:/@+-]{0,160}$/.test(s) && !s.includes("..") ? s : null;
}

export function providerKeyMask(provider: LlmProviderId, last4: string): string {
  if (provider === "groq") return `gsk_••••••••${last4}`;
  if (provider === "openrouter") return `sk-or-••••••••${last4}`;
  return `••••••••${last4}`;
}
