"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "@/components/dialogs";
import { eyebrowClass, Eyebrow } from "@/components/ui";
import { unloadLocalModel, useLocalLlm } from "@/lib/local-llm/client";
import { findLocalModel, formatBytes } from "@/lib/local-llm/models";
import { createClient } from "@/lib/supabase/client";
import { routeOf, track } from "@/lib/telemetry";
import { ACTION_LABELS } from "@/lib/tutor/format";
import { oneCiteNote } from "@/lib/tutor/keep-cited";
import { answerKey } from "@/lib/tutor/saved";
import { STATUS_LABEL, type PaperStatus } from "@/lib/paper";
import type { ChatMessage, PlanTopic, SavedAnswer, SessionDoc, SessionKind, StudyPlan } from "@/lib/types";
import { Markdown } from "./Markdown";
import { StartHere } from "./StartHere";
import type { CiteFiles, SendRequest } from "./Workspace";

type Props = {
  sessionId: string;
  messages: ChatMessage[];
  busy: string | null;
  plan: StudyPlan | null;
  docs: SessionDoc[];
  activeTopic: PlanTopic | null;
  topics: PlanTopic[];
  onSend: (req: SendRequest) => void;
  onRetry?: () => void;
  onStop?: () => void; // only while an answer is being written
  onJump: (page: number, docId?: string | null) => void;
  onCite: (page: number, docLabel?: string) => void;
  onOpenPlan: () => void;
  kind: SessionKind;
  citeMode: boolean;
  onCiteMode: (on: boolean) => void;
  citeFiles: CiteFiles | null;
  activeDocId: string | null;
  reading: string | null; // "D1 · p. 2": the page the tutor reads along with
  paperFocus: { label: string; title: string; status: PaperStatus; hasXray: boolean } | null;
  onOpenPaper?: () => void;
  // Answers kept under Highlights (and in the tutor's context all session).
  saved: SavedAnswer[];
  onSaveAnswer: (message: ChatMessage) => void;
  onUnsaveAnswer: (id: string) => void;
};

// One-tap requests: the same ones whatever the panel's width, so nothing has
// to be learnt from a list of instructions.
type Quick = { id: string; label: string; hint: string; run: () => void };

const EXPLAIN_PAGE = "Explain this page in plain words: what it says, and why it matters.";
const SUMMARIZE_PAGE = "Summarize what I'm reading here in a few short points.";

// Downscale a pasted or chosen screenshot/photo to a crisp JPEG well under the
// 4MB vision API limit so phone photos of handwritten work upload instantly.
async function compressChatImage(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Couldn't read that image."));
      el.src = url;
    });
    const maxSide = 1600;
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Couldn't process image.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", 0.86);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function ChatPanel({
  sessionId,
  messages,
  busy,
  plan,
  docs,
  activeTopic,
  topics,
  onSend,
  onRetry,
  onStop,
  onJump,
  onCite,
  onOpenPlan,
  onOpenPaper,
  kind,
  citeMode,
  onCiteMode,
  citeFiles,
  activeDocId,
  reading,
  paperFocus,
  saved,
  onSaveAnswer,
  onUnsaveAnswer,
}: Props) {
  const savedIds = useMemo(() => new Map(saved.map((s) => [answerKey(s.answer), s.id])), [saved]);
  const topicDoc = docs.find((d) => d.id === activeTopic?.document_id);
  const [draft, setDraft] = useState("");
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  // Scrolled up from the latest message: a button brings it back.
  const [away, setAway] = useState(false);
  // The focus topic's details (pages, aim, Open / Teach me): shown while the
  // chat is empty, folded into the strip once it isn't, unless opened.
  const [nextChoice, setNextChoice] = useState<boolean | null>(null);
  const nextOpen = nextChoice ?? messages.length === 0;
  // The box grows with what's typed (up to 10rem), then scrolls.
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);
  // Messages loaded with the page appear instantly; only new ones animate in.
  const [initialCount] = useState(messages.length);

  useEffect(() => {
    const el = scrollRef.current;
    // An empty chat keeps its top in view (it used to scroll to the bottom
    // and cut off the start of the first card).
    if (!el || !messages.length) return;
    if (stick.current) el.scrollTo({ top: el.scrollHeight, behavior: initialCount === messages.length ? "auto" : "smooth" });
  }, [messages, busy, initialCount]);

  function toLatest() {
    const el = scrollRef.current;
    if (!el) return;
    stick.current = true;
    setAway(false);
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }

  async function attachFile(file: Blob) {
    try {
      const dataUrl = await compressChatImage(file);
      setAttachedImage(dataUrl);
      inputRef.current?.focus();
    } catch {
      toast("Couldn't read that image. Try a PNG or JPEG screenshot.", "error");
    }
  }

  function submit() {
    const text = draft.trim();
    if ((!text && !attachedImage) || busy) return;
    onSend({ action: "chat", message: text || undefined, image: attachedImage });
    setDraft("");
    setAttachedImage(null);
    stick.current = true;
  }

  function quick(id: string, run: () => void) {
    track("chat.quick", { id });
    stick.current = true;
    run();
  }

  const last = messages[messages.length - 1];
  const studyTopic = kind === "study" && plan && activeTopic && activeTopic.status !== "completed" ? activeTopic : null;

  // What can be asked for in one tap, for this kind of session.
  const quicks: Quick[] = [];
  if (kind === "study") {
    if (studyTopic) {
      quicks.push({ id: "teach", label: "Teach me this topic", hint: `One idea at a time: ${studyTopic.title}`, run: () => onSend({ action: "teach" }) });
      quicks.push({ id: "quiz", label: "Quiz me", hint: `Check your understanding of ${studyTopic.title}`, run: () => onSend({ action: "quiz" }) });
    } else if (!plan) {
      quicks.push({ id: "goal", label: "Set my goal", hint: "Get a phased plan across your files", run: onOpenPlan });
    }
  } else if (kind === "exam") {
    quicks.push({ id: "exam_hint", label: "Hint only", hint: "Just the next nudge — no solution spoilers", run: () => onSend({ action: "exam_hint" }) });
    quicks.push({ id: "exam_model", label: "Exam answer", hint: "Clean exam-ready structure & steps from your notes", run: () => onSend({ action: "exam_model" }) });
    quicks.push({ id: "exam_quiz", label: "Oral check", hint: "One sharp open-ended question from this page", run: () => onSend({ action: "exam_quiz" }) });
    quicks.push({ id: "exam_traps", label: "Pitfalls", hint: "Edge cases, conditions & easy mix-ups here", run: () => onSend({ action: "exam_traps" }) });
    quicks.push({ id: "exam_mnemonic", label: "Memory hook", hint: "Fast mnemonic or contrast to make it stick", run: () => onSend({ action: "exam_mnemonic" }) });
    quicks.push({ id: "practice", label: "Cram Sheet →", hint: "Topics, KaTeX formulas & recall blur", run: onOpenPlan });
  } else if (kind === "paper" && paperFocus) {
    quicks.push({ id: "paper_intuition", label: "Intuition", hint: "Plain-English mental model + toy example", run: () => onSend({ action: "paper_intuition" }) });
    quicks.push({ id: "paper_math", label: "Decode math", hint: "Symbols, shapes & step-by-step derivation", run: () => onSend({ action: "paper_math" }) });
    quicks.push({ id: "paper_critique", label: "Reviewer #2", hint: "Probe assumptions, baselines & gaps", run: () => onSend({ action: "paper_critique" }) });
    quicks.push({ id: "paper_feynman", label: "Test me", hint: "One sharp mechanism question to check understanding", run: () => onSend({ action: "paper_feynman" }) });
    quicks.push({ id: "paper_followups", label: "Follow-ups", hint: "Find newer papers building on or challenging this", run: () => onSend({ action: "paper_followups" }) });
  }
  if (reading && kind !== "paper" && kind !== "exam") {
    quicks.push({ id: "explain_page", label: "Explain this page", hint: `What ${reading} says, in plain words`, run: () => onSend({ action: "chat", message: EXPLAIN_PAGE }) });
    if (kind !== "study" || !studyTopic) quicks.push({ id: "summarize_page", label: "Summarize this page", hint: `The main points of ${reading}`, run: () => onSend({ action: "chat", message: SUMMARIZE_PAGE }) });
  }

  return (
    <div className="flex h-full min-w-0 flex-col">
      <LocalDownloadBanner />
      {paperFocus && (
        <div className="flex shrink-0 items-center gap-2.5 border-b border-line bg-paper px-5 py-2.5 text-xs">
          <span className="shrink-0 rounded bg-ink px-1.5 py-px font-mono text-[11px] font-medium text-on-ink">{paperFocus.label}</span>
          <button onClick={onOpenPaper ?? onOpenPlan} className="min-w-0 flex-1 truncate text-left font-medium hover:underline" title={paperFocus.title}>
            {paperFocus.title}
          </button>
          <button
            type="button"
            onClick={onOpenPaper ?? onOpenPlan}
            className="shrink-0 whitespace-nowrap rounded-md border border-ink/25 bg-panel px-2 py-0.5 font-mono text-[11px] text-ink transition hover:border-ink"
            title="Open Paper X-Ray: brief, figures, equations, notation & notes"
          >
            {paperFocus.hasXray ? "X-Ray" : STATUS_LABEL[paperFocus.status]} →
          </button>
        </div>
      )}

      {/* Current focus keeps the conversation anchored to the goal. The one
          place the next step is spelled out: open it for pages, aim and
          Open / Teach me. */}
      {plan && activeTopic && (
        <div className="shrink-0 border-b border-line bg-paper">
          <div className="flex items-center gap-3 px-5 py-2.5 text-xs">
            <span className={eyebrowClass}>Focus</span>
            <button
              type="button"
              onClick={() => setNextChoice(!nextOpen)}
              aria-expanded={nextOpen}
              aria-controls="focus-details"
              className="group flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium"
              title={nextOpen ? "Hide the details" : `Show what to do next for ${activeTopic.title}`}
            >
              <span className="truncate group-hover:underline">{activeTopic.title}</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden className={`shrink-0 text-muted transition-transform duration-300 ease-fluid ${nextOpen ? "rotate-180" : ""}`}>
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
            {activeTopic.source === "pdf" && activeTopic.page_start && topicDoc ? (
              <button onClick={() => onJump(activeTopic.page_start!, topicDoc.id)} className="shrink-0 font-mono text-muted transition hover:text-ink">
                {docs.length > 1 ? `${topicDoc.label} ` : ""}
                {activeTopic.page_start === activeTopic.page_end ? `p. ${activeTopic.page_start}` : `pp. ${activeTopic.page_start}–${activeTopic.page_end}`}
              </button>
            ) : (
              <span className="shrink-0 font-mono text-muted">beyond your files</span>
            )}
            <span className="shrink-0 font-mono tabular-nums" title="How well you know it, from your answers">
              {Math.round(activeTopic.mastery * 100)}%
            </span>
          </div>
          <div id="focus-details" className="disclosure" data-open={nextOpen}>
            <div>
              <div className="px-4 pb-4">
                <StartHere
                  bare
                  topic={activeTopic}
                  topics={topics}
                  docs={docs}
                  busy={Boolean(busy)}
                  onOpen={(t) => {
                    const d = docs.find((x) => x.id === t.document_id);
                    if (t.source === "pdf" && t.page_start !== null && d) onJump(t.page_start, d.id);
                  }}
                  onOpenDoc={(id) => onJump(docs.find((d) => d.id === id)?.lastPage || 1, id)}
                  onTeach={() => onSend({ action: "teach" })}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
            stick.current = gap < 80;
            setAway(gap > 240);
          }}
          className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-5 py-6 @5xl:px-10"
        >
          {/* A reading column beside the page. With the tutor across the whole
              screen (the panel is 64rem or wider only then), it uses the screen. */}
          <div className="mx-auto w-full max-w-3xl space-y-6 @5xl:max-w-[96rem]">
            {messages.length === 0 &&
              (kind === "paper" ? (
                <PaperEmptyState hasPaper={Boolean(paperFocus)} busy={Boolean(busy)} onOpenXRay={onOpenPaper ?? onOpenPlan} onPick={quick} onSend={onSend} />
              ) : kind === "exam" ? (
                <ExamEmptyState hasMaterial={docs.length > 0} busy={Boolean(busy)} onOpenPractice={onOpenPlan} onPick={quick} onSend={onSend} />
              ) : (
                // The open Up next card already offers "Teach me instead".
                <StudyEmptyState quicks={nextOpen && studyTopic ? quicks.filter((q) => q.id !== "teach") : quicks} busy={Boolean(busy)} onPick={quick} />
              ))}
            {messages.map((m, i) => (
              <ChatMessageRow
                key={m.id}
                message={m}
                isNew={i >= initialCount}
                isLast={m === last}
                streaming={Boolean(busy && m === last)}
                busyLabel={busy}
                sessionId={sessionId}
                savedId={m.role === "assistant" && m.content ? (savedIds.get(answerKey(m.content)) ?? null) : null}
                onCite={onCite}
                onSaveAnswer={onSaveAnswer}
                onUnsaveAnswer={onUnsaveAnswer}
                onRetry={m === last ? onRetry : undefined}
              />
            ))}
            {busy && last?.role !== "assistant" && <Thinking label={busy} />}
          </div>
        </div>
        {away && (
          <button
            type="button"
            onClick={toLatest}
            aria-label="Go to the latest message"
            title="Latest message"
            className="animate-fade absolute bottom-3 left-1/2 flex size-8 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-panel text-muted transition hover:text-ink"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 5v14M6 13l6 6 6-6" />
            </svg>
          </button>
        )}
      </div>

      <div className="mx-auto w-full max-w-[calc(48rem+1rem)] shrink-0 px-3 pt-2 pb-2.5 @5xl:max-w-[calc(96rem+5rem)] @5xl:px-10">
        {/* One-tap requests, once there's a conversation (an empty chat shows them as cards). */}
        {messages.length > 0 && quicks.length > 0 && (
          <div className="mb-2 flex gap-1.5 overflow-x-auto px-1 [scrollbar-width:none]" role="group" aria-label="Quick requests">
            {quicks.map((q) => (
              <button
                key={q.id}
                type="button"
                disabled={Boolean(busy)}
                title={q.hint}
                onClick={() => quick(q.id, q.run)}
                className="shrink-0 rounded-full border border-line bg-panel px-3 py-1 text-xs font-medium text-ink transition duration-150 ease-fluid hover:border-ink disabled:pointer-events-none disabled:opacity-40"
              >
                {q.label}
              </button>
            ))}
          </div>
        )}
        {/* Attached screenshot / handwritten work preview */}
        {attachedImage && (
          <div className="animate-pop mb-2 flex items-center gap-2.5 rounded-xl border border-ink/30 bg-paper px-2.5 py-2 text-xs">
            {/* eslint-disable-next-line @next/next/no-img-element -- local pasted image preview */}
            <img src={attachedImage} alt="Attached preview" className="size-11 shrink-0 rounded-md border border-line bg-panel object-cover" />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-ink">Image attached</p>
              <p className="truncate text-[11px] text-muted">Ask &ldquo;Check my work&rdquo;, &ldquo;Hint only&rdquo;, or hit Send.</p>
            </div>
            <button
              type="button"
              onClick={() => setAttachedImage(null)}
              aria-label="Remove attached image"
              className="shrink-0 rounded-md px-2 py-1 text-muted hover:bg-panel hover:text-ink"
            >
              ✕
            </button>
          </div>
        )}
        {/* A flat pill: attach image, the box, and the send button inside it (Stop while the tutor writes). */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          onDragOver={(e) => {
            if (Array.from(e.dataTransfer.types).includes("Files")) e.preventDefault();
          }}
          onDrop={(e) => {
            const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith("image/"));
            if (!file) return;
            e.preventDefault();
            void attachFile(file);
          }}
          className="tutor-composer flex items-end gap-1.5 rounded-[22px] border py-1.5 pr-1.5 pl-2.5 transition-[border-color] duration-150 ease-fluid"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void attachFile(file);
            }}
          />
          <button
            type="button"
            disabled={Boolean(busy)}
            onClick={() => fileInputRef.current?.click()}
            aria-label="Attach screenshot or photo of handwritten work"
            title="Attach image or paste screenshot (Ctrl+V)"
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-paper hover:text-ink disabled:opacity-40"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="3" y="5" width="18" height="14" rx="2" />
              <circle cx="8.5" cy="10.5" r="1.5" />
              <path d="m21 15-4.5-4.5L9 18" />
            </svg>
          </button>
          <textarea
            ref={inputRef}
            id="tutor-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => {
              const item = Array.from(e.clipboardData.items).find((it) => it.type.startsWith("image/"));
              const blob = item?.getAsFile();
              if (!blob) return;
              e.preventDefault();
              void attachFile(blob);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.currentTarget.blur();
                return;
              }
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            aria-label="Message the tutor"
            placeholder={
              attachedImage
                ? "Ask about this image (or hit Enter)…"
                : citeFiles
                  ? "Ask about your files, or paste a screenshot…"
                  : "Ask anything, or paste a screenshot / handwritten work…"
            }
            className="max-h-40 min-h-9 flex-1 resize-none self-center bg-transparent py-2 text-sm leading-5 outline-none placeholder:text-muted"
          />
          {onStop ? (
            <button type="button" onClick={onStop} aria-label="Stop the answer" title="Stop the answer (what's written so far is kept)" className="tutor-send flex size-9 shrink-0 items-center justify-center rounded-full">
              <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden>
                <rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" />
              </svg>
            </button>
          ) : (
            <button disabled={(!draft.trim() && !attachedImage) || Boolean(busy)} aria-label="Send" title="Send (Enter)" className="tutor-send flex size-9 shrink-0 items-center justify-center rounded-full">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 19V5M6 11l6-6 6 6" />
              </svg>
            </button>
          )}
        </form>
        <div className="mt-1.5 flex min-w-0 items-center gap-3 px-3">
          {reading && (
            <span title="The tutor answers with the page you're on in mind" className="min-w-0 truncate font-mono text-xs text-muted">
              Reading {reading}
            </span>
          )}
          <div className="ml-auto shrink-0">
            <SourcesPicker docs={docs} activeDocId={activeDocId} citeFiles={citeFiles} citeMode={citeMode} onCiteMode={onCiteMode} />
          </div>
        </div>
      </div>
    </div>
  );
}

// Where answers may come from, in one place: which files (with several),
// and whether every answer has to cite a page.
function SourcesPicker({
  docs,
  activeDocId,
  citeFiles,
  citeMode,
  onCiteMode,
}: {
  docs: SessionDoc[];
  activeDocId: string | null;
  citeFiles: CiteFiles | null;
  citeMode: boolean;
  onCiteMode: (on: boolean) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const ids = citeFiles?.ids ?? [];
  const on = new Set(ids);
  const one = ids.length === 1 ? docs.find((d) => d.id === ids[0]) : null;
  const files = !citeFiles ? null : ids.length === docs.length ? "All files" : one ? one.label : `${ids.length} files`;
  const summary = [files, citeMode ? "must cite" : null].filter(Boolean).join(" · ") || "Settings";
  const showAll = citeFiles ? ids.length < docs.length : false;
  const showOpenOnly = Boolean(citeFiles?.custom && activeDocId);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex max-w-full items-center gap-1 rounded-md px-1 py-0.5 text-xs text-muted transition duration-200 ease-fluid hover:bg-paper hover:text-ink"
      >
        <span className="font-mono text-xs font-medium uppercase tracking-[0.12em]">Sources</span>
        <span className="truncate font-medium text-ink">{summary}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden className={`shrink-0 transition-transform duration-200 ease-fluid ${open ? "rotate-180" : ""}`}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Sources"
          className="animate-pop absolute right-0 bottom-full z-30 mb-1.5 w-72 max-w-[min(18rem,calc(100vw-2.5rem))] origin-bottom-right overflow-hidden rounded-xl border border-ink bg-panel shadow-hard"
        >
          {citeFiles && (
            <>
              <div className="flex items-center gap-3 border-b border-line px-3 py-2">
                <p className={`${eyebrowClass} flex-1`}>Files it may use</p>
                {showAll && (
                  <button type="button" onClick={citeFiles.onAll} className="text-xs font-medium underline underline-offset-2 transition hover:opacity-70">
                    All
                  </button>
                )}
                {showOpenOnly && (
                  <button type="button" onClick={citeFiles.onOpenOnly} className="text-xs text-muted underline underline-offset-2 transition hover:text-ink">
                    Just the open file
                  </button>
                )}
              </div>
              <div role="listbox" aria-multiselectable="true" aria-label="Files the tutor may cite" className="max-h-56 overflow-y-auto p-1">
                {docs.map((d) => {
                  const selected = on.has(d.id);
                  const isOpen = d.id === activeDocId;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      title={selected ? (ids.length === 1 ? `${d.title} is the only file this answer can cite` : `Citing ${d.title}. Click to leave it out.`) : `Also cite ${d.title}`}
                      onClick={() => citeFiles.onToggle(d.id)}
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition duration-150 ease-fluid hover:bg-paper ${selected ? "text-ink" : "text-muted"}`}
                    >
                      <span className={`flex size-3.5 shrink-0 items-center justify-center rounded-sm border transition duration-150 ${selected ? "border-ink bg-ink text-on-ink" : "border-ink/30"}`}>
                        {selected && (
                          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden>
                            <path d="M5 12.5 9.5 17 19 7" />
                          </svg>
                        )}
                      </span>
                      <span className="font-mono">{d.label}</span>
                      <span className="min-w-0 flex-1 truncate">{d.title}</span>
                      {isOpen && <span className="shrink-0 text-xs text-muted">open</span>}
                    </button>
                  );
                })}
              </div>
            </>
          )}
          <label className={`flex cursor-pointer items-start gap-2.5 px-3 py-2.5 text-xs ${citeFiles ? "border-t border-line" : ""}`}>
            <input type="checkbox" checked={citeMode} onChange={(e) => onCiteMode(e.target.checked)} className="mt-0.5 size-3.5 shrink-0" />
            <span>
              <span className="block font-medium text-ink">Every answer must cite a page</span>
              <span className="mt-0.5 block leading-relaxed text-muted">Only what your files say, each point with its page. Off: the tutor can also explain beyond them.</span>
            </span>
          </label>
        </div>
      )}
    </div>
  );
}

// An empty study chat: the first few things worth asking for, each one tap.
// (How everything works is in the help sheet, "?".)
function StudyEmptyState({ quicks, busy, onPick }: { quicks: Quick[]; busy: boolean; onPick: (id: string, run: () => void) => void }) {
  return (
    <div className="animate-enter py-2">
      <Eyebrow>Getting started</Eyebrow>
      <h3 className="mt-1 font-serif text-2xl">Where to begin</h3>
      {quicks.length > 0 && (
        <ul className="mt-4 grid gap-2">
          {quicks.slice(0, 3).map((q, i) => (
            <li key={q.id} className="animate-enter" style={{ animationDelay: `${80 + i * 70}ms` }}>
              <button
                type="button"
                disabled={busy}
                onClick={() => onPick(q.id, q.run)}
                className="group flex w-full items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3 text-left transition duration-200 ease-fluid hover:border-ink hover:shadow-hard-sm disabled:pointer-events-none disabled:opacity-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{q.label}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted">{q.hint}</span>
                </span>
                <span aria-hidden className="shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-ink">
                  →
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Tip>
        Or <span className="font-medium text-ink">select any text</span> in the PDF to ask about it. Press <kbd className="rounded border border-ink/30 bg-paper px-1 font-mono text-xs">?</kbd> for how everything works.
      </Tip>
    </div>
  );
}

function Tip({ children }: { children: ReactNode }) {
  return <p className="mt-4 text-xs leading-relaxed text-muted">{children}</p>;
}

const ChatMessageRow = memo(function ChatMessageRow({
  message: m,
  isNew,
  isLast,
  streaming,
  busyLabel,
  sessionId,
  savedId,
  onCite,
  onSaveAnswer,
  onUnsaveAnswer,
  onRetry,
}: {
  message: ChatMessage;
  isNew: boolean;
  isLast: boolean;
  streaming: boolean;
  busyLabel: string | null;
  sessionId: string;
  savedId: string | null;
  onCite: (page: number, docLabel?: string) => void;
  onSaveAnswer: (message: ChatMessage) => void;
  onUnsaveAnswer: (id: string) => void;
  onRetry?: () => void;
}) {
  if (m.role === "user") {
    return (
      <div className={`flex justify-end pl-8 ${isNew ? "animate-enter" : ""}`}>
        <div className="min-w-0 max-w-[85%] rounded-2xl rounded-br-md border border-line bg-paper px-4 py-2.5 text-sm">
          {m.action !== "chat" && <p className="mb-1 text-xs font-medium text-muted">{ACTION_LABELS[m.action] ?? "Paper"}</p>}
          {m.image && (
            /* eslint-disable-next-line @next/next/no-img-element -- local pasted screenshot preview */
            <img src={m.image} alt="Attached image" className="mb-2 max-h-48 max-w-full rounded-lg border border-line bg-panel object-contain" />
          )}
          {m.content && <Markdown content={m.content} onPage={onCite} />}
        </div>
      </div>
    );
  }
  return (
    <div className={`group/answer pr-2 ${isNew ? "animate-enter" : ""}`}>
      {m.content ? (
        <div className={streaming ? "is-streaming" : ""}>
          <AnswerBody
            sessionId={sessionId}
            content={m.content}
            onCite={onCite}
            done={!streaming}
            latest={isLast}
            savedId={savedId}
            onSave={m.content.startsWith("⚠️") ? undefined : () => onSaveAnswer(m)}
            onUnsave={onUnsaveAnswer}
            onRetry={isLast && onRetry ? onRetry : undefined}
          />
        </div>
      ) : (
        <Thinking label={busyLabel ?? "Thinking…"} />
      )}
    </div>
  );
});

function AnswerBody({
  sessionId,
  content,
  onCite,
  done,
  latest,
  savedId,
  onSave,
  onUnsave,
  onRetry,
}: {
  sessionId: string;
  content: string;
  onCite: (page: number, docLabel?: string) => void;
  done: boolean;
  latest: boolean; // the newest answer keeps its actions in view; older ones show them on hover
  savedId: string | null;
  onSave?: () => void; // absent for an error notice
  onUnsave: (id: string) => void;
  onRetry?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [rating, setRating] = useState<"up" | "down" | null>(null);
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [correction, setCorrection] = useState("");
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);

  // Copy raw Markdown + LaTeX so math formulas paste cleanly into Obsidian, Notion, or Overleaf
  // (innerText doubles KaTeX math markup into garbled strings).
  async function copy() {
    const text = oneCiteNote(content).trim();
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      toast("Couldn't copy that.", "error");
    }
  }

  function choose(next: "up" | "down") {
    setRating(next);
    setOpen(true);
    setSent(false);
  }

  async function send() {
    if (!rating || sending) return;
    setSending(true);
    const note = comment.trim().slice(0, 2000);
    const fix = correction.trim().slice(0, 4000);
    const { error } = await createClient()
      .from("answer_feedback")
      .insert({
        session_id: sessionId,
        rating,
        comment: note || null,
        correction: fix || null,
        answer: content.replace(/\s+/g, " ").trim().slice(0, 8000),
        path: routeOf(location.pathname),
      });
    setSending(false);
    if (error) {
      toast("Couldn't send that. Try again once you're signed in.", "error");
      return;
    }
    setSent(true);
    setOpen(false);
    track("answer_feedback.sent", { rating });
    toast("Thanks. That stays with Confu.");
  }

  return (
    <div>
      <div>
        <Markdown content={oneCiteNote(content)} onPage={onCite} live={!done} />
      </div>
      {done && (
        <div className="mt-1.5">
          <div
            className={`flex items-center gap-0.5 transition-opacity duration-150 ${
              latest || savedId || rating || open ? "" : "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/answer:opacity-100 [@media(hover:hover)]:focus-within:opacity-100"
            }`}
          >
            <IconButton label={copied ? "Copied Markdown & LaTeX" : "Copy Markdown & LaTeX"} onClick={() => void copy()}>
              {copied ? <CheckIcon /> : <CopyIcon />}
            </IconButton>
            {onRetry && (
              <IconButton label="Retry answer" onClick={onRetry}>
                <RetryIcon />
              </IconButton>
            )}
            <IconButton label="Helpful" pressed={rating === "up"} onClick={() => choose("up")}>
              <ThumbIcon />
            </IconButton>
            <IconButton label="Not quite" pressed={rating === "down"} onClick={() => choose("down")}>
              <ThumbIcon down />
            </IconButton>
            {onSave && (
              <button
                type="button"
                aria-pressed={Boolean(savedId)}
                onClick={() => (savedId ? onUnsave(savedId) : onSave())}
                title={savedId ? "Saved under Highlights, and the tutor keeps it in mind. Click to remove it." : "Save it under Highlights. The tutor keeps it in mind for the rest of this session."}
                className={`ml-1 flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium transition ${
                  savedId ? "text-ink" : "text-muted hover:bg-paper hover:text-ink"
                }`}
              >
                <BookmarkIcon filled={Boolean(savedId)} />
                {savedId ? "Saved" : "Save"}
              </button>
            )}
          </div>
          {open && !sent && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
              className="mt-2 space-y-2"
            >
              <label className="block">
                <span className={`${eyebrowClass} mb-1 block`}>Correction</span>
                <textarea
                  value={correction}
                  onChange={(e) => setCorrection(e.target.value)}
                  rows={3}
                  maxLength={4000}
                  placeholder="Write the right version. This is the useful part."
                  className="w-full resize-none rounded-lg border border-ink/25 bg-panel px-2.5 py-1.5 text-xs leading-relaxed outline-none placeholder:text-muted/70 focus:border-ink"
                />
              </label>
              <label className="block">
                <span className={`${eyebrowClass} mb-1 block`}>Comment</span>
                <textarea
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={2}
                  maxLength={2000}
                  placeholder="What was wrong, or what worked."
                  className="w-full resize-none rounded-lg border border-ink/25 bg-panel px-2.5 py-1.5 text-xs leading-relaxed outline-none placeholder:text-muted/70 focus:border-ink"
                />
              </label>
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs leading-snug text-muted">Stays with Confu. Not sold, and not used to train a model.</p>
                <button type="submit" disabled={sending} className="shrink-0 rounded-md border border-ink bg-ink px-2.5 py-1 text-xs font-medium text-on-ink disabled:opacity-40">
                  {sending ? "Sending…" : "Send"}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}

function IconButton({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`rounded-md p-1 transition ${pressed ? "bg-paper text-ink" : "text-muted hover:bg-paper hover:text-ink"}`}
    >
      {children}
    </button>
  );
}

function BookmarkIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill={filled ? "var(--brand)" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M18 21l-6-4.5L6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M5 12.5 9.5 17 19 7" />
    </svg>
  );
}

function RetryIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function ThumbIcon({ down = false }: { down?: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={down ? "rotate-180" : ""}>
      <path d="M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3z" />
      <path d="M7 11l3.2-6.1A1.7 1.7 0 0 1 13.6 4c.7.1 1.4.8 1.4 1.6V10h4.2a2 2 0 0 1 2 2.3l-.8 5.2A2 2 0 0 1 18.4 20H7" />
    </svg>
  );
}

function Thinking({ label }: { label: string }) {
  return (
    <div className="animate-fade flex items-center gap-2.5 text-sm text-muted">
      <span className="flex gap-1">
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 animate-pulse rounded-full bg-ink/70" style={{ animationDelay: `${i * 180}ms` }} />
        ))}
      </span>
      {label}
    </div>
  );
}


function PaperEmptyState({
  hasPaper,
  busy,
  onOpenXRay,
  onPick,
  onSend,
}: {
  hasPaper: boolean;
  busy: boolean;
  onOpenXRay: () => void;
  onPick: (id: string, run: () => void) => void;
  onSend: (req: SendRequest) => void;
}) {
  if (!hasPaper) {
    return (
      <div className="animate-enter py-4">
        <Eyebrow>Research co-reader</Eyebrow>
        <h3 className="mt-1 font-serif text-2xl">Think deeply with your papers</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Drop a PDF or paste an arXiv ID on the right to begin. Once a paper is open, hover any citation, figure, or equation to peek &amp; pin it, or select any dense paragraph to decode the intuition and math.
        </p>
      </div>
    );
  }

  const starters: { id: string; title: string; sub: string; run: () => void }[] = [
    {
      id: "paper_intuition",
      title: "Give me the deep intuition",
      sub: "The core trick in plain English, a concrete toy example, and what breaks without it",
      run: () => onSend({ action: "paper_intuition" }),
    },
    {
      id: "paper_math",
      title: "Decode the math on this page",
      sub: "Translate every symbol, track shapes, and walk through the equations step by step",
      run: () => onSend({ action: "paper_math" }),
    },
    {
      id: "paper_critique",
      title: "Play Reviewer #2",
      sub: "Surface hidden assumptions, questionable baselines, and missing ablations",
      run: () => onSend({ action: "paper_critique" }),
    },
    {
      id: "paper_followups",
      title: "What came after this paper?",
      sub: "Search live citations to see newer work that improved on or challenged it",
      run: () => onSend({ action: "paper_followups" }),
    },
  ];

  return (
    <div className="animate-enter py-2">
      <Eyebrow>Research co-reader</Eyebrow>
      <h3 className="mt-1 font-serif text-2xl">Start anywhere</h3>
      <ul className="mt-4 grid gap-2">
        {starters.map((s, i) => (
          <li key={s.id} className="animate-enter" style={{ animationDelay: `${60 + i * 50}ms` }}>
            <button
              type="button"
              disabled={busy}
              onClick={() => onPick(s.id, s.run)}
              className="group flex w-full items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3 text-left transition duration-200 ease-fluid hover:border-ink hover:shadow-hard-sm disabled:pointer-events-none disabled:opacity-50"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{s.title}</span>
                <span className="mt-0.5 block text-xs leading-snug text-muted">{s.sub}</span>
              </span>
              <span aria-hidden className="shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-ink">
                →
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>
          Hover <span className="font-mono text-ink">[14]</span>, <span className="font-mono text-ink">Fig. 2</span> or <span className="font-mono text-ink">Eq. (3)</span> in the PDF to peek &amp; pin.
        </span>
        <button type="button" onClick={onOpenXRay} className="whitespace-nowrap font-medium text-ink underline underline-offset-4 hover:opacity-70">
          Open X-Ray →
        </button>
      </div>
    </div>
  );
}

function ExamEmptyState({
  hasMaterial,
  busy,
  onOpenPractice,
  onPick,
  onSend,
}: {
  hasMaterial: boolean;
  busy: boolean;
  onOpenPractice: () => void;
  onPick: (id: string, run: () => void) => void;
  onSend: (req: SendRequest) => void;
}) {
  if (!hasMaterial) {
    return (
      <div className="animate-enter py-4">
        <Eyebrow>Exam study partner</Eyebrow>
        <h3 className="mt-1 font-serif text-2xl">Master your own syllabus, fast</h3>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Drop your lecture slides, notes, or past exam papers on the right. Build active-recall cram sheets, mask your own highlights directly on the PDF, and work through tough concepts with a TA who follows your exact notation.
        </p>
      </div>
    );
  }

  const starters: { id: string; title: string; sub: string; run: () => void }[] = [
    {
      id: "exam_hint",
      title: "Give me a hint (no spoilers)",
      sub: "Stuck on a past-paper problem or proof? Get only the first step or formula that unlocks it",
      run: () => onSend({ action: "exam_hint" }),
    },
    {
      id: "exam_model",
      title: "Break down an exam-ready answer",
      sub: "Key definitions, conditions, and step-by-step reasoning using your course notation",
      run: () => onSend({ action: "exam_model" }),
    },
    {
      id: "exam_quiz",
      title: "Give me an oral check on this page",
      sub: "One sharp open-ended TA question — answer in your own words, get direct critique",
      run: () => onSend({ action: "exam_quiz" }),
    },
    {
      id: "exam_traps",
      title: "Spot pitfalls & edge cases here",
      sub: "Subtle conditions, hidden assumptions, and mix-ups that quietly cost marks",
      run: () => onSend({ action: "exam_traps" }),
    },
  ];

  return (
    <div className="animate-enter py-2">
      <Eyebrow>Exam study partner</Eyebrow>
      <h3 className="mt-1 font-serif text-2xl">Start revising</h3>
      <ul className="mt-4 grid gap-2">
        {starters.map((s, i) => (
          <li key={s.id} className="animate-enter" style={{ animationDelay: `${60 + i * 50}ms` }}>
            <button
              type="button"
              disabled={busy}
              onClick={() => onPick(s.id, s.run)}
              className="group flex w-full items-center gap-3 rounded-xl border border-line bg-panel px-4 py-3 text-left transition duration-200 ease-fluid hover:border-ink hover:shadow-hard-sm disabled:pointer-events-none disabled:opacity-50"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{s.title}</span>
                <span className="mt-0.5 block text-xs leading-snug text-muted">{s.sub}</span>
              </span>
              <span aria-hidden className="shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-ink">
                →
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>Highlight key lines in the PDF, then press <span className="font-mono text-ink">m</span> for Recall Mask.</span>
        <button type="button" onClick={onOpenPractice} className="whitespace-nowrap font-medium text-ink underline underline-offset-4 hover:opacity-70">
          Open Cram Sheet →
        </button>
      </div>
    </div>
  );
}

// Shown automatically at the top of chat while a local in-browser model is
// downloading weights into CacheStorage or warming up on WebGPU.
function LocalDownloadBanner() {
  const llm = useLocalLlm();
  if (llm.status !== "downloading" && llm.status !== "loading") return null;
  const spec = findLocalModel(llm.selectedId);
  const name = spec?.name ?? "Local AI";
  return (
    <div className="shrink-0 border-b border-ink bg-brand-faint px-4 py-2.5 text-xs" role="status" aria-live="polite">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate font-medium text-ink">
          {llm.status === "loading" ? `Initializing ${name} on GPU…` : `Downloading ${name}…`}
        </span>
        <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-ink">{llm.pct}%</span>
      </div>
      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full border border-ink/20 bg-panel">
        <div
          className="h-full bg-ink transition-[width] duration-200 ease-[var(--ease-out)]"
          style={{ width: `${Math.max(llm.pct, llm.status === "loading" ? 99 : 2)}%` }}
        />
      </div>
      <div className="mt-1 flex items-center justify-between gap-2 font-mono text-[10px] text-muted">
        <span className="truncate">
          {llm.totalBytes > 0 ? `${formatBytes(llm.loadedBytes)} / ${formatBytes(llm.totalBytes)}` : "Connecting to Hugging Face…"}
          {llm.activeFile ? ` · ${llm.activeFile}` : ""}
        </span>
        <button type="button" onClick={unloadLocalModel} className="shrink-0 text-ink underline underline-offset-2 hover:text-danger">
          Cancel
        </button>
      </div>
    </div>
  );
}
