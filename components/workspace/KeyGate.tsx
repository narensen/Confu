"use client";

import Link from "next/link";
import { GroqKeyForm } from "@/components/keys/GroqKeyForm";
import { Eyebrow } from "@/components/ui";
import type { KeyInfo } from "@/lib/groq-keys";

// Shown in place of the tutor when a regular (non-admin) user has no usable
// cloud API key for this session (and isn't using a local harness).
export function KeyGate({
  sessionId,
  notice,
  onSaved,
  onClose,
}: {
  sessionId: string;
  notice: string | null;
  onSaved: (info: KeyInfo) => void;
  onClose?: () => void;
}) {
  return (
    <div className="flex h-full flex-col">
      {onClose && (
        <div className="flex h-12 shrink-0 items-center justify-end border-b border-ink px-3">
          <button onClick={onClose} aria-label="Hide" className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-paper">
            ✕
          </button>
        </div>
      )}
      <div className="flex-1 overflow-y-auto px-6 py-8">
        <div className="animate-enter mx-auto max-w-md space-y-6">
          <header>
            <Eyebrow>Bring your own AI</Eyebrow>
            <h2 className="mt-1 font-serif text-2xl leading-tight">Add an LLM API key</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Connect Groq, OpenRouter, or OpenCode — or switch to a local harness (Claude, ChatGPT, Gemini, Grok, OpenCode, or OpenRouter) from the tutor menu above. You can still read your PDFs without a key.
            </p>
          </header>

          {notice && <p className="animate-pop rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">{notice}</p>}

          <GroqKeyForm sessionId={sessionId} allowScopeChoice onSaved={onSaved} />

          <p className="text-xs leading-relaxed text-muted">
            <span className="font-medium text-ink">We only use your key to run the requests you make here.</span> We never share,
            sell or log it. It&apos;s verified with your provider, then encrypted before it&apos;s stored, and only its last four characters
            are ever shown. Remove or switch providers any time in{" "}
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
      </div>
    </div>
  );
}
