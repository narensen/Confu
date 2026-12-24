"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RegionCapture, TextSelection } from "@/components/pdf/PdfViewer";
import { buttonClass } from "@/components/ui";
import { LocalModelCard } from "@/components/workspace/LocalModelCard";
import { Markdown } from "@/components/workspace/Markdown";
import { DEMO_DOCS, demoHighlights, demoMask, type DemoDoc } from "@/lib/demo";
import { LENS, type PaperActionId } from "@/lib/discipline";
import { teachWithBrowserLlm, useLocalLlm } from "@/lib/local-llm/client";
import type { Highlight, Rect, TutorAction } from "@/lib/types";

const PdfViewer = dynamic(() => import("@/components/pdf/PdfViewer"), {
  ssr: false,
  loading: () => <div className="flex h-full items-center justify-center bg-viewer text-sm text-muted">Opening the PDF…</div>,
});

// The real reader and the real in-browser tutor, on sample files, with no
// account. Everything here lives in this tab; nothing is saved or sent.

const EXAM_ASKS: Partial<Record<TutorAction, string>> = {
  exam_hint: "Give one small hint, not the answer",
  exam_model: "Write a short exam-ready answer about this",
  exam_quiz: "Ask me one short oral question about this",
  exam_traps: "Name the common mix-ups here",
  exam_mnemonic: "Give me a memory hook for this",
  summarize: "Summarise this",
  context: "Explain how this fits with what's around it",
  simplify: "Explain this in simpler words",
};

const labelFor = (doc: DemoDoc, action: TutorAction) => {
  const paper = LENS[doc.lens].asks[action as PaperActionId];
  return paper ? `${paper.label}: ${paper.hint}` : (EXAM_ASKS[action] ?? "Explain this");
};

async function pageText(url: string, page: number): Promise<string> {
  const { pdfjs } = await import("react-pdf");
  const task = pdfjs.getDocument({ url });
  try {
    const pdf = await task.promise;
    const content = await (await pdf.getPage(Math.min(page, pdf.numPages))).getTextContent();
    return content.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : "")).join("");
  } finally {
    void task.destroy();
  }
}

type Turn = { role: "user" | "assistant"; content: string };

export function DemoWorkspace() {
  const [docId, setDocId] = useState(DEMO_DOCS[0].id);
  const doc = DEMO_DOCS.find((d) => d.id === docId) ?? DEMO_DOCS[0];
  const [tab, setTab] = useState<"read" | "tutor">("read"); // phones show one at a time
  return (
    <div className="flex h-dvh flex-col bg-paper">
      <header className="flex shrink-0 items-center gap-3 border-b border-ink bg-panel px-3 py-2 sm:px-4">
        <Link href="/" className="shrink-0 transition hover:opacity-70" aria-label="Confu home">
          <span className="font-serif text-xl font-semibold tracking-tight">
            Confu<span className="text-brand">.</span>
          </span>
        </Link>
        <div role="tablist" aria-label="Sample documents" className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]">
          {DEMO_DOCS.map((d) => (
            <button
              key={d.id}
              type="button"
              role="tab"
              aria-selected={d.id === doc.id}
              onClick={() => setDocId(d.id)}
              className={`shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
                d.id === doc.id ? "border-ink bg-ink text-on-ink" : "border-ink/25 text-muted hover:border-ink hover:text-ink"
              }`}
            >
              {d.tab}
            </button>
          ))}
        </div>
        <Link href="/signup" className={`${buttonClass} shrink-0 py-1.5 text-xs`}>
          <span className="hidden sm:inline">Use your own files</span>
          <span className="sm:hidden">Sign up</span>
        </Link>
      </header>
      {/* A new document starts everything afresh. */}
      <DemoSession key={doc.id} doc={doc} tab={tab} setTab={setTab} />
    </div>
  );
}

function DemoSession({ doc, tab, setTab }: { doc: DemoDoc; tab: "read" | "tutor"; setTab: (t: "read" | "tutor") => void }) {
  const llm = useLocalLlm();
  const ready = Boolean(llm.loadedId);
  const [page, setPage] = useState(doc.page);
  const [highlights, setHighlights] = useState<Highlight[]>(() => demoHighlights(doc.id));
  const [turns, setTurns] = useState<Turn[]>([]);
  const [reply, setReply] = useState<string | null>(null); // while it's being written
  const [draft, setDraft] = useState("");
  const [waiting, setWaiting] = useState<string | null>(null); // asked before the model was there
  const abort = useRef<AbortController | null>(null);
  const nextId = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    const el = scroller.current;
    if (el && (turns.length || reply)) el.scrollTop = el.scrollHeight;
  }, [turns, reply]);

  const ask = useCallback(
    async (question: string, passage = "", on = page) => {
      const shown = passage ? `> ${passage.replace(/\s+/g, " ").slice(0, 300)}\n\n${question}` : question;
      setTab("tutor");
      if (!ready) return setWaiting(shown);
      if (abort.current) return;
      setWaiting(null);
      const ac = new AbortController();
      abort.current = ac;
      const history = turns.slice(-4);
      setTurns((t) => [...t, { role: "user", content: shown }]);
      setReply("");
      let written = "";
      let end: string;
      try {
        // A small model does best with one page in front of it.
        const text = (await pageText(doc.url, on)).slice(0, 5000);
        end = await teachWithBrowserLlm(
          {
            system: `You are Confu, a patient tutor. The student is reading "${doc.title}" (${LENS[doc.lens].fields}). Use only the page text given. Say so if the answer isn't there. Be short and clear: at most 150 words. Mention the page as "p. ${on}".`,
            history,
            instruction: `Text of p. ${on}:\n"""\n${text}\n"""\n\n${passage ? `The student selected: "${passage.slice(0, 900)}"\n\n` : ""}${question}`,
          },
          (chunk) => {
            written = chunk;
            setReply(chunk);
          },
          ac.signal,
        );
      } catch (err) {
        end = ac.signal.aborted ? written || "_(Stopped.)_" : `The model on this device stopped: ${err instanceof Error ? err.message : "unknown problem"}. Try again.`;
      }
      if (abort.current === ac) abort.current = null;
      setReply(null);
      setTurns((t) => [...t, { role: "assistant", content: end }]);
    },
    [doc, page, ready, setTab, turns],
  );

  const addHighlight = (h: Highlight) => setHighlights((list) => [...list, h]);
  const newId = () => `own-${nextId.current++}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <div className="flex shrink-0 border-b border-ink bg-panel p-1 text-xs font-medium md:hidden">
        {(["read", "tutor"] as const).map((t) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)} className={`flex-1 rounded-md py-1.5 transition ${tab === t ? "bg-ink text-on-ink" : "text-muted"}`}>
            {t === "read" ? "Read" : "Tutor"}
          </button>
        ))}
      </div>

      <aside aria-label="Tutor" className={`min-h-0 flex-1 flex-col bg-panel md:flex md:w-88 md:flex-none md:border-r md:border-ink ${tab === "tutor" ? "flex" : "hidden"}`}>
        <div ref={scroller} className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
          <section>
            <h1 className="font-serif text-xl leading-snug">{doc.title}</h1>
            <p className="mt-1 text-xs text-muted">
              {doc.credit.href ? (
                <a href={doc.credit.href} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-ink">
                  {doc.credit.text}
                </a>
              ) : (
                doc.credit.text
              )}
            </p>
            <ol className="mt-4 space-y-2 text-sm">
              {doc.tries.map((t, i) => (
                <li key={t} className="flex gap-2.5">
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-ink font-mono text-[10px]">{i + 1}</span>
                  <span className="leading-snug">{t}</span>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-xs text-muted">None of that uses AI, and nothing here is saved.</p>
          </section>

          {!ready ? (
            <section className="border-t border-line pt-4">
              <h2 className="font-serif text-lg">Ask it something</h2>
              <p className="mt-1 mb-3 text-sm leading-relaxed text-muted">
                The free tutor runs inside this tab, on your own graphics card. Download it once; no key, no account, and your questions stay here.
              </p>
              {waiting && (
                <div className="animate-pop mb-3 rounded-lg border border-ink bg-brand-faint px-3 py-2 text-sm">
                  <p className="text-xs text-muted">Your question is ready. Get the model below, then send it.</p>
                  <div className="mt-1 max-h-28 overflow-y-auto">
                    <Markdown content={waiting} />
                  </div>
                </div>
              )}
              <LocalModelCard compact />
            </section>
          ) : (
            <section className="space-y-3 border-t border-line pt-4">
              {waiting && (
                <button type="button" onClick={() => void ask(waiting)} className={`${buttonClass} w-full justify-center`}>
                  Send your question
                </button>
              )}
              {!turns.length && !waiting && (
                <button type="button" onClick={() => void ask(doc.ask)} className="w-full rounded-lg border border-ink/30 px-3 py-2 text-left text-sm transition hover:border-ink">
                  {doc.ask}
                </button>
              )}
              {turns.map((t, i) => (
                <div key={i} className={t.role === "user" ? "ml-6 rounded-xl rounded-br-sm border border-ink px-3 py-2 text-sm" : "text-sm leading-relaxed"}>
                  <Markdown content={t.content} />
                </div>
              ))}
              {reply !== null && <div className="text-sm leading-relaxed">{reply ? <Markdown content={reply} /> : <span className="text-muted">Reading p. {page}…</span>}</div>}
            </section>
          )}
        </div>
        {ready && (
          <form
            className="flex shrink-0 gap-2 border-t border-ink p-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.trim() || reply !== null) return;
              void ask(draft.trim());
              setDraft("");
            }}
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder={`Ask about p. ${page}…`}
              aria-label="Ask about this page"
              className="min-w-0 flex-1 rounded-lg border border-ink/30 bg-panel px-3 py-2 text-base outline-none focus:border-ink sm:text-sm"
            />
            {reply !== null ? (
              <button type="button" onClick={() => abort.current?.abort()} className={buttonClass}>
                Stop
              </button>
            ) : (
              <button type="submit" disabled={!draft.trim()} className={`${buttonClass} disabled:opacity-50`}>
                Ask
              </button>
            )}
          </form>
        )}
      </aside>

      <main className={`min-h-0 min-w-0 flex-1 ${tab === "read" ? "" : "hidden md:block"}`}>
        <PdfViewer
          url={doc.url}
          docLabel={doc.title}
          initialPage={doc.page}
          goTo={null}
          highlights={highlights}
          busy={reply !== null}
          focusMode={false}
          onToggleFocus={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())}
          onPageChange={setPage}
          isPaper={doc.kind === "paper"}
          isExam={doc.kind === "exam"}
          lens={doc.lens}
          startMasked={doc.kind === "exam"}
          onSaveMaskRegion={(p: number, rect: Rect) => addHighlight(demoMask(newId(), p, rect))}
          onSaveHighlight={(s: TextSelection, color, note) => addHighlight({ ...demoMask(newId(), s.page, s.rects[0]), kind: "text", rects: s.rects, selected_text: s.text, color, note: note ?? null })}
          onUpdateHighlight={(h, patch) => setHighlights((list) => list.map((x) => (x.id === h.id ? { ...x, ...patch } : x)))}
          onDeleteHighlight={(h) => setHighlights((list) => list.filter((x) => x.id !== h.id))}
          onAskPaperPrompt={(message, _action, on) => void ask(message, "", on ?? page)}
          onTextAction={(action: TutorAction, s: TextSelection, message?: string) => void ask(message?.trim() || labelFor(doc, action), s.text, s.page)}
          onRegion={(c: RegionCapture, message?: string) => void ask(`${message || "Explain the figure on this page."} (You can't see the picture: work from its caption and the text.)`, "", c.page)}
        />
      </main>
    </div>
  );
}
