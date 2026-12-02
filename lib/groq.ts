import "server-only";
import Groq from "groq-sdk";
import { cleanProviderModel, LLM_PROVIDERS, type LlmProviderId } from "@/lib/ai-providers";
import { SITE } from "@/lib/site";
import { stripReasoning } from "@/lib/visible-text";

export type { Groq };
export { stripReasoning };

// The server's own key, used only for admin accounts. Prefer the server-only
// GROQ_API_KEY; NEXT_PUBLIC_GROQ_API_KEY is accepted as a fallback but is only
// ever read here, on the server.
export const SERVER_GROQ_KEY = process.env.GROQ_API_KEY ?? process.env.NEXT_PUBLIC_GROQ_API_KEY;

// `fetchImpl` lets a usage meter observe every request (see lib/usage.ts).
export function groqClient(apiKey: string, fetchImpl?: typeof fetch) {
  return new Groq({ apiKey, maxRetries: 1, ...(fetchImpl ? { fetch: fetchImpl } : {}) });
}

export const MODELS = {
  // Tutor answers and plan generation.
  chat: process.env.GROQ_CHAT_MODEL ?? "openai/gpt-oss-120b",
  // Cheap background work: updating learner memory.
  fast: process.env.GROQ_FAST_MODEL ?? "openai/gpt-oss-20b",
  // Vision-language model for figures, tables and equations.
  vision: process.env.GROQ_VISION_MODEL ?? "qwen/qwen3.8-27b",
};

function mapModelForProvider(provider: Exclude<LlmProviderId, "groq">, requested: string, override: string | null): string {
  const envChat = provider === "openrouter" ? process.env.OPENROUTER_CHAT_MODEL : process.env.OPENCODE_CHAT_MODEL;
  const envFast = provider === "openrouter" ? process.env.OPENROUTER_FAST_MODEL : process.env.OPENCODE_FAST_MODEL;
  const envVision = provider === "openrouter" ? process.env.OPENROUTER_VISION_MODEL : process.env.OPENCODE_VISION_MODEL;
  const defaults = LLM_PROVIDERS[provider].defaultModels;

  let chosen: string;
  if (requested === MODELS.vision) {
    chosen = envVision ?? (provider === "opencode" ? override ?? defaults.vision : defaults.vision);
  } else if (requested === MODELS.fast) {
    chosen = envFast ?? (provider === "opencode" ? override ?? defaults.fast : defaults.fast);
  } else if (requested === MODELS.chat || !requested) {
    chosen = override ?? envChat ?? defaults.chat;
  } else {
    chosen = override ?? requested;
  }

  // OpenCode Zen's /zen/v1/chat/completions endpoint expects the bare model ID (without "opencode/").
  if (provider === "opencode" && chosen.startsWith("opencode/")) {
    return chosen.slice("opencode/".length);
  }
  return chosen;
}

// Create an OpenAI-compatible client (using Groq's SDK interface so all routes work
// unchanged) targeting Groq, OpenRouter, or OpenCode Zen.
export function providerClient(opts: {
  provider: LlmProviderId;
  apiKey: string;
  model?: string | null;
  fetchImpl?: typeof fetch;
}): Groq {
  if (opts.provider === "groq") return groqClient(opts.apiKey, opts.fetchImpl);

  const provider = opts.provider;
  const baseUrl = LLM_PROVIDERS[provider].baseUrl;
  const override = cleanProviderModel(opts.model);
  const innerFetch = opts.fetchImpl ?? fetch;

  const rewrittenFetch: typeof fetch = async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = rawUrl.replace(/^https?:\/\/[^/]+\/openai\/v1(?=\/|$)/, baseUrl);

    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (provider === "openrouter") {
      headers.set("HTTP-Referer", SITE.url);
      headers.set("X-Title", "Confu");
    }

    let body = init?.body;
    if (typeof body === "string" && /\/chat\/completions(?:\?|$)/.test(url)) {
      try {
        const parsed = JSON.parse(body) as Record<string, unknown>;
        parsed.model = mapModelForProvider(provider, String(parsed.model ?? ""), override);

        // Translate Groq-specific budget fields into standard OpenAI-compatible fields.
        if (typeof parsed.max_completion_tokens === "number" && parsed.max_tokens === undefined) {
          parsed.max_tokens = parsed.max_completion_tokens;
        }
        delete parsed.max_completion_tokens;
        delete parsed.reasoning_format;
        delete parsed.include_reasoning;
        delete parsed.reasoning_effort;

        // Ask OpenRouter to include token usage on streamed responses so Usage meters work.
        if (provider === "openrouter" && parsed.stream === true && parsed.stream_options === undefined) {
          parsed.stream_options = { include_usage: true };
        }
        body = JSON.stringify(parsed);
      } catch {
        // Leave non-JSON bodies untouched.
      }
    }

    return innerFetch(url, { ...init, headers, body });
  };

  return new Groq({ apiKey: opts.apiKey, maxRetries: 1, fetch: rewrittenFetch });
}

// Parse a JSON object out of a model reply, tolerating code fences and a
// scratchpad that leaked into the text.
export function parseJsonObject(text: string): unknown {
  const cleaned = stripReasoning(text).trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("Model did not return JSON");
  return JSON.parse(cleaned.slice(start, end + 1));
}

// Reasoning tokens count toward max_completion_tokens and toward the bill.
// gpt-oss cannot turn reasoning off; "low" is its shortest setting, and
// include_reasoning false keeps the scratchpad out of the reply (it must not
// be combined with reasoning_format, which gpt-oss does not support).
// Qwen can be told "none", which spends no reasoning tokens at all. "hidden"
// is a backstop so a scratchpad cannot land in a page transcript.
export function modelBudget(model: string, maxTokens: number, effort: "low" | "medium" = "low") {
  if (/qwen/i.test(model)) {
    return {
      max_completion_tokens: maxTokens,
      reasoning_effort: "none" as const,
      reasoning_format: "hidden" as const,
    };
  }
  return {
    max_completion_tokens: maxTokens,
    reasoning_effort: effort,
    include_reasoning: false as const,
  };
}
