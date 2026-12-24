"use client";

import katex from "katex";
import { useEffect, useMemo, useRef, useState } from "react";
import { buttonClass, ghostButtonClass, inputClass, Eyebrow } from "@/components/ui";
import { JSON_HEADERS, notifyAiUsed, readAiError } from "@/lib/ai-errors";
import {
  nextPaperStatus,
  paperNoteText,
  paperStatus,
  STATUS_LABEL,
  statusPatch,
  type PaperReview,
  type PaperStatus,
  type PaperXRay,
} from "@/lib/paper";
import type { PaperMeta } from "@/lib/pdf/add-paper";
import type { PaperCallout, PaperIndex, PaperRef, PaperVisual } from "@/lib/pdf/paper-index";
import type { StickyPin } from "@/components/pdf/StickyPins";
import { track } from "@/lib/telemetry";
import type { Rect, SessionDoc } from "@/lib/types";
import type { SendRequest } from "@/components/workspace/Workspace";
import { openRecommendPapers } from "./RecommendDialog";

export type PaperTool = "compare" | "related" | "bibtex" | "zotero";

type Props = {
  sessionId: string;
  inStudy?: boolean;
  docs: SessionDoc[];
  activeDocId: string | null;
  reviews: Record<string, PaperReview>;
  researchGoal: string;
  studyGoal?: string;
  busy: boolean;
  fetching: string | null;
  paperOpen: boolean;
  onPaperOpen: (open: boolean) => void;
  onSelectDoc: (docId: string) => void;
  onJump: (page: number, docId?: string | null) => void;
  onUpdate: (docId: string, patch: Partial<PaperReview>, persist?: boolean) => void;
  onXRaySaved: (docId: string, xray: PaperXRay) => void;
  onResearchGoal: (goal: string) => void;
  onAddPapers?: () => void;
  onAddPaperMeta?: (paper: PaperMeta) => Promise<void>;
  onOpenMap?: () => void;
  onTool?: (tool: PaperTool) => void;
  onSend: (req: SendRequest) => void;
  // Local zero-AI PDF index for the currently open paper, plus its crop renderer.
  paperIndex: PaperIndex | null;
  renderCrop: ((page: number, rect: Rect) => Promise<string | null>) | null;
  onPinToViewer: (pin: StickyPin) => void;
};

type InnerTab = "brief" | "elements" | "notation";

const ROLE_TAG: Record<string, string> = {
  problem: "Problem",
  method: "Method",
  results: "Results",
  discussion: "Limits",
  other: "Section",
};

function renderLatex(sym: string): string {
  try {
    return katex.renderToString(sym, { throwOnError: false, strict: "ignore", displayMode: false });
  } catch {
    return sym;
  }
}

export function PaperPanel(props: Props) {
  const { docs, activeDocId, reviews, inStudy, paperOpen, onPaperOpen } = props;
  const active = docs.find((d) => d.id === activeDocId) ?? (inStudy ? undefined : docs[0]);
  const [navDir, setNavDir] = useState<"init" | "in" | "back">("init");

  function openSingle(docId?: string) {
    setNavDir("in");
    if (docId) props.onSelectDoc(docId);
    onPaperOpen(true);
  }
  function backToList() {
    setNavDir("back");
    onPaperOpen(false);
  }

  if (paperOpen && active) {
    return (
      <div className={`flex h-full flex-col overflow-hidden ${navDir === "in" ? "animate-push-in" : ""}`}>
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-4 py-2">
          <button
            type="button"
            onClick={backToList}
            className="text-xs font-medium text-muted transition hover:text-ink"
          >
            ← All papers{docs.length > 1 ? ` (${docs.length})` : ""}
          </button>
          <div className="flex items-center gap-1.5">
            {props.onOpenMap && docs.length > 0 && (
              <button type="button" onClick={props.onOpenMap} className="rounded-md px-2 py-1 text-xs text-muted transition hover:bg-paper hover:text-ink">
                Map
              </button>
            )}
            {props.onTool && docs.length >= 2 && (
              <button type="button" onClick={() => props.onTool?.("compare")} className="rounded-md px-2 py-1 text-xs text-muted transition hover:bg-paper hover:text-ink">
                Compare
              </button>
            )}
            {props.onAddPapers && (
              <button type="button" onClick={props.onAddPapers} className="rounded-md border border-ink/30 px-2 py-0.5 text-xs font-medium transition hover:border-ink">
                + Add
              </button>
            )}
          </div>
        </div>
        <SinglePaperView
          key={active.id}
          doc={active}
          review={reviews[active.id]}
          busy={props.busy}
          isActiveOpen={active.id === activeDocId}
          paperIndex={active.id === activeDocId ? props.paperIndex : null}
          renderCrop={active.id === activeDocId ? props.renderCrop : null}
          onJump={(p) => props.onJump(p, active.id)}
          onUpdate={props.onUpdate}
          onXRaySaved={props.onXRaySaved}
          onSend={props.onSend}
          onPinToViewer={props.onPinToViewer}
          onAddPaperMeta={props.onAddPaperMeta}
        />
      </div>
    );
  }

  return (
    <div className={`h-full overflow-hidden ${navDir === "back" ? "animate-pop-back" : ""}`}>
      <PaperListView {...props} active={active} onOpenPaper={openSingle} />
    </div>
  );
}

/* ----------------------------------------------------- single paper view */

function SinglePaperView({
  doc,
  review,
  busy,
  isActiveOpen,
  paperIndex,
  renderCrop,
  onJump,
  onUpdate,
  onXRaySaved,
  onSend,
  onPinToViewer,
  onAddPaperMeta,
}: {
  doc: SessionDoc;
  review: PaperReview | undefined;
  busy: boolean;
  isActiveOpen: boolean;
  paperIndex: PaperIndex | null;
  renderCrop: ((page: number, rect: Rect) => Promise<string | null>) | null;
  onJump: (page: number) => void;
  onUpdate: Props["onUpdate"];
  onXRaySaved: Props["onXRaySaved"];
  onSend: Props["onSend"];
  onPinToViewer: Props["onPinToViewer"];
  onAddPaperMeta?: Props["onAddPaperMeta"];
}) {
  const [tab, setTab] = useState<InnerTab>("brief");
  const [xrayLoading, setXrayLoading] = useState(false);
  const [xrayError, setXrayError] = useState<string | null>(null);
  const xray = doc.meta.xray ?? null;
  const status = paperStatus(review);
  const note = paperNoteText(review);

  const elementCount = paperIndex
    ? paperIndex.figures.size + paperIndex.tables.size + paperIndex.equations.size + paperIndex.callouts.size + paperIndex.allRefs.length
    : 0;
  const notationCount = xray?.notation.length ?? 0;

  async function runXRay(refresh = false) {
    setXrayLoading(true);
    setXrayError(null);
    try {
      const res = await fetch("/api/paper/xray", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ documentId: doc.id, refresh }),
      });
      if (!res.ok) throw new Error(await readAiError(res));
      const json = (await res.json()) as { xray: PaperXRay };
      onXRaySaved(doc.id, json.xray);
      track("paper.xray", { refresh });
    } catch (err) {
      setXrayError(err instanceof Error ? err.message : "Couldn't X-Ray this paper.");
    } finally {
      setXrayLoading(false);
      notifyAiUsed();
    }
  }

  function cycleStatus() {
    const next = nextPaperStatus(status);
    onUpdate(doc.id, statusPatch(next));
  }

  const m = doc.meta;
  const byline = [
    m.authors?.length ? `${m.authors.slice(0, 2).join(", ")}${m.authors.length > 2 ? " et al." : ""}` : null,
    m.venue,
    m.year,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Paper header */}
      <div className="shrink-0 border-b border-ink px-5 pt-4 pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="rounded bg-ink px-1.5 py-px font-mono text-[11px] font-medium text-on-ink">{doc.label}</span>
              {doc.hasPdf && <span className="font-mono text-xs text-muted">{doc.pageCount} pp.</span>}
              {m.arxiv_id && (
                <a
                  href={`https://arxiv.org/abs/${m.arxiv_id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-[11px] text-muted underline-offset-2 hover:text-ink hover:underline"
                >
                  arXiv:{m.arxiv_id} ↗
                </a>
              )}
            </div>
            <h3 className="mt-1.5 line-clamp-2 font-serif text-lg leading-snug" title={doc.title}>{doc.title}</h3>
            {byline && <p className="mt-0.5 truncate text-xs text-muted">{byline}</p>}
          </div>
          <button
            type="button"
            onClick={cycleStatus}
            title="Click to cycle reading status"
            className="flex shrink-0 items-center gap-1.5 rounded-full border border-ink/30 bg-panel px-2.5 py-1 text-xs font-medium transition hover:border-ink"
          >
            <StatusDot status={status} />
            {STATUS_LABEL[status]}
          </button>
        </div>

        {/* 3 crisp tabs with a continuous, interruptible sliding ink indicator */}
        <div role="tablist" className="relative mt-3.5 grid grid-cols-3 rounded-lg border border-ink/25 bg-paper p-0.5 text-xs">
          <span
            aria-hidden
            className="pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-4px)/3)] rounded-md bg-ink transition-transform duration-200 ease-[var(--ease-out)]"
            style={{ transform: `translateX(${(tab === "brief" ? 0 : tab === "elements" ? 1 : 2) * 100}%)` }}
          />
          {(
            [
              ["brief", "X-Ray", null],
              ["elements", "Elements", elementCount || null],
              ["notation", "Notation", notationCount || null],
            ] as const
          ).map(([id, label, count]) => {
            const on = tab === id;
            return (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={on}
                onClick={() => setTab(id)}
                className={`relative z-10 flex items-center justify-center gap-1 whitespace-nowrap rounded-md px-2 py-1.5 font-medium transition-colors duration-150 ${
                  on ? "text-on-ink" : "text-muted hover:text-ink"
                }`}
              >
                {label}
                {count ? <span className={`font-mono text-[10px] ${on ? "text-on-ink/70" : "text-muted"}`}>{count}</span> : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "brief" && (
          <BriefTab
            doc={doc}
            xray={xray}
            loading={xrayLoading}
            error={xrayError}
            note={note}
            busy={busy}
            onRun={runXRay}
            onJump={onJump}
            onNote={(val) => onUpdate(doc.id, { pass1: { ...(review?.pass1 ?? {}), note: val } })}
            onProbe={(q) =>
              onSend({
                action: "paper_critique",
                message: `Let's examine this critical point${q.page ? ` (around p. ${q.page})` : ""}: "${q.title}" — ${q.detail}`,
              })
            }
            onQuickAction={(action) => onSend({ action })}
          />
        )}
        {tab === "elements" && (
          <ElementsTab
            hasPdf={doc.hasPdf}
            isActiveOpen={isActiveOpen}
            paperIndex={paperIndex}
            renderCrop={renderCrop}
            busy={busy}
            onJump={onJump}
            onPin={onPinToViewer}
            onExplainVisual={(item) =>
              onSend({
                action: item.kind === "equation" ? "paper_math" : "paper_intuition",
                message: `Explain ${item.label} on p. ${item.page}: ${item.caption}`,
              })
            }
            onExplainCallout={(c) =>
              onSend({
                action: "paper_intuition",
                message: `Walk me through ${c.label} on p. ${c.page}: ${c.snippet}`,
              })
            }
            onAddPaperMeta={onAddPaperMeta}
          />
        )}
        {tab === "notation" && (
          <NotationTab
            xray={xray}
            loading={xrayLoading}
            error={xrayError}
            busy={busy}
            onRun={() => void runXRay(false)}
            onJump={onJump}
            onAskSymbol={(s) =>
              onSend({
                action: "paper_math",
                message: `Explain the symbol $${s.symbol}$ (${s.meaning})${s.page ? ` introduced around p. ${s.page}` : ""} and how it connects to the rest of the paper.`,
              })
            }
          />
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- brief tab */

function BriefTab({
  doc,
  xray,
  loading,
  error,
  note,
  busy,
  onRun,
  onJump,
  onNote,
  onProbe,
  onQuickAction,
}: {
  doc: SessionDoc;
  xray: PaperXRay | null;
  loading: boolean;
  error: string | null;
  note: string;
  busy: boolean;
  onRun: (refresh?: boolean) => void;
  onJump: (page: number) => void;
  onNote: (value: string) => void;
  onProbe: (q: { title: string; detail: string; page: number | null }) => void;
  onQuickAction: (action: "paper_intuition" | "paper_math" | "paper_critique" | "paper_feynman" | "paper_followups") => void;
}) {
  return (
    <div className="space-y-6 px-5 py-5">
      {/* X-Ray Brief */}
      {!xray ? (
        <section className="animate-enter rounded-xl border border-ink bg-paper p-4">
          <p className="font-serif text-lg leading-snug">Instant Paper X-Ray</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Distils the core bet, builds a page-linked reading map, extracts the mathematical notation glossary, and flags Reviewer #2 questions. Cached on this paper.
          </p>
          {error && <p className="mt-2.5 rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">{error}</p>}
          <button
            type="button"
            disabled={loading || busy}
            onClick={() => onRun(false)}
            className={`${buttonClass} mt-3 w-full py-2 text-xs`}
          >
            {loading && <span aria-hidden className="size-3 animate-spin rounded-full border-2 border-on-ink/30 border-t-on-ink" />}
            {loading ? "Scanning paper…" : "X-Ray this paper"}
          </button>
        </section>
      ) : (
        <div className="animate-enter space-y-6">
          {/* Core Bet */}
          <section>
            <div className="flex items-center justify-between gap-2">
              <Eyebrow>Core bet</Eyebrow>
              <button
                type="button"
                disabled={loading || busy}
                onClick={() => onRun(true)}
                className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline disabled:opacity-40"
              >
                {loading ? "Refreshing…" : "Refresh"}
              </button>
            </div>
            {error && <p className="mt-2 rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">{error}</p>}
            <p className="mt-2 rounded-xl border border-ink bg-brand-faint p-3.5 text-sm leading-relaxed font-medium">
              {xray.tldr}
            </p>
            <dl className="mt-3 space-y-2 text-xs leading-relaxed">
              {xray.problem && (
                <div className="flex gap-2.5">
                  <dt className="w-16 shrink-0 font-mono text-[11px] text-muted uppercase">Gap</dt>
                  <dd className="text-ink/85">{xray.problem}</dd>
                </div>
              )}
              {xray.method && (
                <div className="flex gap-2.5">
                  <dt className="w-16 shrink-0 font-mono text-[11px] text-muted uppercase">Trick</dt>
                  <dd className="text-ink/85">{xray.method}</dd>
                </div>
              )}
              {xray.evidence && (
                <div className="flex gap-2.5">
                  <dt className="w-16 shrink-0 font-mono text-[11px] text-muted uppercase">Proof</dt>
                  <dd className="text-ink/85">{xray.evidence}</dd>
                </div>
              )}
            </dl>
          </section>

          {/* Reading Map */}
          {xray.sections.length > 0 && (
            <section>
              <Eyebrow>Reading map</Eyebrow>
              <ol className="mt-2 divide-y divide-line rounded-xl border border-line bg-panel">
                {xray.sections.map((s, i) => (
                  <li key={`${s.title}-${i}`}>
                    <button
                      type="button"
                      disabled={!doc.hasPdf}
                      onClick={() => onJump(s.page)}
                      className="group flex w-full items-start gap-2.5 px-3 py-2.5 text-left transition hover:bg-paper disabled:cursor-default"
                    >
                      <span className="mt-0.5 shrink-0 rounded border border-ink/25 px-1.5 py-px font-mono text-[10px] text-muted uppercase">
                        {ROLE_TAG[s.role] ?? "Sec"}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm leading-snug font-medium group-hover:underline">{s.title}</span>
                        {s.takeaway && <span className="mt-0.5 block text-xs leading-relaxed text-muted">{s.takeaway}</span>}
                      </span>
                      {doc.hasPdf && (
                        <span className="mt-0.5 shrink-0 font-mono text-xs text-muted group-hover:text-ink">p. {s.page}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {/* Reviewer #2 Radar */}
          {xray.questions.length > 0 && (
            <section>
              <Eyebrow>What to question · Reviewer #2</Eyebrow>
              <ul className="mt-2 space-y-2">
                {xray.questions.map((q, i) => (
                  <li key={`${q.title}-${i}`} className="rounded-xl border border-line bg-panel p-3 transition hover:border-ink/60">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-sm font-medium">{q.title}</p>
                      {q.page && doc.hasPdf && (
                        <button
                          type="button"
                          onClick={() => onJump(q.page!)}
                          className="shrink-0 font-mono text-xs text-muted hover:text-ink hover:underline"
                        >
                          p. {q.page}
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{q.detail}</p>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onProbe(q)}
                      className="mt-2 text-xs font-medium underline decoration-ink/30 underline-offset-4 transition hover:decoration-ink disabled:opacity-40"
                    >
                      Probe in tutor →
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {/* Quick Co-Reader Actions */}
      <section>
        <Eyebrow>Co-reader lenses</Eyebrow>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {(
            [
              ["paper_intuition", "Deep intuition"],
              ["paper_math", "Decode math"],
              ["paper_critique", "Reviewer #2"],
              ["paper_feynman", "Test me (Feynman)"],
              ["paper_followups", "Find follow-ups"],
            ] as const
          ).map(([action, label]) => (
            <button
              key={action}
              type="button"
              disabled={busy}
              onClick={() => onQuickAction(action)}
              className="rounded-full border border-ink/30 bg-panel px-3 py-1 text-xs font-medium transition hover:border-ink hover:bg-ink hover:text-on-ink disabled:opacity-40"
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Single clean scratchpad note */}
      <section className="border-t border-line pt-5">
        <label className="block">
          <div className="flex items-baseline justify-between">
            <Eyebrow>Your notes</Eyebrow>
            <span className="font-mono text-[11px] text-muted">auto-saved · used by tutor</span>
          </div>
          <textarea
            rows={5}
            value={note}
            onChange={(e) => onNote(e.target.value)}
            placeholder="Your takeaways, open doubts, or ideas this paper sparks…"
            className={`${inputClass} mt-2 resize-y leading-relaxed`}
          />
        </label>
      </section>
    </div>
  );
}

/* -------------------------------------------------------- elements tab */

type ElemKind = "visuals" | "equations" | "callouts" | "refs";

function ElementsTab({
  hasPdf,
  isActiveOpen,
  paperIndex,
  renderCrop,
  busy,
  onJump,
  onPin,
  onExplainVisual,
  onExplainCallout,
  onAddPaperMeta,
}: {
  hasPdf: boolean;
  isActiveOpen: boolean;
  paperIndex: PaperIndex | null;
  renderCrop: ((page: number, rect: Rect) => Promise<string | null>) | null;
  busy: boolean;
  onJump: (page: number) => void;
  onPin: (pin: StickyPin) => void;
  onExplainVisual: (item: PaperVisual) => void;
  onExplainCallout: (item: PaperCallout) => void;
  onAddPaperMeta?: (paper: PaperMeta) => Promise<void>;
}) {
  const [filter, setFilter] = useState<ElemKind>("visuals");
  const [refQuery, setRefQuery] = useState("");
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [openPreviews, setOpenPreviews] = useState<Record<string, boolean>>({});
  const [loadingCrop, setLoadingCrop] = useState<string | null>(null);
  const [addingRef, setAddingRef] = useState<string | null>(null);
  const [addedRefs, setAddedRefs] = useState<Set<string>>(new Set());

  const visuals = useMemo(
    () => (paperIndex ? [...paperIndex.figures.values(), ...paperIndex.tables.values()].sort((a, b) => a.page - b.page) : []),
    [paperIndex],
  );
  const equations = useMemo(() => (paperIndex ? [...paperIndex.equations.values()].sort((a, b) => a.page - b.page) : []), [paperIndex]);
  const callouts = useMemo(() => (paperIndex ? [...paperIndex.callouts.values()].sort((a, b) => a.page - b.page) : []), [paperIndex]);
  const filteredRefs = useMemo(() => {
    if (!paperIndex) return [];
    const q = refQuery.trim().toLowerCase();
    if (!q) return paperIndex.allRefs;
    return paperIndex.allRefs.filter(
      (r) => r.title.toLowerCase().includes(q) || r.authors.toLowerCase().includes(q) || (r.num && r.num === q) || (r.year && r.year.includes(q)),
    );
  }, [paperIndex, refQuery]);

  if (!hasPdf) {
    return (
      <div className="p-5 text-sm text-muted">
        Attach this paper&apos;s PDF to browse its figures, tables, equations, and clickable bibliography.
      </div>
    );
  }
  if (!isActiveOpen || !paperIndex) {
    return (
      <div className="space-y-2 p-5">
        <div className="skeleton h-4 w-36 rounded" />
        <p className="text-xs text-muted">Scanning PDF pages for figures, equations, and references…</p>
      </div>
    );
  }

  async function ensureCrop(id: string, page: number, rect: Rect): Promise<string | null> {
    if (previews[id]) return previews[id];
    if (!renderCrop) return null;
    setLoadingCrop(id);
    try {
      const url = await renderCrop(page, rect);
      if (url) setPreviews((p) => ({ ...p, [id]: url }));
      return url;
    } finally {
      setLoadingCrop(null);
    }
  }

  async function togglePreview(id: string, page: number, rect: Rect) {
    if (openPreviews[id]) {
      setOpenPreviews((m) => ({ ...m, [id]: false }));
      return;
    }
    const url = await ensureCrop(id, page, rect);
    if (url) setOpenPreviews((m) => ({ ...m, [id]: true }));
  }

  async function pinVisual(item: PaperVisual | PaperCallout) {
    const img = await ensureCrop(item.id, item.page, item.rect);
    if (!img) return;
    onPin({
      id: item.id,
      label: item.label,
      page: item.page,
      image: img,
      caption: "caption" in item ? item.caption : item.snippet,
    });
    track("paper.pin_element", { source: "panel" });
  }

  async function addRef(ref: PaperRef) {
    if (!onAddPaperMeta) return;
    setAddingRef(ref.key);
    try {
      const query = ref.arxivId ? `arXiv:${ref.arxivId}` : ref.doi ? ref.doi : ref.title;
      const res = await fetch("/api/paper/resolve", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ query }) });
      if (!res.ok) return;
      const json = (await res.json()) as { results?: { paper: PaperMeta | null }[] };
      const found = json.results?.find((r) => r.paper)?.paper;
      if (found) {
        await onAddPaperMeta(found);
        setAddedRefs((s) => new Set(s).add(ref.key));
      }
    } finally {
      setAddingRef(null);
    }
  }

  const pills: [ElemKind, string, number][] = [
    ["visuals", "Figs & Tables", visuals.length],
    ["equations", "Equations", equations.length],
    ["callouts", "Theorems", callouts.length],
    ["refs", "References", paperIndex.allRefs.length],
  ];

  return (
    <div className="space-y-4 px-5 py-4">
      <p className="text-xs leading-relaxed text-muted">
        Extracted locally from the PDF. Hover any reference, figure, or equation in the paper to peek at it — or pin it floating while you scroll.
      </p>

      <div className="flex flex-wrap gap-1.5">
        {pills.map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={`flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium transition ${
              filter === id ? "border-ink bg-ink text-on-ink" : "border-ink/25 text-muted hover:border-ink hover:text-ink"
            }`}
          >
            {label}
            <span className={`font-mono text-[10px] ${filter === id ? "text-on-ink/70" : "text-muted"}`}>{count}</span>
          </button>
        ))}
      </div>

      {filter === "visuals" && (
        visuals.length === 0 ? (
          <p className="text-xs text-muted">No numbered figures or tables detected. Use Capture in the PDF toolbar to clip &amp; pin any diagram.</p>
        ) : (
          <ul className="space-y-2.5">
            {visuals.map((v) => (
              <li key={v.id} className="overflow-hidden rounded-xl border border-line bg-panel">
                <div className="flex items-center gap-2 px-3 py-2 text-xs">
                  <span className="rounded bg-ink px-1.5 py-px font-mono text-[11px] font-medium text-on-ink">{v.label}</span>
                  <button type="button" onClick={() => onJump(v.page)} className="font-mono text-muted hover:text-ink hover:underline">
                    p. {v.page}
                  </button>
                  <span className="flex-1" />
                  <button
                    type="button"
                    aria-expanded={Boolean(openPreviews[v.id] && previews[v.id])}
                    onClick={() => void togglePreview(v.id, v.page, v.rect)}
                    className="rounded px-1.5 py-0.5 text-muted transition hover:bg-paper hover:text-ink"
                  >
                    {loadingCrop === v.id ? "…" : openPreviews[v.id] && previews[v.id] ? "Hide" : "Preview"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void pinVisual(v)}
                    className="rounded border border-ink/30 px-2 py-0.5 font-medium transition hover:border-ink hover:bg-paper"
                  >
                    Pin
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onExplainVisual(v)}
                    className="rounded px-1.5 py-0.5 text-muted hover:bg-paper hover:text-ink disabled:opacity-40"
                  >
                    Explain
                  </button>
                </div>
                <div className="disclosure" data-open={Boolean(openPreviews[v.id] && previews[v.id])}>
                  <div>
                    {previews[v.id] && (
                      <div className="xray-crop-box border-t border-line bg-[#ffffff] p-2">
                        {/* eslint-disable-next-line @next/next/no-img-element -- local canvas crop */}
                        <img src={previews[v.id]} alt={v.label} className="animate-fade-fast mx-auto max-h-48 w-auto max-w-full rounded border border-ink/10 object-contain" />
                      </div>
                    )}
                  </div>
                </div>
                <p className="line-clamp-2 border-t border-line/60 px-3 py-2 text-xs leading-relaxed text-muted">{v.caption}</p>
              </li>
            ))}
          </ul>
        )
      )}

      {filter === "equations" && (
        equations.length === 0 ? (
          <p className="text-xs text-muted">No numbered equations detected. Use Capture in the PDF toolbar to clip &amp; pin any equation.</p>
        ) : (
          <ul className="space-y-2">
            {equations.map((eq) => (
              <li key={eq.id} className="overflow-hidden rounded-xl border border-line bg-panel">
                <div className="flex items-center gap-2 px-3 py-2 text-xs">
                  <span className="rounded bg-ink px-1.5 py-px font-mono text-[11px] font-medium text-on-ink">{eq.label}</span>
                  <button type="button" onClick={() => onJump(eq.page)} className="font-mono text-muted hover:text-ink hover:underline">
                    p. {eq.page}
                  </button>
                  <span className="flex-1" />
                  <button
                    type="button"
                    aria-expanded={Boolean(openPreviews[eq.id] && previews[eq.id])}
                    onClick={() => void togglePreview(eq.id, eq.page, eq.rect)}
                    className="rounded px-1.5 py-0.5 text-muted transition hover:bg-paper hover:text-ink"
                  >
                    {loadingCrop === eq.id ? "…" : openPreviews[eq.id] && previews[eq.id] ? "Hide" : "Preview"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void pinVisual(eq)}
                    className="rounded border border-ink/30 px-2 py-0.5 font-medium transition hover:border-ink hover:bg-paper"
                  >
                    Pin
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onExplainVisual(eq)}
                    className="rounded px-1.5 py-0.5 text-muted hover:bg-paper hover:text-ink disabled:opacity-40"
                  >
                    Decode
                  </button>
                </div>
                <div className="disclosure" data-open={Boolean(openPreviews[eq.id] && previews[eq.id])}>
                  <div>
                    {previews[eq.id] && (
                      <div className="xray-crop-box border-t border-line bg-[#ffffff] p-2">
                        {/* eslint-disable-next-line @next/next/no-img-element -- local canvas crop */}
                        <img src={previews[eq.id]} alt={eq.label} className="animate-fade-fast mx-auto max-h-36 w-auto max-w-full rounded border border-ink/10 object-contain" />
                      </div>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )
      )}

      {filter === "callouts" && (
        callouts.length === 0 ? (
          <p className="text-xs text-muted">No theorems, lemmas, definitions, or algorithms detected.</p>
        ) : (
          <ul className="space-y-2">
            {callouts.map((c) => (
              <li key={c.id} className="rounded-xl border border-line bg-panel p-3">
                <div className="flex items-center gap-2 text-xs">
                  <span className="rounded bg-ink px-1.5 py-px font-mono text-[11px] font-medium text-on-ink">{c.label}</span>
                  <button type="button" onClick={() => onJump(c.page)} className="font-mono text-muted hover:text-ink hover:underline">
                    p. {c.page}
                  </button>
                  <span className="flex-1" />
                  <button
                    type="button"
                    onClick={() => void pinVisual(c)}
                    className="rounded border border-ink/30 px-2 py-0.5 font-medium transition hover:border-ink hover:bg-paper"
                  >
                    Pin
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onExplainCallout(c)}
                    className="rounded px-1.5 py-0.5 text-muted hover:bg-paper hover:text-ink disabled:opacity-40"
                  >
                    Explain
                  </button>
                </div>
                <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-muted">{c.snippet}</p>
              </li>
            ))}
          </ul>
        )
      )}

      {filter === "refs" && (
        <div className="space-y-3">
          {paperIndex.allRefs.length > 5 && (
            <input
              value={refQuery}
              onChange={(e) => setRefQuery(e.target.value)}
              placeholder="Filter references by author, title, year, or #…"
              aria-label="Filter references"
              className={`${inputClass} py-1.5 text-xs`}
            />
          )}
          {filteredRefs.length === 0 ? (
            <p className="text-xs text-muted">{paperIndex.allRefs.length ? "No matching references." : "No bibliography section detected in this PDF."}</p>
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
              {filteredRefs.slice(0, 80).map((r, i) => (
                <li key={`${r.key}-${i}`} className="px-3 py-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="leading-snug font-medium">
                        {r.num && <span className="mr-1.5 font-mono text-muted">[{r.num}]</span>}
                        {r.title}
                      </p>
                      {(r.authors || r.year) && (
                        <p className="mt-0.5 truncate text-muted">{[r.authors, r.year].filter(Boolean).join(" · ")}</p>
                      )}
                    </div>
                    {onAddPaperMeta && (
                      <button
                        type="button"
                        disabled={addingRef === r.key || addedRefs.has(r.key)}
                        onClick={() => void addRef(r)}
                        className={`shrink-0 rounded-md border px-2 py-0.5 font-medium transition disabled:opacity-50 ${
                          addedRefs.has(r.key) ? "border-ok/50 text-ok" : "border-ink/30 hover:border-ink hover:bg-paper"
                        }`}
                      >
                        {addedRefs.has(r.key) ? "Added" : addingRef === r.key ? "…" : "+ Add"}
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------- notation tab */

function NotationTab({
  xray,
  loading,
  error,
  busy,
  onRun,
  onJump,
  onAskSymbol,
}: {
  xray: PaperXRay | null;
  loading: boolean;
  error: string | null;
  busy: boolean;
  onRun: () => void;
  onJump: (page: number) => void;
  onAskSymbol: (s: { symbol: string; meaning: string; page: number | null }) => void;
}) {
  const [q, setQ] = useState("");
  const items = useMemo(() => {
    const list = xray?.notation ?? [];
    const needle = q.trim().toLowerCase();
    if (!needle) return list;
    return list.filter((x) => x.symbol.toLowerCase().includes(needle) || x.meaning.toLowerCase().includes(needle));
  }, [q, xray?.notation]);

  if (!xray) {
    return (
      <div className="p-5">
        <div className="rounded-xl border border-ink bg-paper p-4">
          <p className="font-serif text-lg leading-snug">Symbol &amp; Notation Decoder</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Extracts every key symbol, variable and loss term in this paper with plain-English meanings and the exact page where it&apos;s defined.
          </p>
          {error && <p className="mt-2 text-xs text-danger">{error}</p>}
          <button type="button" disabled={loading || busy} onClick={onRun} className={`${buttonClass} mt-3 w-full py-2 text-xs`}>
            {loading ? "Extracting notation…" : "Build notation cheat sheet"}
          </button>
        </div>
      </div>
    );
  }

  if (!xray.notation.length) {
    return (
      <div className="p-5 text-xs leading-relaxed text-muted">
        No heavy mathematical notation was extracted for this paper. You can still select any equation or term in the PDF and press <b className="text-ink">Math</b>.
      </div>
    );
  }

  return (
    <div className="space-y-3 px-5 py-4">
      {xray.notation.length > 5 && (
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search symbols or meanings…"
          aria-label="Search notation"
          className={`${inputClass} py-1.5 text-xs`}
        />
      )}
      <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
        {items.map((item, i) => (
          <li key={`${item.symbol}-${i}`} className="group flex items-start gap-3 px-3 py-2.5">
            <span
              className="mt-0.5 flex min-w-14 shrink-0 items-center justify-center rounded-md border border-line bg-paper px-2 py-1 text-sm"
              dangerouslySetInnerHTML={{ __html: renderLatex(item.symbol) }}
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs leading-relaxed text-ink">{item.meaning}</p>
              <div className="mt-1 flex items-center gap-2 text-[11px]">
                {item.page && (
                  <button type="button" onClick={() => onJump(item.page!)} className="font-mono text-muted hover:text-ink hover:underline">
                    Defined p. {item.page}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAskSymbol(item)}
                  className="text-muted opacity-0 transition group-hover:opacity-100 hover:text-ink hover:underline focus:opacity-100 disabled:opacity-30"
                >
                  Ask tutor
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ----------------------------------------------------- all papers view */

function PaperListView(props: Props & { active?: SessionDoc; onOpenPaper: (docId: string) => void }) {
  const { docs, active, reviews, researchGoal, studyGoal, inStudy, fetching, onOpenPaper, onUpdate, onResearchGoal, onAddPapers, onOpenMap, onTool } = props;
  const [goalOpen, setGoalOpen] = useState(false);
  const [goal, setGoal] = useState(researchGoal || (inStudy ? (studyGoal ?? "") : ""));
  const goalInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (goalOpen) {
      const id = window.setTimeout(() => goalInputRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [goalOpen]);

  const readCount = docs.filter((d) => paperStatus(reviews[d.id]) === "read").length;

  return (
    <div className="h-full overflow-y-auto overscroll-contain">
      {/* Compact Research Toolkit Header */}
      <section className="border-b border-ink px-5 pt-5 pb-4">
        <div className="flex items-baseline justify-between gap-2">
          <Eyebrow>{inStudy ? "Papers in this study" : "Research library"}</Eyebrow>
          {docs.length > 0 && (
            <span className="font-mono text-xs text-muted">
              {readCount}/{docs.length} read
            </span>
          )}
        </div>

        {/* Optional 1-line research focus with smooth disclosure expand/collapse */}
        <button
          type="button"
          aria-expanded={goalOpen}
          onClick={() => setGoalOpen((v) => !v)}
          className="mt-2 flex w-full items-center justify-between gap-2 rounded-lg border border-line bg-paper px-3 py-2 text-left text-xs transition hover:border-ink/40"
        >
          <span className={`min-w-0 flex-1 truncate ${researchGoal || studyGoal ? "text-ink" : "text-muted"}`}>
            {researchGoal || studyGoal || "Add a research question or angle (optional)…"}
          </span>
          <span className="shrink-0 text-muted">{goalOpen ? "Close" : "Edit"}</span>
        </button>
        <div className="disclosure" data-open={goalOpen}>
          <div>
            <div className="space-y-2 pt-2">
              <textarea
                ref={goalInputRef}
                rows={2}
                value={goal}
                maxLength={4000}
                onChange={(e) => setGoal(e.target.value)}
                placeholder="e.g. Comparing RL post-training methods for reasoning models"
                className={`${inputClass} resize-y text-xs leading-relaxed`}
              />
              <div className="flex justify-end gap-1.5">
                <button type="button" onClick={() => setGoalOpen(false)} className="px-2 py-1 text-xs text-muted hover:text-ink">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onResearchGoal(goal.trim());
                    setGoalOpen(false);
                  }}
                  className="rounded-md bg-ink px-2.5 py-1 text-xs font-medium text-on-ink"
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* High-leverage research tools */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {onAddPapers && (
            <button type="button" onClick={onAddPapers} disabled={Boolean(fetching)} className="rounded-md border border-ink bg-ink px-2.5 py-1 text-xs font-medium text-on-ink transition hover:-translate-y-px disabled:opacity-40">
              + Add papers
            </button>
          )}
          <button type="button" onClick={() => openRecommendPapers()} disabled={Boolean(fetching)} className={`${ghostButtonClass} py-1 text-xs`}>
            Suggest path
          </button>
          {onOpenMap && docs.length > 0 && (
            <button type="button" onClick={onOpenMap} className={`${ghostButtonClass} py-1 text-xs`}>
              Literature map
            </button>
          )}
          {onTool &&
            docs.length > 0 &&
            (
              [
                ["compare", "Compare"],
                ["related", "Related work"],
                ["bibtex", "BibTeX"],
                ["zotero", "Zotero"],
              ] as const
            ).map(([t, label]) => (
              <button key={t} type="button" onClick={() => onTool(t)} className={`${ghostButtonClass} py-1 text-xs`}>
                {label}
              </button>
            ))}
        </div>

        {fetching && (
          <div role="status" className="animate-fade mt-3 flex items-center gap-2.5 rounded-lg border border-line bg-paper px-3 py-2 text-xs">
            <div className="indeterminate h-[3px] w-12 shrink-0 rounded-full bg-line" />
            <span className="min-w-0 truncate text-muted">{fetching}</span>
          </div>
        )}
      </section>

      {/* Papers list */}
      <section className="px-5 py-4">
        {docs.length === 0 ? (
          <p className="text-sm text-muted">Add papers by arXiv ID, DOI, link, title, or PDF to start reading.</p>
        ) : (
          <ul className="space-y-1.5">
            {docs.map((d) => {
              const selected = d.id === active?.id;
              const status = paperStatus(reviews[d.id]);
              const hasXray = Boolean(d.meta.xray?.tldr);
              const meta = [d.meta.authors?.[0], d.meta.year, d.hasPdf ? `p. ${d.lastPage}/${d.pageCount}` : "Abstract"].filter(Boolean).join(" · ");
              return (
                <li
                  key={d.id}
                  className={`rounded-xl border transition-all duration-150 ${selected ? "border-ink bg-panel shadow-hard-sm" : "border-line bg-panel hover:border-ink/40"}`}
                >
                  <div className="flex items-start gap-2.5 px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => onOpenPaper(d.id)}
                      className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                    >
                      <span className={`mt-0.5 shrink-0 rounded px-1 font-mono text-xs ${selected ? "bg-ink text-on-ink" : "border border-ink/30 text-muted"}`}>
                        {d.label}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-sm ${selected ? "font-medium" : ""}`}>{d.title}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted">
                          <span>{meta}</span>
                          {hasXray && <span className="shrink-0 whitespace-nowrap rounded bg-brand-soft px-1 font-mono text-[10px] text-ink">X-Ray</span>}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onUpdate(d.id, statusPatch(nextPaperStatus(status)))}
                      title={`Status: ${STATUS_LABEL[status]} (click to change)`}
                      className="mt-0.5 flex shrink-0 items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-[11px] font-medium text-muted transition hover:border-ink hover:text-ink"
                    >
                      <StatusDot status={status} />
                      {STATUS_LABEL[status]}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function StatusDot({ status }: { status: PaperStatus }) {
  return (
    <span
      aria-hidden
      className={`size-2 shrink-0 rounded-full ${
        status === "read" ? "bg-ok" : status === "reading" ? "bg-brand border border-ink/40" : "border border-ink/40 bg-transparent"
      }`}
    />
  );
}
