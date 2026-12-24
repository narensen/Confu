"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { FIELDS, type Field, type FieldId } from "./fields";

// Static miniatures of the real product for the landing page, drawn with the
// app's own styles. Purely decorative: hidden from assistive tech. One pill
// row switches them all to the visitor's field.

let picked: FieldId = "medicine";
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
function useField(): Field {
  const id = useSyncExternalStore(subscribe, () => picked, () => "medicine" as FieldId);
  return FIELDS.find((f) => f.id === id) ?? FIELDS[0];
}

export function FieldPicker({ className = "" }: { className?: string }) {
  const field = useField();
  return (
    <div role="group" aria-label="See it in your field" className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      <span className="mr-1 font-mono text-xs text-muted">See it in your field</span>
      {FIELDS.map((f) => (
        <button
          key={f.id}
          type="button"
          aria-pressed={f.id === field.id}
          onClick={() => {
            picked = f.id;
            listeners.forEach((fn) => fn());
          }}
          className={`rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
            f.id === field.id ? "border-ink bg-ink text-on-ink" : "border-ink/25 bg-panel text-muted hover:border-ink hover:text-ink"
          }`}
        >
          {f.name}
        </button>
      ))}
    </div>
  );
}

function Line({ w = "100%", tone = "bg-line" }: { w?: string; tone?: string }) {
  return <div className={`h-1.5 rounded-full ${tone}`} style={{ width: w }} />;
}

function Chip({ children, dark, dashed }: { children: ReactNode; dark?: boolean; dashed?: boolean }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded border px-1.5 py-px font-mono text-[10px] ${
        dark ? "border-ink bg-ink text-on-ink" : dashed ? "border-dashed border-ink/50" : "border-ink/40"
      }`}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------- hero mock */

// The session as it is now: tutor on the left, the PDF in the middle, the
// small tool bar on the right edge, and the selection toolbar over the page.
export function WorkspaceMock() {
  const f = useField();
  return (
    <div aria-hidden className="relative select-none">
      <div className="overflow-hidden rounded-2xl border border-ink bg-panel shadow-[8px_8px_0_0_var(--ink)]">
        {/* app bar: back to the library, the session's title */}
        <div className="flex items-center gap-2 border-b border-ink px-4 py-2.5 text-xs">
          <span className="text-muted">‹</span>
          <span className="font-serif text-sm font-semibold">
            Confu<span className="text-brand">.</span>
          </span>
          <span className="truncate border-l border-line pl-2 font-medium">{f.session}</span>
          <span className="ml-auto flex size-6 shrink-0 items-center justify-center rounded-full bg-brand font-serif text-xs">A</span>
        </div>

        {/* Tall enough for the longest field, so switching never moves the page. */}
        <div className="grid grid-cols-1 md:min-h-[24.5rem] md:grid-cols-[1fr_1.15fr]">
          {/* tutor */}
          <div className="flex min-h-72 flex-col gap-3 border-b border-ink p-4 md:border-r md:border-b-0">
            <div className="flex items-center gap-2 border-b border-line pb-2 text-xs">
              <span className="font-medium">Tutor</span>
              <span className="rounded-md bg-paper px-1.5 py-0.5 whitespace-nowrap text-muted">Free local AI ▾</span>
              <span className="ml-auto truncate text-muted">{f.topic}</span>
            </div>
            <div key={`q-${f.id}`} data-mock="bubble" className="animate-fade ml-6 rounded-xl rounded-br-sm border border-ink p-2.5 text-xs">
              <p className="border-l-2 border-ink pl-2 text-muted">{f.quote}</p>
              <p className="mt-1.5">{f.question}</p>
            </div>
            <div key={`a-${f.id}`} data-mock="answer" className="animate-fade space-y-1.5 text-xs leading-relaxed">
              <p>
                {f.answer} <span className="rounded bg-paper px-1 font-mono underline">{f.page}</span>.
              </p>
              <p className="font-medium">
                {f.check}
                <span className="ml-0.5 inline-block h-3 w-1.5 translate-y-0.5 animate-pulse bg-ink" />
              </p>
            </div>
            <div className="mt-auto rounded-lg border border-line px-2.5 py-2 text-xs text-muted">Ask about this page…</div>
          </div>

          {/* pdf */}
          <div className="relative bg-viewer p-4 pr-10">
            <div className="flex gap-1 pb-2 text-xs">
              <span className="truncate rounded-t border border-b-0 border-ink/20 bg-panel px-2 py-1">{f.tabs[0]}</span>
              <span className="shrink-0 px-2 py-1 text-muted">{f.tabs[1]}</span>
            </div>
            <div key={`p-${f.id}`} className="animate-fade min-h-64 space-y-2 border border-ink/20 bg-[#ffffff] p-4 text-xs leading-relaxed text-neutral-900">
              <Line w="45%" tone="bg-neutral-900/70" />
              <p className="text-neutral-900/80">
                {f.passage[0]}
                <span data-mock="mark" className="bg-[linear-gradient(rgba(253,216,53,0.55),rgba(253,216,53,0.55))] bg-no-repeat">
                  {f.passage[1]}
                </span>
                {f.passage[2]}
              </p>
              <Line />
              <Line w="88%" />
              <div className="relative mt-9 h-24 border border-neutral-900/20">
                <svg viewBox="0 0 200 70" className="h-full w-full">
                  {f.figure}
                </svg>
              </div>
              <Line w="76%" />
            </div>

            {/* selection toolbar */}
            <div data-mock="popover" data-float className="absolute top-[41%] left-[6%] flex items-center gap-0.5 rounded-lg border border-ink bg-panel p-1 text-xs shadow-[3px_3px_0_0_var(--ink)]">
              <span className="rounded bg-ink px-1.5 py-1 font-medium text-panel">Ask</span>
              <span className="px-1.5 py-1">{f.tools[0]}</span>
              <span className="hidden px-1.5 py-1 lg:inline">{f.tools[1]}</span>
              <span className="mx-0.5 h-4 w-px bg-line" />
              <span className="size-3 rounded-full bg-brand" />
              <span className="size-3 rounded-full bg-sky-300" />
            </div>

            {/* the tool bar on the right edge: Plan, Highlights, Progress, Files */}
            <div className="absolute top-1/2 right-2 flex -translate-y-1/2 flex-col gap-1 rounded-lg border border-ink/30 bg-panel p-1">
              {["M4 6h16M4 12h10M4 18h7", "M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z", "M3 3v18h18M7 15l4-4 3 3 5-6", "M6 2h9l5 5v15H6z"].map((d) => (
                <span key={d} className="flex size-6 items-center justify-center text-muted">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d={d} />
                  </svg>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ mode mocks */

export function PlanMock() {
  const f = useField();
  return (
    <div aria-hidden className="space-y-1.5">
      <p className="font-mono text-[9px] tracking-widest text-muted uppercase">Phase 01 · Foundations</p>
      {[
        { n: "✓", tag: <Chip>D1 pp. 3–8</Chip>, done: true },
        { n: "2", tag: <Chip dashed>Beyond your files</Chip>, focus: true },
        { n: "3", tag: <Chip>D2 pp. 21–26</Chip> },
      ].map((r, i) => (
        <div key={r.n} data-mock-item className={`flex items-center gap-2 rounded-lg border bg-panel px-2.5 py-2 ${r.focus ? "border-ink shadow-[2px_2px_0_0_var(--ink)]" : "border-line"}`}>
          <span className={`flex size-5 shrink-0 items-center justify-center rounded-full border font-mono text-[9px] ${r.done ? "border-ink bg-ink text-on-ink" : "border-ink"}`}>{r.n}</span>
          <div className="min-w-0 flex-1">
            <p className={`truncate text-[11px] ${r.done ? "text-muted line-through" : "font-medium"}`}>{f.plan[i]}</p>
            <div className="mt-1 flex items-center gap-1.5 text-[9px] text-muted">{r.tag} Due Nov 12</div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ExamMock() {
  const { exam } = useField();
  return (
    <div aria-hidden className="space-y-1.5">
      <div data-mock-item className="flex items-center justify-between rounded-md border border-ink/40 bg-panel px-2 py-1.5 font-mono text-[10px]">
        <span>5 days to exam</span>
        <Chip dark>Mask on</Chip>
      </div>
      <div data-mock-item className="rounded-md border border-ink bg-brand-faint px-2.5 py-2 text-[10px] leading-snug">
        <div className="flex items-center justify-between font-mono text-[9px] text-muted uppercase">
          <span>{exam.card}</span>
          <span>Tap to reveal</span>
        </div>
        <p className="mt-1 font-medium">{exam.term}</p>
        <div className="mt-1.5 h-3 w-4/5 rounded bg-ink/85" />
      </div>
      {exam.rows.map(([tag, title, status], i) => (
        <div key={i} data-mock-item className="flex items-center gap-2 rounded-md border border-line bg-panel px-2 py-1.5">
          <Chip dark={tag === "Core"}>{tag}</Chip>
          <p className="min-w-0 flex-1 truncate text-[10px] font-medium">{title}</p>
          <span className="shrink-0 font-mono text-[9px] text-muted">{status}</span>
        </div>
      ))}
    </div>
  );
}

export function PaperMock() {
  const { paper } = useField();
  return (
    <div aria-hidden className="space-y-1.5">
      <div data-mock-item className="flex items-center justify-between gap-2 rounded-md border border-ink/40 bg-panel px-2 py-1.5 font-mono text-[10px]">
        <span className="truncate">{paper.id}</span>
        <Chip dark>X-Ray ready</Chip>
      </div>
      <div data-mock-item className="rounded-md border border-ink bg-brand-faint px-2.5 py-2 text-[10px] leading-snug">
        <span className="font-mono text-[9px] tracking-wider text-muted uppercase">{paper.peek}</span>
        <p className="mt-1 min-h-[2.75em] font-medium">{paper.text}</p>
      </div>
      {["Reading", "Read", "To read"].map((st, i) => (
        <div key={st} data-mock-item className="flex items-center gap-2 rounded-md border border-line bg-panel px-2 py-1.5">
          <Chip dark={i === 0}>D{i + 1}</Chip>
          <p className="min-w-0 flex-1 truncate text-[10px] font-medium">{paper.rows[i]}</p>
          <span className="font-mono text-[9px] text-muted">{st}</span>
        </div>
      ))}
    </div>
  );
}
