"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { deleteGroqKey, updateApiKeyModel } from "@/app/(app)/settings/actions";
import { ghostButtonClass, inputClass, Eyebrow } from "@/components/ui";
import { LLM_PROVIDERS, providerKeyMask, type LlmProviderId } from "@/lib/ai-providers";
import type { KeyInfo } from "@/lib/groq-keys";
import { GroqKeyForm } from "./GroqKeyForm";
import { ask, toast } from "@/components/dialogs";

type Override = { sessionId: string; title: string; last4: string; provider: LlmProviderId; model: string | null };

export function KeyManager({
  initialAccount,
  initialOverrides,
  ownerFallback = false,
}: {
  initialAccount: KeyInfo | null;
  initialOverrides: Override[];
  ownerFallback?: boolean;
}) {
  const [account, setAccount] = useState(initialAccount);
  const [overrides, setOverrides] = useState(initialOverrides);
  const [replacing, setReplacing] = useState(false);
  const [editingModel, setEditingModel] = useState(false);
  const [modelDraft, setModelDraft] = useState(initialAccount?.model ?? "");
  const [pending, start] = useTransition();

  const providerInfo = account ? LLM_PROVIDERS[account.provider] : null;

  async function removeAccountKey() {
    if (
      !(await ask({
        title: `Remove your account's ${providerInfo?.name ?? "API"} key?`,
        body: ownerFallback
          ? "Your sessions will fall back to the server's GROQ_API_KEYS."
          : "Sessions without their own key will ask for one again.",
        confirm: "Remove key",
        danger: true,
      }))
    ) {
      return;
    }
    start(async () => {
      await deleteGroqKey(null);
      setAccount(null);
      setReplacing(false);
      setEditingModel(false);
    });
  }

  async function removeOverride(o: Override) {
    if (!(await ask({ title: `Remove the key for “${o.title}”?`, body: "That session will use your account key instead.", confirm: "Remove key", danger: true }))) return;
    start(async () => {
      await deleteGroqKey(o.sessionId);
      setOverrides((list) => list.filter((x) => x.sessionId !== o.sessionId));
    });
  }

  function saveModelChange(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const res = await updateApiKeyModel(null, modelDraft.trim() || null);
      if (res.ok) {
        setAccount(res.info);
        setModelDraft(res.info.model ?? "");
        setEditingModel(false);
        toast("Model updated.");
      } else {
        toast(res.error, "error");
      }
    });
  }

  return (
    <div className="px-5 py-5 sm:px-6">
      <p className="text-sm leading-relaxed text-muted">
        Confu&apos;s cloud tutor supports{" "}
        <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer" className="font-medium text-ink underline underline-offset-4">
          Groq
        </a>
        ,{" "}
        <a href="https://openrouter.ai/settings/keys" target="_blank" rel="noreferrer" className="font-medium text-ink underline underline-offset-4">
          OpenRouter
        </a>
        , and{" "}
        <a href="https://opencode.ai/auth" target="_blank" rel="noreferrer" className="font-medium text-ink underline underline-offset-4">
          OpenCode
        </a>
        . Your key is verified with the provider and encrypted before storage; only its last four characters are ever shown.
      </p>
      {ownerFallback && !account && (
        <p className="mt-3 rounded-lg border border-line bg-paper px-3 py-2 text-xs leading-relaxed text-muted">
          No personal key saved — your sessions currently use the server&apos;s <code className="font-mono">GROQ_API_KEYS</code>. Add a Groq, OpenRouter, or OpenCode key below to override it.
        </p>
      )}
      <p className="mt-3 rounded-lg border border-dashed border-ink/40 bg-paper px-3 py-2 text-xs leading-relaxed text-muted">
        <span className="font-medium text-ink">Our promise:</span> your key is used only to run the requests you make in Confu. We never use it for anything
        else, and never share, sell or log it.{" "}
        <Link href="/privacy" className="underline underline-offset-2">
          Privacy Policy
        </Link>
      </p>

      <div className="mt-5">
        {account && providerInfo && !replacing ? (
          <div className="space-y-3 rounded-lg border border-line bg-paper px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded border border-ink/30 bg-panel px-1.5 py-px font-mono text-[11px] font-medium text-ink">
                    {providerInfo.name}
                  </span>
                  <p className="font-mono text-sm">{providerKeyMask(account.provider, account.last4)}</p>
                </div>
                <p className="mt-1 text-xs text-muted">
                  Account key · used in every session · encrypted
                  {account.provider !== "groq" && (
                    <> · model <span className="font-mono text-ink">{account.model ?? providerInfo.defaultModels.chat}</span></>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {account.provider !== "groq" && (
                  <button
                    type="button"
                    onClick={() => {
                      setModelDraft(account.model ?? "");
                      setEditingModel((v) => !v);
                    }}
                    className={`${ghostButtonClass} py-1.5 text-xs`}
                  >
                    {editingModel ? "Close model" : "Model"}
                  </button>
                )}
                <button type="button" onClick={() => setReplacing(true)} className={`${ghostButtonClass} py-1.5 text-xs`}>
                  Switch / replace
                </button>
                <button
                  type="button"
                  onClick={removeAccountKey}
                  disabled={pending}
                  className="rounded-lg px-3 py-1.5 text-xs text-muted transition hover:bg-danger/10 hover:text-danger"
                >
                  Remove
                </button>
              </div>
            </div>

            {editingModel && account.provider !== "groq" && (
              <form onSubmit={saveModelChange} className="space-y-2 border-t border-line pt-3">
                <div className="flex flex-wrap gap-1">
                  {providerInfo.suggestedModels.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setModelDraft(opt.id)}
                      className={`rounded-md border px-2 py-0.5 text-xs transition ${
                        modelDraft === opt.id
                          ? "border-ink bg-ink text-on-ink"
                          : "border-line bg-panel text-muted hover:border-ink/40 hover:text-ink"
                      }`}
                    >
                      {opt.name}
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={modelDraft}
                    onChange={(e) => setModelDraft(e.target.value)}
                    placeholder={`Default (${providerInfo.defaultModels.chat})`}
                    className={`${inputClass} flex-1 py-1.5 font-mono text-xs`}
                  />
                  <button type="submit" disabled={pending} className={`${ghostButtonClass} py-1.5 text-xs`}>
                    {pending ? "Saving…" : "Save model"}
                  </button>
                </div>
              </form>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <GroqKeyForm
              sessionId={null}
              initialProvider={account?.provider ?? "groq"}
              submitLabel={account ? "Verify & replace" : "Verify & save"}
              onSaved={(info) => {
                setAccount(info);
                setModelDraft(info.model ?? "");
                setReplacing(false);
                setEditingModel(false);
              }}
            />
            {replacing && (
              <button type="button" onClick={() => setReplacing(false)} className="text-xs text-muted hover:text-ink">
                Cancel
              </button>
            )}
          </div>
        )}
      </div>

      {overrides.length > 0 && (
        <div className="mt-6">
          <Eyebrow>Session-specific keys</Eyebrow>
          <p className="mt-1 text-xs text-muted">These sessions use their own key instead of your account key.</p>
          <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
            {overrides.map((o) => (
              <li key={o.sessionId} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="shrink-0 rounded border border-ink/25 px-1.5 py-px font-mono text-[10px] text-muted">
                  {LLM_PROVIDERS[o.provider].name}
                </span>
                <Link href={`/session/${o.sessionId}`} className="min-w-0 flex-1 truncate hover:underline">
                  {o.title}
                </Link>
                <span className="font-mono text-xs text-muted">…{o.last4}</span>
                <button type="button" onClick={() => removeOverride(o)} disabled={pending} className="text-xs text-muted hover:text-danger">
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
