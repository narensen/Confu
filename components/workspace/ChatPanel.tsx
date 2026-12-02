"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "@/components/dialogs";
import { eyebrowClass, Eyebrow } from "@/components/ui";
import { JSON_HEADERS } from "@/lib/ai-errors";
import { createClient } from "@/lib/supabase/client";
import { routeOf, track } from "@/lib/telemetry";
import { ACTION_LABELS } from "@/lib/tutor/format";
import { oneCiteNote } from "@/lib/tutor/keep-cited";
import { answerKey } from "@/lib/tutor/saved";
import type { ChatMessage, GroupSummary, LearnerMemory, PlanTopic, SavedAnswer, SessionDoc, SessionKind, StudyPlan } from "@/lib/types";
import { Markdown } from "./Markdown";
import { StartHere } from "./StartHere";
import type { CiteFiles, SendRequest } from "./Workspace";

type Props = {
  sessionId: string;
  messages: ChatMessage[];
  busy: string | null;
  plan: StudyPlan | null;
  docs: SessionDoc[];
  groups?: GroupSummary[];
  memory?: LearnerMemory;
  activeTopic: PlanTopic | null;
  topics: PlanTopic[];
  onSend: (req: SendRequest) => void;
  onStop?: () => void; // only while an answer is being written
  onJump: (page: number, docId?: string | null) => void;
  onCite: (page: number, docLabel?: string) => void;
  onOpenPlan: () => void;
  kind: SessionKind;
  citeMode: boolean;
  onCiteMode: (on: boolean) => void;
  citeFiles: CiteFiles | null;
  guided: boolean;
  onGuided: (on: boolean) => void;
  replySources?: Record<string, string>;
  activeDocId: string | null;
  reading: string | null; // "D1 · p. 2": the page the tutor reads along with
  paperFocus: { label: string; title: string; done: number; target: number } | null;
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
const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;

const noSubscribe = () => () => {};
let clientNowSnapshot = 0;
function getClientNow() {
  if (!clientNowSnapshot) clientNowSnapshot = Date.now();
  return clientNowSnapshot;
}

export function ChatPanel({
  sessionId,
  messages,
  busy,
  plan,
  docs,
  groups = [],
  memory,
  activeTopic,
  topics,
  onSend,
  onStop,
  onJump,
  onCite,
  onOpenPlan,
  onOpenPaper,
  kind,
  citeMode,
  onCiteMode,
  citeFiles,
  guided,
  onGuided,
  replySources,
  activeDocId,
  reading,
  paperFocus,
  saved,
  onSaveAnswer,
  onUnsaveAnswer,
}: Props) {
  const savedIds = useMemo(() => new Map(saved.map((s) => [answerKey(s.answer), s.id])), [saved]);
  const topicDoc = docs.find((d) => d.id === activeTopic?.document_id);
  const activeDoc = docs.find((d) => d.id === activeDocId) ?? null;
  const attachedGroups = useMemo(() => groups.filter((g) => g.session_ids.includes(sessionId)), [groups, sessionId]);
  const [draft, setDraft] = useState("");
  const [scratchOpen, setScratchOpen] = useState(false);
  const [scratch, setScratch] = useState("");
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);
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
  const nowMs = useSyncExternalStore(noSubscribe, getClientNow, () => 0);

  // "Welcome back" 2-min warm-up card when returning after >12h with prior history.
  const lastInitialTime = messages[initialCount - 1]?.created_at;
  const showWelcomeBack = Boolean(
    !welcomeDismissed &&
      initialCount > 0 &&
      nowMs > 0 &&
      lastInitialTime &&
      nowMs - new Date(lastInitialTime).getTime() >= TWELVE_HOURS_MS,
  );
  const shakyItems = useMemo(
    () => [...(memory?.misconceptions ?? []), ...(memory?.struggling ?? [])].slice(0, 2),
    [memory],
  );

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

  function submit() {
    const text = draft.trim();
    if (!text || busy) return;
    onSend({ action: "chat", message: text });
    setDraft("");
    stick.current = true;
  }

  function submitScratch() {
    const work = scratch.trim();
    if (!work || busy) return;
    onSend({
      action: "chat",
      message: `Check my work step by step. Tell me what is right and pinpoint the exact first step where anything goes wrong (don't rewrite the whole solution unless needed):\n\n\`\`\`\n${work}\n\`\`\``,
    });
    setScratch("");
    setScratchOpen(false);
    stick.current = true;
  }

  function runWarmup() {
    setWelcomeDismissed(true);
    const focusBits = [
      reading ? `I left off around ${reading}.` : "",
      shakyItems.length ? `Previously shaky topics: ${shakyItems.join("; ")}.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    onSend({
      action: "quiz",
      message: `Give me a quick 2-minute warm-up: 2 short active-recall questions to refresh where I left off before I continue. ${focusBits}`.trim(),
    });
  }

  function synthesizeGroup(group: GroupSummary) {
    const groupDocIds = group.document_ids.filter((id) => docs.some((d) => d.id === id));
    if (!groupDocIds.length || busy) return;
    citeFiles?.onPickIds(groupDocIds);
    onSend({
      action: "chat",
      documentIds: groupDocIds,
      message: `Synthesize the core ideas across the "${group.name}" chapter group: how the chapters connect, key themes or formulas that recur, and any subtle contrasts worth remembering.`,
    });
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
    quicks.push({ id: "practice", label: "Practise questions", hint: "Exam-style questions from your notes", run: onOpenPlan });
  } else if (kind === "paper" && paperFocus) {
    quicks.push({ id: "passes", label: paperFocus.done >= paperFocus.target ? "Review the passes" : `Pass ${Math.min(3, paperFocus.done + 1)}`, hint: "Read this paper in passes", run: onOpenPaper ?? onOpenPlan });
  }
  if (reading) {
    quicks.push({ id: "explain_page", label: "Explain this page", hint: `What ${reading} says, in plain words`, run: () => onSend({ action: "chat", message: EXPLAIN_PAGE }) });
    if (kind !== "study" || !studyTopic) quicks.push({ id: "summarize_page", label: "Summarize this page", hint: `The main points of ${reading}`, run: () => onSend({ action: "chat", message: SUMMARIZE_PAGE }) });
  }

  return (
    <div className="flex h-full min-w-0 flex-col">
      {paperFocus && (
        <div className="flex shrink-0 items-center gap-3 border-b border-line bg-paper px-5 py-2.5 text-xs">
          <span className={eyebrowClass}>Reading</span>
          <button onClick={onOpenPaper ?? onOpenPlan} className="min-w-0 flex-1 truncate text-left font-medium hover:underline" title={paperFocus.title}>
            {paperFocus.label} · {paperFocus.title}
          </button>
          <span className="shrink-0 font-mono text-muted">
            {paperFocus.done >= paperFocus.target ? `done (pass ${paperFocus.target})` : `pass ${Math.min(3, paperFocus.done + 1)} of ${paperFocus.target}`}
          </span>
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

      {/* Welcome-back 2-minute warm-up card when returning after >12h */}
      {showWelcomeBack && (
        <div className="animate-enter shrink-0 border-b border-line bg-brand-faint px-4 py-3 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[10px] font-medium tracking-widest text-muted uppercase">Welcome back</p>
              <p className="mt-0.5 leading-relaxed text-ink">
                {reading ? `Last spot: ${reading}` : "Ready to pick up where you left off"}
                {shakyItems.length > 0 ? ` · Revisit: ${shakyItems.join(", ")}` : ""}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setWelcomeDismissed(true)}
              aria-label="Dismiss welcome back card"
              className="rounded px-1.5 py-0.5 text-muted hover:bg-paper hover:text-ink"
            >
              ✕
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={runWarmup}
              className="rounded-md border border-ink bg-ink px-2.5 py-1 text-xs font-medium text-on-ink transition hover:-translate-y-px disabled:opacity-40"
            >
              2-min warm-up
            </button>
            {activeDoc && (
              <button
                type="button"
                onClick={() => {
                  setWelcomeDismissed(true);
                  onJump(activeDoc.lastPage || 1, activeDoc.id);
                }}
                className="rounded-md border border-ink/30 bg-panel px-2.5 py-1 text-xs font-medium text-ink transition hover:border-ink"
              >
                Jump to {docs.length > 1 ? `${activeDoc.label} ` : ""}p. {activeDoc.lastPage || 1}
              </button>
            )}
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
          className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto px-5 py-6 @5xl:px-10"
        >
          {/* A reading column beside the page. With the tutor across the whole
              screen (the panel is 64rem or wider only then), it uses the screen. */}
          <div className="mx-auto w-full max-w-3xl space-y-6 @5xl:max-w-[96rem]">
            {messages.length === 0 &&
              (kind === "paper" ? (
                <PaperEmptyState onOpenPasses={onOpenPlan} />
              ) : kind === "exam" ? (
                <ExamEmptyState onOpenPractice={onOpenPlan} />
              ) : (
                // The open Up next card already offers "Teach me instead".
                <StudyEmptyState quicks={nextOpen && studyTopic ? quicks.filter((q) => q.id !== "teach") : quicks} busy={Boolean(busy)} onPick={quick} />
              ))}
            {messages.map((m, i) => {
              const isNew = i >= initialCount;
              return m.role === "user" ? (
                <div key={m.id} className={`flex justify-end pl-8 ${isNew ? "animate-enter" : ""}`}>
                  <div className="min-w-0 max-w-[85%] rounded-2xl rounded-br-md border border-line bg-paper px-4 py-2.5 text-sm">
                    {m.action !== "chat" && <p className="mb-1 text-xs font-medium text-muted">{ACTION_LABELS[m.action]}</p>}
                    <Markdown content={m.content} onPage={onCite} />
                  </div>
                </div>
              ) : (
                <div key={m.id} className={`group/answer pr-2 ${isNew ? "animate-enter" : ""}`}>
                  {m.content ? (
                    <div className={busy && m === last ? "is-streaming" : ""}>
                      <AnswerBody
                        sessionId={sessionId}
                        content={m.content}
                        sourceBadge={replySources?.[m.id]}
                        onCite={onCite}
                        onAskFollowUp={(term) => {
                          setDraft(`Can you explain "${term}" in more detail?`);
                          inputRef.current?.focus();
                        }}
                        done={!(busy && m === last)}
                        latest={m === last}
                        savedId={savedIds.get(answerKey(m.content)) ?? null}
                        onSave={m.content.startsWith("⚠️") ? undefined : () => onSaveAnswer(m)}
                        onUnsave={onUnsaveAnswer}
                      />
                    </div>
                  ) : (
                    <Thinking label={busy ?? "Thinking…"} />
                  )}
                </div>
              );
            })}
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
        {/* Step-by-step Scratchpad ("Check my work") */}
        <div className="disclosure" data-open={scratchOpen ? "true" : "false"} aria-hidden={!scratchOpen}>
          <div inert={!scratchOpen}>
            <div className="mb-2 rounded-xl border border-ink/30 bg-paper p-2.5">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className={eyebrowClass}>Scratchpad · check my work</span>
                <button
                  type="button"
                  onClick={() => setScratchOpen(false)}
                  className="text-xs text-muted hover:text-ink"
                >
                  Hide
                </button>
              </div>
              <textarea
                value={scratch}
                onChange={(e) => setScratch(e.target.value)}
                rows={4}
                placeholder="Write your derivation, proof steps, explanation, or code snippet…"
                className="w-full resize-y rounded-lg border border-line bg-panel px-2.5 py-2 font-mono text-xs leading-relaxed outline-none placeholder:font-sans placeholder:text-muted/70 focus:border-ink"
              />
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted">The tutor pinpoints the first step that goes wrong.</span>
                <button
                  type="button"
                  disabled={!scratch.trim() || Boolean(busy)}
                  onClick={submitScratch}
                  className="rounded-md border border-ink bg-ink px-2.5 py-1 text-xs font-medium text-on-ink transition hover:-translate-y-px disabled:opacity-40"
                >
                  Check my step
                </button>
              </div>
            </div>
          </div>
        </div>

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
        {/* A flat pill: the box, and the send button inside it (Stop while the tutor writes). */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="tutor-composer flex items-end gap-1.5 rounded-[22px] border py-1.5 pr-1.5 pl-4 transition-[border-color] duration-150 ease-fluid"
        >
          <textarea
            ref={inputRef}
            id="tutor-input"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            rows={1}
            aria-label="Message the tutor"
            placeholder={
              guided
                ? "Guided mode: ask a problem and get step-by-step hints…"
                : citeFiles
                  ? "Ask about the files you've turned on…"
                  : "Ask anything, about your files or beyond them…"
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
            <button disabled={!draft.trim() || Boolean(busy)} aria-label="Send" title="Send (Enter)" className="tutor-send flex size-9 shrink-0 items-center justify-center rounded-full">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 19V5M6 11l6-6 6 6" />
              </svg>
            </button>
          )}
        </form>
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-2">
          {reading && (
            <span title="The tutor answers with the page you're on in mind" className="min-w-0 truncate font-mono text-xs text-muted">
              Reading {reading}
            </span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              aria-pressed={guided}
              onClick={() => onGuided(!guided)}
              title={
                guided
                  ? "Guided mode ON: gives hints and checks your steps without spoiling the full solution"
                  : "Turn on Guided mode: get step-by-step hints instead of full spoilers"
              }
              className={`rounded-md border px-1.5 py-0.5 text-xs font-medium transition ${
                guided ? "border-ink bg-brand-soft text-ink" : "border-transparent text-muted hover:bg-paper hover:text-ink"
              }`}
            >
              Guided
            </button>
            <button
              type="button"
              aria-expanded={scratchOpen}
              onClick={() => setScratchOpen((v) => !v)}
              title="Open scratchpad to write a derivation or code and have the tutor check your step"
              className={`rounded-md border px-1.5 py-0.5 text-xs font-medium transition ${
                scratchOpen ? "border-ink bg-paper text-ink" : "border-transparent text-muted hover:bg-paper hover:text-ink"
              }`}
            >
              Scratchpad
            </button>
            <SourcesPicker
              docs={docs}
              groups={attachedGroups}
              activeDocId={activeDocId}
              citeFiles={citeFiles}
              citeMode={citeMode}
              onCiteMode={onCiteMode}
              onSynthesizeGroup={synthesizeGroup}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

// Where answers may come from, in one place: which files / chapter groups,
// and whether every answer has to cite a page.
function SourcesPicker({
  docs,
  groups,
  activeDocId,
  citeFiles,
  citeMode,
  onCiteMode,
  onSynthesizeGroup,
}: {
  docs: SessionDoc[];
  groups: GroupSummary[];
  activeDocId: string | null;
  citeFiles: CiteFiles | null;
  citeMode: boolean;
  onCiteMode: (on: boolean) => void;
  onSynthesizeGroup: (group: GroupSummary) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const ids = citeFiles?.ids ?? [];
  const on = new Set(ids);
  const one = ids.length === 1 ? docs.find((d) => d.id === ids[0]) : null;
  const matchedGroup =
    citeFiles && groups.length
      ? groups.find((g) => {
          const valid = g.document_ids.filter((id) => docs.some((d) => d.id === id));
          return valid.length > 0 && valid.length === ids.length && valid.every((id) => on.has(id));
        })
      : null;
  const files = !citeFiles
    ? null
    : matchedGroup
      ? matchedGroup.name
      : ids.length === docs.length
        ? "All files"
        : one
          ? one.label
          : `${ids.length} files`;
  const summary = [files, citeMode ? "must cite" : null].filter(Boolean).join(" · ") || "Settings";
  const showAll = citeFiles ? ids.length < docs.length : false;
  const showOpenOnly = Boolean(citeFiles?.custom && activeDocId);
  const nonEmptyGroups = groups.filter((g) => g.document_ids.some((id) => docs.some((d) => d.id === id)));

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
        <span className="max-w-28 truncate font-medium text-ink">{summary}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden className={`shrink-0 transition-transform duration-200 ease-fluid ${open ? "rotate-180" : ""}`}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Sources"
          className="animate-pop absolute right-0 bottom-full z-30 mb-1.5 w-76 max-w-[min(19rem,calc(100vw-2.5rem))] origin-bottom-right overflow-hidden rounded-xl border border-ink bg-panel shadow-hard"
        >
          {citeFiles && nonEmptyGroups.length > 0 && (
            <div className="border-b border-line px-3 py-2">
              <p className={`${eyebrowClass} mb-1.5`}>Cite a group</p>
              <div className="space-y-1">
                {nonEmptyGroups.map((g) => {
                  const groupDocIds = g.document_ids.filter((id) => docs.some((d) => d.id === id));
                  const active = groupDocIds.length === ids.length && groupDocIds.every((id) => on.has(id));
                  return (
                    <div key={g.id} className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => citeFiles.onPickIds(groupDocIds)}
                        className={`flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border px-2 py-1 text-left text-xs transition ${
                          active ? "border-ink bg-ink text-on-ink" : "border-line bg-paper text-ink hover:border-ink"
                        }`}
                      >
                        <span className="truncate font-medium">{g.name}</span>
                        <span className={`shrink-0 font-mono text-[10px] ${active ? "text-on-ink/70" : "text-muted"}`}>
                          {groupDocIds.length}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          onSynthesizeGroup(g);
                        }}
                        title={`Synthesize and compare chapters in ${g.name}`}
                        className="shrink-0 rounded-lg border border-line px-2 py-1 text-[11px] text-muted transition hover:border-ink hover:text-ink"
                      >
                        Synthesize
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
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
              <div role="listbox" aria-multiselectable="true" aria-label="Files the tutor may cite" className="max-h-52 overflow-y-auto p-1">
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

function AnswerBody({
  sessionId,
  content,
  sourceBadge,
  onCite,
  onAskFollowUp,
  done,
  latest,
  savedId,
  onSave,
  onUnsave,
}: {
  sessionId: string;
  content: string;
  sourceBadge?: string;
  onCite: (page: number, docLabel?: string) => void;
  onAskFollowUp: (term: string) => void;
  done: boolean;
  latest: boolean; // the newest answer keeps its actions in view; older ones show them on hover
  savedId: string | null;
  onSave?: () => void; // absent for an error notice
  onUnsave: (id: string) => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);
  const [rating, setRating] = useState<"up" | "down" | null>(null);
  const [open, setOpen] = useState(false);
  const [comment, setComment] = useState("");
  const [correction, setCorrection] = useState("");
  const [sent, setSent] = useState(false);
  const [sending, setSending] = useState(false);

  // Inline term lookup popover when selecting a short phrase inside this reply.
  const [pickedTerm, setPickedTerm] = useState<{ term: string; context: string } | null>(null);
  const [defState, setDefState] = useState<{ term: string; loading: boolean; text?: string; grounded?: boolean; error?: string } | null>(null);

  function checkSelection() {
    if (!done || !body.current) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return setPickedTerm(null);
    const text = sel.toString().replace(/\s+/g, " ").trim();
    if (text.length < 2 || text.length > 64) return setPickedTerm(null);
    if (!sel.anchorNode || !body.current.contains(sel.anchorNode)) return setPickedTerm(null);
    const context = (sel.anchorNode.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
    setPickedTerm({ term: text, context });
  }

  async function lookupTerm(term: string, context: string) {
    setPickedTerm(null);
    setDefState({ term, loading: true });
    try {
      const res = await fetch("/api/define", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ sessionId, term, context }),
      });
      const json = (await res.json().catch(() => ({}))) as { definition?: string; grounded?: boolean; error?: string };
      if (!res.ok || !json.definition) {
        setDefState({ term, loading: false, error: json.error || "Couldn't define that right now." });
        return;
      }
      setDefState({ term, loading: false, text: json.definition, grounded: json.grounded });
    } catch {
      setDefState({ term, loading: false, error: "Couldn't reach Confu." });
    }
  }

  async function copy() {
    const text = body.current?.innerText.replace(/\n{3,}/g, "\n\n").trim();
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
      <div ref={body} onMouseUp={checkSelection}>
        <Markdown content={oneCiteNote(content)} onPage={onCite} live={!done} />
      </div>

      {/* Inline quick-define trigger for selected terms */}
      {pickedTerm && (
        <div className="animate-pop mt-1.5 flex items-center gap-2">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void lookupTerm(pickedTerm.term, pickedTerm.context)}
            className="inline-flex items-center gap-1.5 rounded-full border border-ink bg-panel px-2.5 py-1 text-xs font-medium text-ink shadow-hard-sm transition hover:bg-paper"
          >
            <span>Quick define “{pickedTerm.term.slice(0, 28)}{pickedTerm.term.length > 28 ? "…" : ""}”</span>
          </button>
          <button
            type="button"
            onClick={() => setPickedTerm(null)}
            className="text-xs text-muted hover:text-ink"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Inline term popover card */}
      {defState && (
        <div className="animate-pop mt-2 rounded-xl border border-ink bg-paper p-3 text-xs shadow-hard-sm">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-medium text-ink">{defState.term}</span>
              {defState.grounded && (
                <span className="rounded border border-ink/25 bg-panel px-1.5 py-px font-mono text-[10px] text-muted">
                  From your PDFs
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setDefState(null)}
              aria-label="Close definition"
              className="rounded px-1 text-muted hover:text-ink"
            >
              ✕
            </button>
          </div>
          {defState.loading ? (
            <p className="mt-1.5 text-muted">Looking up…</p>
          ) : defState.error ? (
            <p className="mt-1.5 text-danger">{defState.error}</p>
          ) : (
            <>
              <div className="mt-1.5 leading-relaxed text-ink/90">
                <Markdown content={defState.text ?? ""} onPage={onCite} className="prose-tutor prose-compact" />
              </div>
              <button
                type="button"
                onClick={() => {
                  const t = defState.term;
                  setDefState(null);
                  onAskFollowUp(t);
                }}
                className="mt-2 text-xs font-medium text-muted underline underline-offset-2 hover:text-ink"
              >
                Ask more in chat →
              </button>
            </>
          )}
        </div>
      )}

      {done && (
        <div className="mt-1.5">
          <div
            className={`flex flex-wrap items-center gap-0.5 transition-opacity duration-150 ${
              latest || savedId || rating || open || sourceBadge ? "" : "[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/answer:opacity-100 [@media(hover:hover)]:focus-within:opacity-100"
            }`}
          >
            <IconButton label={copied ? "Copied" : "Copy"} onClick={() => void copy()}>
              {copied ? <CheckIcon /> : <CopyIcon />}
            </IconButton>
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
            {sourceBadge && (
              <span className="ml-auto rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[10px] text-muted">
                {sourceBadge}
              </span>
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


function PaperEmptyState({ onOpenPasses }: { onOpenPasses: () => void }) {
  const items = [
    ["Pass 1, bird's-eye view", "Title, abstract, introduction, headings, conclusion. Answer the five Cs and decide if the paper deserves more."],
    ["Pass 2, the content", "Read it properly but skip the proofs. Scrutinise the figures, then explain the main idea and its evidence."],
    ["Pass 3, virtual re-implementation", "Rebuild it from its assumptions. The hidden assumptions and gaps you find are your research ideas."],
  ];
  return (
    <div className="animate-enter py-4">
      <Eyebrow>Paper session</Eyebrow>
      <h3 className="mt-1 font-serif text-2xl">Read papers in three passes</h3>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Each pass goes deeper, and you stop as soon as you have what you need. Most papers only need the first.
      </p>
      <ol className="mt-5 space-y-4">
        {items.map(([title, body], i) => (
          <li key={title} className="animate-enter flex gap-3 text-sm" style={{ animationDelay: `${100 + i * 80}ms` }}>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line bg-paper font-mono text-xs">{i + 1}</span>
            <p className="leading-relaxed text-muted">
              <span className="font-medium text-ink">{title}.</span> {body}
            </p>
          </li>
        ))}
      </ol>
      <button onClick={onOpenPasses} className="mt-6 text-sm font-medium underline underline-offset-4 transition hover:opacity-70">
        Set your research goal and triage your papers →
      </button>
    </div>
  );
}

function ExamEmptyState({ onOpenPractice }: { onOpenPractice: () => void }) {
  return (
    <div className="animate-enter py-4">
      <Eyebrow>Exam prep</Eyebrow>
      <h3 className="mt-1 font-serif text-2xl">Ask anything from your notes</h3>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Select text in your PDF to ask about it. Answers come from your own course material, with page references, and show how to write it in the exam.
      </p>
      <button onClick={onOpenPractice} className="mt-5 text-sm font-medium underline underline-offset-4 transition hover:opacity-70">
        Or test yourself with practice questions →
      </button>
    </div>
  );
}
