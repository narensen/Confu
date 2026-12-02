"use client";

import { useState, useTransition } from "react";
import { saveApiKey } from "@/app/(app)/settings/actions";
import { buttonClass, inputClass } from "@/components/ui";
import {
  LLM_PROVIDER_IDS,
  LLM_PROVIDERS,
  looksLikeProviderKey,
  type LlmProviderId,
} from "@/lib/ai-providers";
import type { KeyInfo } from "@/lib/groq-keys";

// Pick provider (Groq, OpenRouter, or OpenCode) → paste key → verify → store encrypted.
// `sessionId` null saves the account key; with `allowScopeChoice` the user picks account vs this session.
export function GroqKeyForm({
  sessionId,
  initialProvider = "groq",
  allowScopeChoice = false,
  submitLabel,
  onSaved,
}: {
  sessionId: string | null;
  initialProvider?: LlmProviderId;
  allowScopeChoice?: boolean;
  submitLabel?: string;
  onSaved: (info: KeyInfo) => void;
}) {
  const [provider, setProvider] = useState<LlmProviderId>(initialProvider);
  const [key, setKey] = useState("");
  const [model, setModel] = useState("");
  const [show, setShow] = useState(false);
  const [scope, setScope] = useState<"account" | "session">("account");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const info = LLM_PROVIDERS[provider];

  function selectProvider(next: LlmProviderId) {
    setProvider(next);
    setModel("");
    setError(null);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = key.trim();
    if (!looksLikeProviderKey(provider, value)) {
      return setError(`That doesn't look like a ${info.name} API key (${info.keyHint}).`);
    }
    setError(null);
    const target = allowScopeChoice && scope === "account" ? null : sessionId;
    start(async () => {
      const res = await saveApiKey(value, target, provider, provider === "groq" ? null : model.trim() || null);
      if (res.ok) {
        setKey("");
        onSaved(res.info);
      } else {
        setError(res.error);
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      {/* Provider selector */}
      <div>
        <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-line bg-paper p-1" role="radiogroup" aria-label="LLM provider">
          {LLM_PROVIDER_IDS.map((id) => {
            const p = LLM_PROVIDERS[id];
            const active = provider === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => selectProvider(id)}
                className={`rounded-md px-2 py-1.5 text-xs font-medium transition ${
                  active ? "bg-ink text-on-ink shadow-hard-sm" : "text-muted hover:text-ink"
                }`}
              >
                {p.name}
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          {info.blurb}{" "}
          <a href={info.keyUrl} target="_blank" rel="noreferrer" className="font-medium text-ink underline underline-offset-2">
            Get a key at {info.keyUrlLabel}
          </a>
        </p>
      </div>

      {/* Key input */}
      <div className="relative">
        <input
          type={show ? "text" : "password"}
          autoComplete="off"
          spellCheck={false}
          aria-label={`${info.name} API key`}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={info.keyPlaceholder}
          className={`${inputClass} pr-16 font-mono`}
        />
        <button
          type="button"
          onClick={() => setShow((v) => !v)}
          className="absolute inset-y-0 right-2 my-auto h-7 rounded px-2 text-xs text-muted hover:text-ink"
        >
          {show ? "Hide" : "Show"}
        </button>
      </div>

      {/* Optional model selector for OpenRouter & OpenCode */}
      {info.suggestedModels.length > 0 && (
        <div className="space-y-1.5">
          <label className="block text-xs font-medium text-muted">
            Model <span className="font-normal">(optional — defaults to {info.defaultModels.chat})</span>
          </label>
          <div className="flex flex-wrap gap-1">
            {info.suggestedModels.map((opt) => {
              const selected = model === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setModel(selected ? "" : opt.id)}
                  className={`rounded-md border px-2 py-0.5 text-xs transition ${
                    selected
                      ? "border-ink bg-ink text-on-ink"
                      : "border-line bg-paper text-muted hover:border-ink/40 hover:text-ink"
                  }`}
                >
                  {opt.name}
                </button>
              );
            })}
          </div>
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder={`Custom model ID (e.g. ${info.defaultModels.chat})`}
            aria-label={`${info.name} model ID`}
            className={`${inputClass} py-1.5 font-mono text-xs`}
          />
        </div>
      )}

      {allowScopeChoice && sessionId && (
        <fieldset className="space-y-1.5 text-sm">
          {(
            [
              ["account", "Save to my account", "Used in all your sessions."],
              ["session", "Only this session", "Overrides your account key here."],
            ] as const
          ).map(([value, label, hint]) => (
            <label key={value} className="flex cursor-pointer items-start gap-2.5">
              <input type="radio" name="scope" checked={scope === value} onChange={() => setScope(value)} className="mt-1 accent-[var(--ink)]" />
              <span>
                <span className="font-medium">{label}</span> <span className="text-muted">— {hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}

      {error && <p className="animate-pop rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">{error}</p>}

      <button className={`${buttonClass} w-full py-2.5`} disabled={pending || !key.trim()}>
        {pending ? `Checking with ${info.name}…` : (submitLabel ?? "Verify & save")}
      </button>
    </form>
  );
}
