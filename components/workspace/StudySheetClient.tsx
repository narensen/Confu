"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { PrintButton } from "./PrintButton";

type SheetExcerpt = { page: number; text: string };
type SheetHighlight = { id: string; page: number; text: string; color: string; note: string | null };
type SheetSaved = { id: string; question: string | null; answer: string };

type Props = {
  sessionId: string;
  sessionTitle: string;
  topicTitle: string;
  pagesLabel: string;
  objectives: string[];
  concepts: string[];
  excerpts: SheetExcerpt[];
  highlights: SheetHighlight[];
  savedAnswers: SheetSaved[];
};

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Render text with clickable Cloze blanks whenever a key concept appears.
function ClozeText({
  text,
  terms,
  cloze,
  revealed,
  onToggle,
  prefix,
}: {
  text: string;
  terms: string[];
  cloze: boolean;
  revealed: Set<string>;
  onToggle: (key: string) => void;
  prefix: string;
}) {
  const parts = useMemo(() => {
    if (!cloze || !terms.length) return [text];
    const sorted = [...terms].filter((t) => t.trim().length >= 3).sort((a, b) => b.length - a.length);
    if (!sorted.length) return [text];
    const re = new RegExp(`(${sorted.map(escapeRegex).join("|")})`, "gi");
    return text.split(re);
  }, [cloze, terms, text]);

  if (!cloze || parts.length === 1) return <>{text}</>;

  return (
    <>
      {parts.map((part, idx) => {
        if (idx % 2 === 0) return <span key={idx}>{part}</span>;
        const key = `${prefix}:${idx}`;
        const shown = revealed.has(key);
        return (
          <button
            key={key}
            type="button"
            onClick={() => onToggle(key)}
            title={shown ? "Click to blur again" : "Click to reveal"}
            className={`mx-0.5 inline rounded px-1 transition print:bg-transparent print:text-black print:blur-none ${
              shown
                ? "bg-brand-soft text-ink"
                : "bg-ink/12 text-transparent select-none blur-[4px] hover:bg-ink/20"
            }`}
          >
            {part}
          </button>
        );
      })}
    </>
  );
}

export function StudySheetClient({
  sessionId,
  sessionTitle,
  topicTitle,
  pagesLabel,
  objectives,
  concepts,
  excerpts,
  highlights,
  savedAnswers,
}: Props) {
  const [cloze, setCloze] = useState(false);
  const [revealed, setRevealed] = useState<Set<string>>(() => new Set());

  function toggleReveal(key: string) {
    setRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleCloze() {
    setCloze((v) => {
      if (v) setRevealed(new Set());
      return !v;
    });
  }

  return (
    <div className="min-h-dvh bg-paper text-ink print:bg-on-ink print:text-black">
      <div className="mx-auto flex max-w-[190mm] flex-wrap items-center justify-between gap-3 px-6 pt-6 print:hidden">
        <Link href={`/session/${sessionId}`} className="text-sm text-muted underline-offset-2 hover:text-ink hover:underline">
          ← Back to the session
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          {concepts.length > 0 && (
            <button
              type="button"
              aria-pressed={cloze}
              onClick={toggleCloze}
              className={`rounded-md border px-3 py-1.5 text-xs font-medium transition ${
                cloze ? "border-ink bg-ink text-on-ink" : "border-ink/30 bg-panel text-ink hover:border-ink"
              }`}
            >
              {cloze ? "Exit test mode" : "Test me (blur terms)"}
            </button>
          )}
          {cloze && revealed.size > 0 && (
            <button
              type="button"
              onClick={() => setRevealed(new Set())}
              className="rounded-md border border-line bg-panel px-2.5 py-1.5 text-xs text-muted hover:border-ink hover:text-ink"
            >
              Re-blur all
            </button>
          )}
          <PrintButton />
        </div>
      </div>

      {cloze && (
        <div className="mx-auto mt-3 max-w-[190mm] px-6 print:hidden">
          <p className="rounded-lg border border-ink/25 bg-brand-faint px-3 py-2 text-xs text-ink">
            <strong>Cloze mode active:</strong> try recalling each blurred term before clicking it to reveal.
          </p>
        </div>
      )}

      <article className="mx-auto box-border min-h-[297mm] max-w-[190mm] px-[14mm] py-[12mm] print:h-[297mm] print:overflow-hidden">
        <p className="font-mono text-xs tracking-wider text-muted uppercase">{sessionTitle}</p>
        <h1 className="mt-1 font-serif text-[26px] leading-tight">{topicTitle}</h1>
        {pagesLabel && <p className="mt-1 font-mono text-xs text-muted">{pagesLabel}</p>}

        {objectives.length > 0 && (
          <section className="mt-4">
            <h2 className="font-mono text-xs tracking-wider text-muted uppercase">You should be able to</h2>
            <ul className="mt-1.5 space-y-1 text-[13px] leading-snug">
              {objectives.map((o, idx) => (
                <li key={o}>
                  · <ClozeText text={o} terms={concepts} cloze={cloze} revealed={revealed} onToggle={toggleReveal} prefix={`obj-${idx}`} />
                </li>
              ))}
            </ul>
          </section>
        )}

        {concepts.length > 0 && (
          <section className="mt-4">
            <h2 className="font-mono text-xs tracking-wider text-muted uppercase">Key terms</h2>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {concepts.map((c, idx) => {
                const key = `concept-${idx}`;
                const shown = !cloze || revealed.has(key);
                return (
                  <button
                    key={c}
                    type="button"
                    disabled={!cloze}
                    onClick={() => cloze && toggleReveal(key)}
                    title={cloze ? (shown ? "Click to blur" : "Click to reveal term") : undefined}
                    className={`rounded-md border px-2 py-0.5 text-xs transition print:border-neutral-300 print:bg-transparent print:text-black print:blur-none ${
                      shown
                        ? "border-line bg-panel text-ink"
                        : "cursor-pointer border-ink/30 bg-ink/12 text-transparent select-none blur-[4px] hover:bg-ink/20"
                    }`}
                  >
                    {c}
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {excerpts.length > 0 && (
          <section className="mt-4 space-y-2">
            <h2 className="font-mono text-xs tracking-wider text-muted uppercase">From the page</h2>
            {excerpts.map((e, idx) => (
              <p key={e.page} className="text-xs leading-snug">
                <span className="font-mono text-xs text-muted">p. {e.page} </span>
                <ClozeText text={e.text} terms={concepts} cloze={cloze} revealed={revealed} onToggle={toggleReveal} prefix={`ex-${idx}`} />
              </p>
            ))}
          </section>
        )}

        {highlights.length > 0 && (
          <section className="mt-4 space-y-1.5">
            <h2 className="font-mono text-xs tracking-wider text-muted uppercase">Your highlights</h2>
            {highlights.map((h, idx) => (
              <div key={h.id} className="border-l-2 border-ink/40 pl-2.5 text-xs leading-snug">
                <span className="font-mono text-[11px] text-muted">p. {h.page} </span>
                <ClozeText text={h.text} terms={concepts} cloze={cloze} revealed={revealed} onToggle={toggleReveal} prefix={`hl-${idx}`} />
                {h.note && <p className="mt-0.5 text-[11px] text-muted">Note: {h.note}</p>}
              </div>
            ))}
          </section>
        )}

        {savedAnswers.length > 0 && (
          <section className="mt-4 space-y-2">
            <h2 className="font-mono text-xs tracking-wider text-muted uppercase">Saved tutor notes</h2>
            {savedAnswers.map((a, idx) => (
              <div key={a.id} className="rounded-lg border border-line bg-panel/60 p-2.5 text-xs leading-snug print:border-neutral-300">
                {a.question && <p className="mb-1 font-medium text-ink">{a.question.slice(0, 140)}</p>}
                <p className="whitespace-pre-wrap text-ink/90">
                  <ClozeText text={a.answer.slice(0, 600)} terms={concepts} cloze={cloze} revealed={revealed} onToggle={toggleReveal} prefix={`sa-${idx}`} />
                </p>
              </div>
            ))}
          </section>
        )}

        {objectives.length === 0 && excerpts.length === 0 && highlights.length === 0 && savedAnswers.length === 0 && (
          <p className="mt-6 text-sm text-muted">This topic doesn&apos;t have objectives or page text yet.</p>
        )}
      </article>
    </div>
  );
}
