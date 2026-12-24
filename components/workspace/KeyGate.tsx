"use client";

import { useState } from "react";
import Link from "next/link";
import { GroqKeyForm } from "@/components/keys/GroqKeyForm";
import { LocalModelCard } from "@/components/workspace/LocalModelCard";
import { toast } from "@/components/dialogs";
import { UpgradeButtons } from "@/components/settings/PlanButtons";
import { Eyebrow } from "@/components/ui";
import type { Currency } from "@/lib/plans";
import type { KeyInfo } from "@/lib/groq-keys";
import { activateBrowserTutor } from "@/lib/harness-client";

// Shown in place of the tutor when a regular (non-admin) user has no usable
// Groq key for this session. Offers 1-click free Local AI right in the browser
// alongside bringing a Groq API key.
export function KeyGate({
  sessionId,
  notice,
  proCurrency,
  onSaved,
  onClose,
}: {
  sessionId: string;
  notice: string | null;
  proCurrency?: Currency | null;
  onSaved: (info: KeyInfo) => void;
  onClose?: () => void;
}) {
  const [mode, setMode] = useState<"local" | "groq">(notice ? "groq" : "local");

  return (
    <div className="flex h-full flex-col">
      {onClose && (
        <div className="flex h-12 shrink-0 items-center justify-end border-b border-ink px-3">
          <button onClick={onClose} aria-label="Hide" className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-paper">
            ✕
          </button>
        </div>
      )}
      <div className="flex-1 overflow-y-auto px-6 py-7">
        <div className="animate-enter mx-auto max-w-md space-y-5">
          <header>
            <Eyebrow>Start studying</Eyebrow>
            <h2 className="mt-1 font-serif text-2xl leading-tight">Pick how your tutor runs</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              Run a small open model free inside your browser, with no API key. Or add your own Groq key for a faster tutor that also reads figures.
            </p>
          </header>

          {notice && <p className="animate-pop rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">{notice}</p>}

          <div
            role="tablist"
            aria-label="Tutor mode"
            className="relative grid grid-cols-2 rounded-xl border border-ink bg-paper p-1 text-xs font-medium"
          >
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-lg bg-ink transition-transform duration-200 ease-[var(--ease-out)]"
              style={{ transform: mode === "local" ? "translateX(0%)" : "translateX(100%)" }}
            />
            <button
              type="button"
              role="tab"
              aria-selected={mode === "local"}
              onClick={() => setMode("local")}
              className={`relative z-10 rounded-lg py-1.5 transition-colors ${mode === "local" ? "text-on-ink" : "text-muted hover:text-ink"}`}
            >
              Free Local AI
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "groq"}
              onClick={() => setMode("groq")}
              className={`relative z-10 rounded-lg py-1.5 transition-colors ${mode === "groq" ? "text-on-ink" : "text-muted hover:text-ink"}`}
            >
              Groq API Key
            </button>
          </div>

          {mode === "local" ? (
            <div className="space-y-3">
              <LocalModelCard
                onReady={(spec) => {
                  activateBrowserTutor(spec.id, spec.name);
                  toast(`${spec.name} is ready locally — ask anything!`);
                }}
              />
              <p className="text-center text-xs text-muted">
                Want to jump into chat right now?{" "}
                <button
                  type="button"
                  onClick={() => {
                    activateBrowserTutor();
                    toast("Switched to Local AI. Your recommended model will download automatically on your first question.");
                  }}
                  className="font-medium text-ink underline underline-offset-2"
                >
                  Open chat (auto-downloads on first question)
                </button>
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              <ol className="space-y-3 text-sm">
                {[
                  <>
                    Open{" "}
                    <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4">
                      console.groq.com/keys
                    </a>{" "}
                    and sign in (there&apos;s a free tier).
                  </>,
                  <>
                    Create an API key and copy it. It starts with <code className="font-mono text-xs">gsk_</code>.
                  </>,
                  <>Paste it below and choose where to save it.</>,
                ].map((step, i) => (
                  <li key={i} className="flex gap-3">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-ink font-mono text-xs">{i + 1}</span>
                    <span className="pt-0.5 leading-relaxed text-muted">{step}</span>
                  </li>
                ))}
              </ol>

              <GroqKeyForm sessionId={sessionId} allowScopeChoice onSaved={onSaved} />

              <p className="text-xs leading-relaxed text-muted">
                <span className="font-medium text-ink">We only use your key to run the requests you make here.</span> We never share,
                sell or log it. It&apos;s checked with Groq, then encrypted before it&apos;s stored, and only its last four characters
                are ever shown. Usage is billed to your Groq account. Remove it any time in{" "}
                <Link href="/settings" className="underline underline-offset-2">
                  Settings
                </Link>
                . See our{" "}
                <Link href="/privacy" className="underline underline-offset-2">
                  Privacy Policy
                </Link>
                .
              </p>
            </div>
          )}

          {proCurrency && (
            <div className="border-t border-line pt-5">
              <p className="text-sm font-medium">Rather not set anything up?</p>
              <p className="mt-1 mb-3 text-sm leading-relaxed text-muted">Pro runs the fast tutor on our keys, in every session.</p>
              <UpgradeButtons currency={proCurrency} stacked />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
