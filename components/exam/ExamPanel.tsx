"use client";

import katex from "katex";
import "katex/dist/katex.min.css";
import { useEffect, useMemo, useState } from "react";
import { buttonClass, ghostButtonClass, inputClass, Eyebrow } from "@/components/ui";
import { JSON_HEADERS, notifyAiUsed, readAiError } from "@/lib/ai-errors";
import { docLens, isLens, LENS, LENSES, type Lens } from "@/lib/discipline";
import {
  countdownLabel,
  daysUntil,
  nextConfidence,
  type ExamSheet,
  type TopicConfidence,
} from "@/lib/exam";
import { track } from "@/lib/telemetry";
import { useToday } from "@/lib/use-today";
import type { SessionDoc } from "@/lib/types";
import type { SendRequest } from "@/components/workspace/Workspace";

type Props = {
  sessionId: string;
  docs: SessionDoc[];
  activeDocId: string | null;
  examDate: string | null;
  onExamDate: (date: string | null) => void;
  onExamSheetSaved: (docId: string, sheet: ExamSheet) => void;
  onLens: (docId: string, lens: Lens) => void;
  onSelectDoc: (docId: string) => void;
  onJump: (page: number, docId?: string | null) => void;
  onSend: (req: SendRequest) => void;
  onAddMaterial: () => void;
  busy: boolean;
};

type InnerTab = "topics" | "formulas" | "checklist";

type FlipCard = {
  id: string;
  kind: "card" | "trap";
  badge: string; // "Formula", "Rule", "Pitfall"…
  front: string;
  latex?: string | null;
  back: string;
  docId: string;
  docLabel: string;
  page: number | null;
};

const CONF_LABEL: Record<TopicConfidence, string> = {
  unseen: "To review",
  shaky: "Shaky",
  solid: "Got it",
};

const CONF_STYLE: Record<TopicConfidence, string> = {
  unseen: "border-line bg-panel text-muted hover:border-ink/50 hover:text-ink",
  shaky: "border-warn/60 bg-warn/10 text-warn",
  solid: "border-ok/60 bg-ok/10 text-ok",
};

function renderLatex(expr: string): string {
  try {
    return katex.renderToString(expr, { throwOnError: false, strict: "ignore", displayMode: false });
  } catch {
    return expr;
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function loadConfidence(sessionId: string): Record<string, TopicConfidence> {
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = JSON.parse(localStorage.getItem(`confu:exam-conf:${sessionId}`) || "{}");
    return raw && typeof raw === "object" ? (raw as Record<string, TopicConfidence>) : {};
  } catch {
    return {};
  }
}

function saveConfidence(sessionId: string, map: Record<string, TopicConfidence>) {
  try {
    localStorage.setItem(`confu:exam-conf:${sessionId}`, JSON.stringify(map));
  } catch {}
}

// A sheet keeps the headings of the lens that wrote it; older ones are STEM.
const cramOf = (sheet: ExamSheet) => LENS[sheet.lens ?? "stem"].cram;

function topicKey(docId: string, title: string) {
  return `${docId}:${title.toLowerCase()}`;
}

function sheetsToMarkdown(items: { doc: SessionDoc; sheet: ExamSheet }[]): string {
  const out: string[] = [];
  for (const { doc, sheet } of items) {
    out.push(`# ${doc.title} — Cram Sheet`, "");
    if (sheet.summary) out.push(sheet.summary, "");
    if (sheet.topics.length) {
      out.push("## Core Concepts", "");
      for (const t of sheet.topics) out.push(`- **${t.title}** (${t.weight}, p. ${t.page}) — ${t.summary}`);
      out.push("");
    }
    if (sheet.formulas.length) {
      out.push(`## ${cramOf(sheet).cards}`, "");
      for (const f of sheet.formulas) {
        const math = f.latex ? ` — $${f.latex}$` : "";
        const pg = f.page ? ` (p. ${f.page})` : "";
        out.push(`- **${f.term}**${math}${pg}: ${f.answer}`);
      }
      out.push("");
    }
    if (sheet.traps.length) {
      out.push(`## ${cramOf(sheet).traps}`, "");
      for (const tr of sheet.traps) {
        const pg = tr.page ? ` (p. ${tr.page})` : "";
        out.push(`- **${tr.title}**${pg}: ${tr.detail} *Check:* ${tr.fix}`);
      }
      out.push("");
    }
  }
  return out.join("\n");
}

// Opens a crisp, 2-column printable Crib Sheet (with typeset math) ready to print
// or Save as PDF for open-book / 1-page cheat-sheet exams.
function printCribSheet(items: { doc: SessionDoc; sheet: ExamSheet }[]) {
  const win = window.open("", "_blank");
  if (!win) return;
  const katexLinks = Array.from(document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'))
    .map((l) => `<link rel="stylesheet" href="${escapeHtml(l.href)}" />`)
    .join("\n");
  const sectionsHtml = items
    .map(({ doc, sheet }) => {
      const topicsHtml = sheet.topics.length
        ? `<h3>Core Concepts</h3><ul>${sheet.topics
            .map((t) => `<li><b>${escapeHtml(t.title)}</b> <span class="pg">p.${t.page}</span> — ${escapeHtml(t.summary)}</li>`)
            .join("")}</ul>`
        : "";
      const formulasHtml = sheet.formulas.length
        ? `<h3>${escapeHtml(cramOf(sheet).cards)}</h3><ul>${sheet.formulas
            .map(
              (f) =>
                `<li><b>${escapeHtml(f.term)}</b>${f.page ? ` <span class="pg">p.${f.page}</span>` : ""}${
                  f.latex ? ` <span class="math">${renderLatex(f.latex)}</span>` : ""
                }${f.answer ? ` — ${escapeHtml(f.answer)}` : ""}</li>`,
            )
            .join("")}</ul>`
        : "";
      const trapsHtml = sheet.traps.length
        ? `<h3>${escapeHtml(cramOf(sheet).traps)}</h3><ul>${sheet.traps
            .map(
              (tr) =>
                `<li><b>${escapeHtml(tr.title)}</b>${tr.page ? ` <span class="pg">p.${tr.page}</span>` : ""}: ${escapeHtml(tr.detail)}${
                  tr.fix ? ` <i>Check: ${escapeHtml(tr.fix)}</i>` : ""
                }</li>`,
            )
            .join("")}</ul>`
        : "";
      return `<section class="doc"><h2>${escapeHtml(doc.label)} · ${escapeHtml(doc.title)}</h2>${
        sheet.summary ? `<p class="sum">${escapeHtml(sheet.summary)}</p>` : ""
      }${topicsHtml}${formulasHtml}${trapsHtml}</section>`;
    })
    .join("");

  win.document.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Exam Crib Sheet — Confu</title>
${katexLinks}
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff !important; color: #111 !important; }
  body { padding: 14px 18px; font-family: system-ui, -apple-system, sans-serif; font-size: 9.5pt; line-height: 1.38; }
  .bar { display: flex; align-items: center; justify-content: space-between; border-bottom: 1.5px solid #111; padding-bottom: 6px; margin-bottom: 10px; }
  .bar h1 { margin: 0; font-family: Georgia, serif; font-size: 14pt; }
  .bar button { border: 1px solid #111; background: #111; color: #fff; padding: 5px 12px; border-radius: 6px; font-size: 9pt; cursor: pointer; }
  .grid { column-count: 2; column-gap: 16px; }
  .doc { break-inside: avoid-column; margin-bottom: 12px; }
  h2 { margin: 0 0 4px; font-family: Georgia, serif; font-size: 11pt; border-bottom: 1px solid #d4d4d0; padding-bottom: 2px; }
  h3 { margin: 7px 0 3px; font-size: 8pt; text-transform: uppercase; letter-spacing: 0.08em; color: #555; }
  p.sum { margin: 0 0 4px; font-size: 8.8pt; color: #333; }
  ul { margin: 0; padding-left: 14px; }
  li { margin: 2px 0; break-inside: avoid; }
  .pg { font-family: ui-monospace, monospace; font-size: 7.5pt; color: #666; }
  .math { display: inline-block; padding: 0 2px; }
  .katex-mathml { display: none !important; }
  @media print { .bar button { display: none; } body { padding: 0; } }
</style>
</head>
<body>
  <div class="bar">
    <h1>Exam Crib Sheet</h1>
    <button onclick="window.print()">Print / Save PDF</button>
  </div>
  <div class="grid">${sectionsHtml}</div>
</body>
</html>`);
  win.document.close();
  let printed = false;
  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    try {
      win.focus();
      win.print();
    } catch {}
  };
  win.addEventListener("load", () => window.setTimeout(triggerPrint, 120), { once: true });
  window.setTimeout(triggerPrint, 900);
}

// Lightweight, universal Exam Cram Sheet panel (zero generic MCQ drill bloat):
// - Cram Sheet: page-linked concept map, pitfalls & per-topic mastery tracking
// - Cards: the lens's formulas, pathways, rules, models or key terms, with Active Recall Blur + Rapid Flip deck
// - Checklist: course-wide mastery coverage, batch Cram Sheet builder & printable 2-col crib sheet
export function ExamPanel({
  sessionId,
  docs,
  activeDocId,
  examDate,
  onExamDate,
  onExamSheetSaved,
  onLens,
  onSelectDoc,
  onJump,
  onSend,
  onAddMaterial,
  busy,
}: Props) {
  const [tab, setTab] = useState<InnerTab>("topics");
  const [loading, setLoading] = useState(false);
  const [batchProgress, setBatchProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recallBlur, setRecallBlur] = useState(false);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [formulaScope, setFormulaScope] = useState<"doc" | "all">("doc");
  const [formulaQuery, setFormulaQuery] = useState("");
  const [rapidFlip, setRapidFlip] = useState(false);
  const [checkFilter, setCheckFilter] = useState<"all" | "shaky" | "unseen">("all");
  const [copied, setCopied] = useState(false);
  const [confidence, setConfidence] = useState<Record<string, TopicConfidence>>(() => loadConfidence(sessionId));

  const today = useToday();
  const days = today ? daysUntil(examDate, today) : null;
  const crunch = days !== null && days >= 0 && days <= 3;

  const doc = docs.find((d) => d.id === activeDocId) ?? docs[0] ?? null;
  const sheet = doc?.meta.exam_sheet ?? null;
  const lens = doc ? docLens(doc) : "stem";
  const cram = sheet ? cramOf(sheet) : LENS[lens].cram;

  const docsWithSheets = useMemo(
    () =>
      docs
        .map((d) => (d.meta.exam_sheet?.summary ? { doc: d, sheet: d.meta.exam_sheet } : null))
        .filter((x): x is { doc: SessionDoc; sheet: ExamSheet } => Boolean(x)),
    [docs],
  );
  const docsMissingSheets = useMemo(() => docs.filter((d) => d.hasPdf && !d.meta.exam_sheet?.summary), [docs]);

  const allTopics = useMemo(
    () =>
      docsWithSheets.flatMap(({ doc: d, sheet: s }) =>
        s.topics.map((t) => ({ doc: d, topic: t, key: topicKey(d.id, t.title) })),
      ),
    [docsWithSheets],
  );
  const solidCount = allTopics.filter((x) => confidence[x.key] === "solid").length;
  const shakyTopics = useMemo(() => allTopics.filter((x) => confidence[x.key] === "shaky"), [allTopics, confidence]);

  const scopedFormulas = useMemo(() => {
    const source = formulaScope === "all" && docsWithSheets.length > 0 ? docsWithSheets : doc && sheet ? [{ doc, sheet }] : [];
    return source.flatMap(({ doc: d, sheet: s }) =>
      s.formulas.map((f, idx) => ({ doc: d, f, key: `${d.id}:f:${idx}` })),
    );
  }, [doc, docsWithSheets, formulaScope, sheet]);

  const filteredFormulas = useMemo(() => {
    const q = formulaQuery.trim().toLowerCase();
    if (!q) return scopedFormulas;
    return scopedFormulas.filter(
      ({ f, doc: d }) =>
        f.term.toLowerCase().includes(q) ||
        f.answer.toLowerCase().includes(q) ||
        (f.latex ?? "").toLowerCase().includes(q) ||
        d.title.toLowerCase().includes(q),
    );
  }, [formulaQuery, scopedFormulas]);

  const flipDeck = useMemo<FlipCard[]>(() => {
    const source = formulaScope === "all" && docsWithSheets.length > 0 ? docsWithSheets : doc && sheet ? [{ doc, sheet }] : [];
    const cards: FlipCard[] = [];
    for (const { doc: d, sheet: s } of source) {
      for (let i = 0; i < s.formulas.length; i++) {
        const f = s.formulas[i];
        cards.push({
          id: `${d.id}:f:${i}`,
          kind: "card",
          badge: cramOf(s).card,
          front: f.term,
          latex: f.latex,
          back: f.answer,
          docId: d.id,
          docLabel: d.label,
          page: f.page,
        });
      }
      for (let i = 0; i < s.traps.length; i++) {
        const tr = s.traps[i];
        cards.push({
          id: `${d.id}:t:${i}`,
          kind: "trap",
          badge: "Pitfall",
          front: tr.title,
          back: tr.fix ? `${tr.detail} — Check: ${tr.fix}` : tr.detail,
          docId: d.id,
          docLabel: d.label,
          page: tr.page,
        });
      }
    }
    return cards;
  }, [doc, docsWithSheets, formulaScope, sheet]);

  const totalFormulasCount = docsWithSheets.reduce((n, x) => n + x.sheet.formulas.length, 0);

  function cycleConf(key: string) {
    setConfidence((prev) => {
      const next = { ...prev, [key]: nextConfidence(prev[key] ?? "unseen") };
      saveConfidence(sessionId, next);
      return next;
    });
  }

  async function buildSheetFor(target: SessionDoc, refresh = false): Promise<boolean> {
    const res = await fetch("/api/exam/sheet", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ documentId: target.id, refresh }),
    });
    if (!res.ok) throw new Error(await readAiError(res));
    const json = (await res.json()) as { sheet: ExamSheet };
    onExamSheetSaved(target.id, json.sheet);
    return true;
  }

  async function buildCurrent(refresh = false) {
    if (!doc) return;
    setLoading(true);
    setError(null);
    try {
      await buildSheetFor(doc, refresh);
      setRevealed({});
      track("exam.cram_sheet", { refresh });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't build the cram sheet.");
    } finally {
      setLoading(false);
      notifyAiUsed();
    }
  }

  async function buildAllMissing() {
    if (!docsMissingSheets.length || loading) return;
    setLoading(true);
    setError(null);
    try {
      for (let i = 0; i < docsMissingSheets.length; i++) {
        const target = docsMissingSheets[i];
        setBatchProgress(`Distilling ${i + 1}/${docsMissingSheets.length}: ${target.label}…`);
        await buildSheetFor(target, false);
      }
      track("exam.cram_sheet_batch", { count: docsMissingSheets.length });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Stopped while building cram sheets.");
    } finally {
      setBatchProgress(null);
      setLoading(false);
      notifyAiUsed();
    }
  }

  async function copyMarkdown(all = false) {
    const items = all ? docsWithSheets : doc && sheet ? [{ doc, sheet }] : [];
    if (!items.length) return;
    try {
      await navigator.clipboard.writeText(sheetsToMarkdown(items));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {}
  }

  const activeBlurKeys = useMemo(() => {
    if (tab === "formulas") return filteredFormulas.map((x) => x.key);
    if (!doc || !sheet) return [];
    return sheet.traps.map((_, i) => `${doc.id}:t:${i}`);
  }, [doc, filteredFormulas, sheet, tab]);
  const revealedCount = activeBlurKeys.filter((k) => revealed[k]).length;

  const filteredChecklist = useMemo(() => {
    if (checkFilter === "all") return allTopics;
    return allTopics.filter((x) => (confidence[x.key] ?? "unseen") === checkFilter);
  }, [allTopics, checkFilter, confidence]);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Exam countdown + active file + 3 crisp tabs */}
      <section className="shrink-0 border-b border-ink px-5 pt-4 pb-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Eyebrow>Exam</Eyebrow>
              {crunch && (
                <span className="shrink-0 rounded bg-brand px-1.5 py-px font-mono text-[10px] font-medium text-ink uppercase">
                  Crunch
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate font-serif text-lg">{today ? countdownLabel(days) : "\u00a0"}</p>
          </div>
          <label className="shrink-0 text-right">
            <span className="block font-mono text-[10px] text-muted uppercase">Exam date</span>
            <input
              type="date"
              value={examDate ?? ""}
              onChange={(e) => onExamDate(e.target.value || null)}
              className="mt-0.5 rounded-md border border-ink/30 bg-panel px-2 py-1 font-mono text-xs outline-none focus:border-ink"
            />
          </label>
        </div>

        {/* File switcher when multiple decks / past papers are loaded */}
        {docs.length > 1 && tab === "topics" && (
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none]">
            {docs.map((d) => {
              const on = d.id === doc?.id;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    onSelectDoc(d.id);
                    setRevealed({});
                  }}
                  className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs transition ${
                    on ? "border-ink bg-ink text-on-ink" : "border-ink/25 text-muted hover:border-ink hover:text-ink"
                  }`}
                >
                  <span className="font-mono text-[10px]">{d.label}</span>
                  <span className="max-w-32 truncate">{d.title}</span>
                  {d.meta.exam_sheet?.summary && (
                    <span aria-hidden className={`size-1.5 rounded-full ${on ? "bg-brand" : "bg-ink/40"}`} />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* 3 crisp tabs with a continuous, interruptible sliding ink indicator */}
        <div role="tablist" className="relative mt-3 grid grid-cols-3 rounded-lg border border-ink/25 bg-paper p-0.5 text-xs">
          <span
            aria-hidden
            className="pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-4px)/3)] rounded-md bg-ink transition-transform duration-200 ease-[var(--ease-out)]"
            style={{ transform: `translateX(${(tab === "topics" ? 0 : tab === "formulas" ? 1 : 2) * 100}%)` }}
          />
          {(
            [
              ["topics", "Cram Sheet", null],
              ["formulas", "Recall cards", (formulaScope === "all" ? totalFormulasCount : sheet?.formulas.length ?? 0) || null],
              ["checklist", "Checklist", allTopics.length ? `${solidCount}/${allTopics.length}` : null],
            ] as const
          ).map(([id, label, count]) => {
            const on = tab === id;
            return (
              <button
                key={id}
                role="tab"
                type="button"
                aria-selected={on}
                onClick={() => {
                  setTab(id);
                  setRapidFlip(false);
                }}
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
      </section>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!doc ? (
          <div className="space-y-3 p-5">
            <p className="text-sm text-muted">Upload your lecture slides, notes, or past papers to build a high-yield cram sheet.</p>
            <button type="button" onClick={onAddMaterial} className={`${buttonClass} py-2 text-xs`}>
              + Add course material
            </button>
          </div>
        ) : tab === "checklist" ? (
          <div className="space-y-5 px-5 py-5">
            {batchProgress && (
              <div className="flex items-center gap-2.5 rounded-xl border border-ink bg-brand-faint px-3.5 py-2.5 text-xs">
                <span aria-hidden className="size-3 shrink-0 animate-spin rounded-full border-2 border-ink/30 border-t-ink" />
                <span className="truncate font-medium">{batchProgress}</span>
              </div>
            )}
            {error && <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">{error}</p>}

            {/* Course-wide export + batch builder */}
            <div className="flex flex-wrap items-center gap-2">
              {docsMissingSheets.length > 0 && (
                <button
                  type="button"
                  disabled={loading || busy}
                  onClick={() => void buildAllMissing()}
                  className={`${buttonClass} py-1.5 text-xs`}
                >
                  {loading ? "Building…" : `Build all (${docsMissingSheets.length} left)`}
                </button>
              )}
              {docsWithSheets.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => printCribSheet(docsWithSheets)}
                    className={`${ghostButtonClass} py-1.5 text-xs`}
                    title="Open a clean 2-column printable crib sheet"
                  >
                    Print / PDF sheet
                  </button>
                  <button
                    type="button"
                    onClick={() => void copyMarkdown(true)}
                    className={`${ghostButtonClass} py-1.5 text-xs`}
                  >
                    {copied ? "Copied ✓" : "Copy all .md"}
                  </button>
                  <a
                    href={`/api/export/session?id=${sessionId}&format=anki`}
                    download
                    onClick={() => track("export.anki")}
                    title="Every recall card and pitfall, plus cloze cards from your highlights, for Anki (File → Import)"
                    className={`${ghostButtonClass} py-1.5 text-xs`}
                  >
                    Anki (.txt)
                  </a>
                </>
              )}
            </div>

            {allTopics.length === 0 ? (
              <div className="rounded-xl border border-line bg-paper p-4 text-xs leading-relaxed text-muted">
                Build a Cram Sheet on your lecture slides to track mastery across the whole course and export a 2-column printable crib sheet.
              </div>
            ) : (
              <>
                <div className="rounded-xl border border-ink bg-panel p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <Eyebrow>Course coverage</Eyebrow>
                    <span className="font-mono text-xs tabular-nums text-muted">
                      {solidCount}/{allTopics.length} solid{shakyTopics.length ? ` · ${shakyTopics.length} shaky` : ""}
                    </span>
                  </div>
                  <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-line">
                    <div
                      className="h-full bg-ok transition-[width] duration-400 ease-fluid"
                      style={{ width: `${(solidCount / Math.max(1, allTopics.length)) * 100}%` }}
                    />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
                    {(
                      [
                        ["all", `All (${allTopics.length})`],
                        ["shaky", `Shaky (${shakyTopics.length})`],
                        ["unseen", `To review (${allTopics.length - solidCount - shakyTopics.length})`],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setCheckFilter(id)}
                        className={`rounded-full border px-2.5 py-0.5 font-medium transition ${
                          checkFilter === id ? "border-ink bg-ink text-on-ink" : "border-ink/25 text-muted hover:border-ink hover:text-ink"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                    {shakyTopics.length > 0 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          onSend({
                            action: "exam_quiz",
                            message: `Focus on the topics I marked shaky: ${shakyTopics
                              .slice(0, 5)
                              .map((x) => `"${x.topic.title}" (${x.doc.label} p. ${x.topic.page})`)
                              .join(", ")}. Ask me ONE pointed oral check on the trickiest one.`,
                          })
                        }
                        className="ml-auto font-medium underline underline-offset-4 hover:opacity-70 disabled:opacity-40"
                      >
                        Oral check shaky →
                      </button>
                    )}
                  </div>
                </div>

                {filteredChecklist.length === 0 ? (
                  <p className="text-xs text-muted">Nothing in this filter. Nice work.</p>
                ) : (
                  <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
                    {filteredChecklist.map(({ doc: d, topic: t, key }) => {
                      const c = confidence[key] ?? "unseen";
                      return (
                        <li key={key} className="flex items-center gap-2.5 px-3 py-2.5 text-xs">
                          <button
                            type="button"
                            onClick={() => cycleConf(key)}
                            title="Click to cycle: To review → Shaky → Got it"
                            className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${CONF_STYLE[c]}`}
                          >
                            {CONF_LABEL[c]}
                          </button>
                          <button type="button" onClick={() => onJump(t.page, d.id)} className="min-w-0 flex-1 text-left hover:underline">
                            <span className="block truncate text-sm font-medium">{t.title}</span>
                            <span className="block truncate font-mono text-[11px] text-muted">
                              {docs.length > 1 ? `${d.label} · ` : ""}p. {t.page}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              onSend({
                                action: "exam_quiz",
                                message: `Give me an oral check on "${t.title}" (${d.label} p. ${t.page}).`,
                              })
                            }
                            className="shrink-0 text-muted hover:text-ink hover:underline disabled:opacity-40"
                          >
                            Oral check
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </div>
        ) : tab === "formulas" && rapidFlip && flipDeck.length > 0 ? (
          <RapidFlipDeck
            cards={flipDeck}
            busy={busy}
            onJump={onJump}
            onExample={(card) =>
              onSend({
                action: "exam_model",
                message: `Walk through "${card.front}"${card.page ? ` (${card.docLabel} p. ${card.page})` : ""} with a tiny concrete worked example.`,
              })
            }
            onExit={() => setRapidFlip(false)}
          />
        ) : tab === "formulas" && (formulaScope === "all" ? docsWithSheets.length > 0 : Boolean(sheet)) ? (
          <div className="animate-enter space-y-4 px-5 py-4">
            {/* Formulas toolbar: scope, Rapid Flip, Blur */}
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-ink/25 bg-paper p-2 text-xs">
              {docsWithSheets.length > 1 && (
                <div className="inline-flex rounded-lg border border-ink/25 bg-panel p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setFormulaScope("doc")}
                    className={`rounded px-2 py-0.5 font-medium ${formulaScope === "doc" ? "bg-ink text-on-ink" : "text-muted hover:text-ink"}`}
                  >
                    {doc.label}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormulaScope("all")}
                    className={`rounded px-2 py-0.5 font-medium ${formulaScope === "all" ? "bg-ink text-on-ink" : "text-muted hover:text-ink"}`}
                  >
                    All ({totalFormulasCount})
                  </button>
                </div>
              )}
              <button
                type="button"
                aria-pressed={recallBlur}
                onClick={() => {
                  setRecallBlur((v) => !v);
                  setRevealed({});
                }}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition ${
                  recallBlur ? "border-ink bg-brand text-ink shadow-hard-sm" : "border-ink/30 bg-panel hover:border-ink"
                }`}
              >
                <span aria-hidden className={`size-1.5 rounded-full ${recallBlur ? "bg-ink" : "bg-muted"}`} />
                {recallBlur ? `Blur (${revealedCount}/${activeBlurKeys.length})` : "Blur"}
              </button>
              {recallBlur && (
                <button
                  type="button"
                  onClick={() =>
                    setRevealed(
                      revealedCount === activeBlurKeys.length ? {} : Object.fromEntries(activeBlurKeys.map((k) => [k, true])),
                    )
                  }
                  className="rounded-md px-1.5 py-1 text-muted hover:bg-panel hover:text-ink"
                >
                  {revealedCount === activeBlurKeys.length ? "Hide all" : "Show all"}
                </button>
              )}
              <span className="flex-1" />
              {flipDeck.length > 0 && (
                <button
                  type="button"
                  onClick={() => setRapidFlip(true)}
                  title="Flip through your cards and pitfalls with Space / 1 / 2"
                  className="rounded-lg border border-ink bg-ink px-2.5 py-1 font-medium text-on-ink transition hover:opacity-85"
                >
                  Rapid Flip ({flipDeck.length})
                </button>
              )}
            </div>

            {formulaScope === "doc" && <Eyebrow>{cram.cards}</Eyebrow>}
            {scopedFormulas.length > 4 && (
              <input
                value={formulaQuery}
                onChange={(e) => setFormulaQuery(e.target.value)}
                placeholder={formulaScope === "all" ? "Search cards across all files…" : `Filter ${cram.cardsHint}…`}
                aria-label="Filter recall cards"
                className={`${inputClass} py-1.5 text-xs`}
              />
            )}

            {filteredFormulas.length === 0 ? (
              <p className="text-xs text-muted">
                {scopedFormulas.length ? "No matching entries." : `No ${cram.cardsHint} found yet.`}
              </p>
            ) : (
              <ul className="space-y-2">
                {filteredFormulas.map(({ doc: d, f, key }) => {
                  const hidden = recallBlur && !revealed[key];
                  return (
                    <li key={key} className="rounded-xl border border-line bg-panel p-3 transition hover:border-ink/50">
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="text-sm font-medium">{f.term}</p>
                        <div className="flex shrink-0 items-center gap-2 text-[11px]">
                          {f.page && (
                            <button
                              type="button"
                              onClick={() => onJump(f.page!, d.id)}
                              className="font-mono text-muted hover:text-ink hover:underline"
                            >
                              {formulaScope === "all" && docs.length > 1 ? `${d.label} ` : ""}p. {f.page}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              onSend({
                                action: "exam_model",
                                message: `Walk through "${f.term}"${f.page ? ` (${d.label} p. ${f.page})` : ""} with a tiny concrete worked example.`,
                              })
                            }
                            className="text-muted hover:text-ink hover:underline disabled:opacity-40"
                          >
                            Example
                          </button>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => recallBlur && setRevealed((r) => ({ ...r, [key]: !r[key] }))}
                        className={`mt-2 block w-full rounded-lg text-left transition ${
                          recallBlur ? "cursor-pointer border border-dashed border-ink/25 bg-paper px-2.5 py-2 hover:border-ink/50" : "cursor-default"
                        }`}
                      >
                        <div className={`space-y-1.5 transition duration-200 ${hidden ? "select-none blur-[6px] opacity-40" : ""}`}>
                          {f.latex && (
                            <div className="overflow-x-auto py-0.5 text-sm" dangerouslySetInnerHTML={{ __html: renderLatex(f.latex) }} />
                          )}
                          {f.answer && <p className="text-xs leading-relaxed text-ink/85">{f.answer}</p>}
                        </div>
                        {hidden && <span className="mt-1 block font-mono text-[10px] text-muted uppercase">Tap to reveal</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : !sheet ? (
          <div className="space-y-5 px-5 py-5">
            <section className="animate-enter rounded-xl border border-ink bg-paper p-4">
              <p className="font-serif text-lg leading-snug">Instant Cram Sheet</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Distils <b className="text-ink">{doc.title}</b> into a page-linked concept map, recall cards for {LENS[lens].cram.cardsHint}, and the mix-ups that cost marks, in your course&apos;s own terms. Kept with this file.
              </p>
              {error && <p className="mt-2.5 rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">{error}</p>}
              <div className="mt-3">
                <LensSelect lens={lens} onPick={(next) => onLens(doc.id, next)} />
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={loading || busy}
                  onClick={() => void buildCurrent(false)}
                  className={`${buttonClass} flex-1 py-2 text-xs`}
                >
                  {loading && <span aria-hidden className="size-3 animate-spin rounded-full border-2 border-on-ink/30 border-t-on-ink" />}
                  {batchProgress ? batchProgress : loading ? "Distilling your notes…" : "Build cram sheet"}
                </button>
                {docsMissingSheets.length > 1 && !loading && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void buildAllMissing()}
                    className={`${ghostButtonClass} py-2 text-xs`}
                  >
                    Build all ({docsMissingSheets.length})
                  </button>
                )}
              </div>
            </section>

            {/* Quick guide to zero-AI PDF Recall Mask & Cross-Tab Formula Pinning */}
            <section className="space-y-2 rounded-xl border border-dashed border-ink/35 bg-panel p-4 text-xs leading-relaxed text-muted">
              <p className="font-medium text-ink">Zero-AI tools right on the PDF</p>
              <p>
                <b className="text-ink">Recall Mask (m):</b> highlight key lines, or draw boxes over the labels on a diagram, pathway, circuit or map. <b className="text-ink">Space</b> steps through them one by one.
              </p>
              <p>
                <b className="text-ink">Pin across tabs (c):</b> capture any table or figure and click <b className="text-ink">Pin</b>. It stays floating even when you switch tabs to a past exam paper.
              </p>
            </section>

            <section>
              <Eyebrow>Co-study lenses</Eyebrow>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {(
                  [
                    ["exam_hint", "Hint only"],
                    ["exam_model", "Exam answer"],
                    ["exam_quiz", "Oral check"],
                    ["exam_traps", "Pitfalls"],
                    ["exam_mnemonic", "Memory hook"],
                  ] as const
                ).map(([action, label]) => (
                  <button
                    key={action}
                    type="button"
                    disabled={busy}
                    onClick={() => onSend({ action })}
                    className="rounded-full border border-ink/30 bg-panel px-3 py-1 text-xs font-medium transition hover:border-ink hover:bg-ink hover:text-on-ink disabled:opacity-40"
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>
          </div>
        ) : (
          /* Cram Sheet (topics + pitfalls) tab */
          <div className="animate-enter space-y-5 px-5 py-4">
            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-ink/25 bg-paper p-2 text-xs">
              <button
                type="button"
                aria-pressed={recallBlur}
                onClick={() => {
                  setRecallBlur((v) => !v);
                  setRevealed({});
                }}
                className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium transition ${
                  recallBlur ? "border-ink bg-brand text-ink shadow-hard-sm" : "border-ink/30 bg-panel hover:border-ink"
                }`}
              >
                <span aria-hidden className={`size-1.5 rounded-full ${recallBlur ? "bg-ink" : "bg-muted"}`} />
                {recallBlur ? "Blur pitfalls on" : "Blur pitfalls"}
              </button>
              <span className="flex-1" />
              <button
                type="button"
                onClick={() => printCribSheet([{ doc, sheet }])}
                title="Open a 2-column printable crib sheet"
                className="rounded-md px-2 py-1 text-muted hover:bg-panel hover:text-ink"
              >
                Print
              </button>
              <button type="button" onClick={() => void copyMarkdown(false)} className="rounded-md px-2 py-1 text-muted hover:bg-panel hover:text-ink">
                {copied ? "Copied ✓" : "Copy .md"}
              </button>
              <button
                type="button"
                disabled={loading || busy}
                onClick={() => void buildCurrent(true)}
                className="rounded-md px-2 py-1 text-muted hover:bg-panel hover:text-ink disabled:opacity-40"
              >
                {loading ? "…" : "Refresh"}
              </button>
            </div>

            {(sheet.lens ?? "stem") !== lens && (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-ink/40 px-3 py-2 text-xs">
                <span className="text-muted">Written as {LENS[sheet.lens ?? "stem"].name}.</span>
                <button type="button" disabled={loading || busy} onClick={() => void buildCurrent(true)} className="shrink-0 font-medium underline underline-offset-4 hover:opacity-70 disabled:opacity-40">
                  {loading ? "Rewriting…" : `Rewrite for ${LENS[lens].name}`}
                </button>
              </div>
            )}
            <LensSelect lens={lens} onPick={(next) => onLens(doc.id, next)} />

            {error && <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">{error}</p>}

            {sheet.summary && (
              <p className="rounded-xl border border-ink bg-brand-faint p-3.5 text-sm leading-relaxed font-medium">
                {sheet.summary}
              </p>
            )}

            {sheet.topics.length > 0 && (
              <section>
                <div className="flex items-baseline justify-between">
                  <Eyebrow>Core concepts</Eyebrow>
                  <span className="font-mono text-[10px] text-muted">tap status to track mastery</span>
                </div>
                <ol className="mt-2 divide-y divide-line rounded-xl border border-line bg-panel">
                  {sheet.topics.map((t, i) => {
                    const key = topicKey(doc.id, t.title);
                    const c = confidence[key] ?? "unseen";
                    return (
                      <li key={`${t.title}-${i}`} className="flex items-start gap-2.5 px-3 py-2.5">
                        <span
                          className={`mt-0.5 shrink-0 rounded px-1.5 py-px font-mono text-[10px] font-medium uppercase ${
                            t.weight === "high" ? "bg-brand text-ink" : "border border-ink/25 text-muted"
                          }`}
                        >
                          {t.weight === "high" ? "Core" : "Sub"}
                        </span>
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() => onJump(t.page, doc.id)}
                            className="text-left text-sm leading-snug font-medium hover:underline"
                          >
                            {t.title}
                          </button>
                          {t.summary && <p className="mt-0.5 text-xs leading-relaxed text-muted">{t.summary}</p>}
                          <div className="mt-1.5 flex items-center gap-2.5 text-[11px]">
                            <button
                              type="button"
                              onClick={() => onJump(t.page, doc.id)}
                              className="font-mono text-muted hover:text-ink hover:underline"
                            >
                              p. {t.page}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                onSend({
                                  action: "exam_model",
                                  message: `Give me the clean exam-ready breakdown of "${t.title}" (${doc.label} p. ${t.page}).`,
                                })
                              }
                              className="text-muted hover:text-ink hover:underline disabled:opacity-40"
                            >
                              Break down
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                onSend({
                                  action: "exam_quiz",
                                  message: `Give me an oral check on "${t.title}" (${doc.label} p. ${t.page}).`,
                                })
                              }
                              className="text-muted hover:text-ink hover:underline disabled:opacity-40"
                            >
                              Oral check
                            </button>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => cycleConf(key)}
                          title="Cycle confidence: To review → Shaky → Got it"
                          className={`mt-0.5 shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${CONF_STYLE[c]}`}
                        >
                          {CONF_LABEL[c]}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>
            )}

            {sheet.traps.length > 0 && (
              <section>
                <Eyebrow>{cram.traps}</Eyebrow>
                <ul className="mt-2 space-y-2">
                  {sheet.traps.map((tr, i) => {
                    const key = `${doc.id}:t:${i}`;
                    const hidden = recallBlur && !revealed[key];
                    return (
                      <li key={`${tr.title}-${i}`} className="rounded-xl border border-line bg-panel p-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <p className="text-sm font-medium">{tr.title}</p>
                          <div className="flex shrink-0 items-center gap-2 text-[11px]">
                            {tr.page && (
                              <button
                                type="button"
                                onClick={() => onJump(tr.page!, doc.id)}
                                className="font-mono text-muted hover:text-ink hover:underline"
                              >
                                p. {tr.page}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                onSend({
                                  action: "exam_traps",
                                  message: `Explain this pitfall in detail with a quick concrete example: "${tr.title}" — ${tr.detail}`,
                                })
                              }
                              className="text-muted hover:text-ink hover:underline disabled:opacity-40"
                            >
                              Ask
                            </button>
                          </div>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-muted">{tr.detail}</p>
                        {tr.fix && (
                          <button
                            type="button"
                            onClick={() => recallBlur && setRevealed((r) => ({ ...r, [key]: !r[key] }))}
                            className={`mt-2 block w-full rounded-lg border border-line bg-paper px-2.5 py-1.5 text-left text-xs ${
                              recallBlur ? "cursor-pointer hover:border-ink/40" : "cursor-default"
                            }`}
                          >
                            <span className="font-mono text-[10px] font-medium text-ink uppercase">Check: </span>
                            <span className={`text-ink/85 transition duration-200 ${hidden ? "select-none blur-[6px] opacity-40" : ""}`}>
                              {tr.fix}
                            </span>
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------- Rapid Flip Card Deck */

// Zero-AI, keyboard-driven active recall flash-flipper over YOUR own Cram Sheet
// formulas, definitions, and pitfalls. Space flips; 1 = Again (re-queues soon);
// 2 = Got it (clears the card).
function RapidFlipDeck({
  cards,
  busy,
  onJump,
  onExample,
  onExit,
}: {
  cards: FlipCard[];
  busy: boolean;
  onJump: (page: number, docId?: string | null) => void;
  onExample: (card: FlipCard) => void;
  onExit: () => void;
}) {
  const [queue, setQueue] = useState<FlipCard[]>(() => cards);
  const [flipped, setFlipped] = useState(false);
  const [cleared, setCleared] = useState(0);
  const [turn, setTurn] = useState<{ n: number; dir: "init" | "next" | "retry" }>({ n: 0, dir: "init" });
  const current = queue[0] ?? null;

  function mark(gotIt: boolean) {
    if (!current) return;
    setFlipped(false);
    setTurn((t) => ({ n: t.n + 1, dir: gotIt ? "next" : "retry" }));
    if (gotIt) {
      setCleared((n) => n + 1);
      setQueue((q) => q.slice(1));
    } else {
      // Re-insert 3 positions ahead so shaky items come back quickly.
      setQueue((q) => {
        const rest = q.slice(1);
        const at = Math.min(2, rest.length);
        return [...rest.slice(0, at), current, ...rest.slice(at)];
      });
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onExit();
        return;
      }
      if (!current) return;
      if (e.key === " " || (e.key === "Enter" && t?.tagName !== "BUTTON")) {
        e.preventDefault();
        setFlipped((v) => !v);
      } else if (flipped && e.key === "1") {
        e.preventDefault();
        mark(false);
      } else if (flipped && e.key === "2") {
        e.preventDefault();
        mark(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!current) {
    return (
      <div className="space-y-4 px-5 py-10 text-center">
        <div className="animate-pop">
          <Eyebrow>Rapid Flip</Eyebrow>
        </div>
        <p className="animate-pop font-serif text-3xl" style={{ animationDelay: "50ms" }}>
          All {cards.length} locked in.
        </p>
        <p className="animate-pop text-xs text-muted" style={{ animationDelay: "80ms" }}>
          Every card and pitfall in this deck cleared.
        </p>
        <div className="animate-pop flex justify-center gap-2 pt-2" style={{ animationDelay: "110ms" }}>
          <button
            type="button"
            onClick={() => {
              setQueue(cards);
              setCleared(0);
              setFlipped(false);
              setTurn({ n: 0, dir: "init" });
            }}
            className={`${buttonClass} py-1.5 text-xs`}
          >
            Flip again
          </button>
          <button type="button" onClick={onExit} className={`${ghostButtonClass} py-1.5 text-xs`}>
            Back to list
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="animate-enter space-y-4 px-5 py-5">
      <div className="flex items-center gap-2.5 text-xs">
        <span className="font-mono text-muted tabular-nums">
          {cleared}/{cards.length} cleared · {queue.length} left
        </span>
        <div className="h-1 flex-1 overflow-hidden rounded-full bg-line">
          <div className="h-full bg-ok transition-[width] duration-300 ease-[var(--ease-out)]" style={{ width: `${(cleared / Math.max(1, cards.length)) * 100}%` }} />
        </div>
        <button type="button" onClick={onExit} className="text-muted hover:text-ink">
          Done
        </button>
      </div>

      <div
        key={`${current.id}-${turn.n}`}
        className={`rounded-2xl border border-ink bg-panel p-5 shadow-hard-sm ${
          turn.dir === "next" ? "animate-card-next" : turn.dir === "retry" ? "animate-card-retry" : ""
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className={`rounded px-1.5 py-px font-mono text-[10px] font-medium uppercase ${current.kind === "card" ? "bg-ink text-on-ink" : "bg-brand text-ink"}`}>
            {current.badge}
          </span>
          {current.page && (
            <button
              type="button"
              onClick={() => onJump(current.page!, current.docId)}
              className="font-mono text-muted hover:text-ink hover:underline"
            >
              {current.docLabel} p. {current.page}
            </button>
          )}
        </div>

        <p className="mt-3 font-serif text-xl leading-snug">{current.front}</p>

        {!flipped ? (
          <button
            type="button"
            onClick={() => setFlipped(true)}
            className="mt-5 flex w-full items-center justify-center rounded-xl border border-dashed border-ink/40 bg-paper px-4 py-6 text-xs font-medium text-muted transition hover:border-ink hover:text-ink"
          >
            Tap or press Space to reveal
          </button>
        ) : (
          <div className="animate-pop mt-4 space-y-3 border-t border-line pt-4">
            {current.latex && (
              <div
                className="overflow-x-auto rounded-lg border border-line bg-paper px-3 py-2 text-base"
                dangerouslySetInnerHTML={{ __html: renderLatex(current.latex) }}
              />
            )}
            {current.back && <p className="text-sm leading-relaxed text-ink/90">{current.back}</p>}
            <div className="flex items-center justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={() => onExample(current)}
                className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline disabled:opacity-40"
              >
                Worked example →
              </button>
            </div>
          </div>
        )}
      </div>

      {flipped && (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => mark(false)}
            className={`${ghostButtonClass} border-warn/60 py-2 text-xs text-warn hover:border-warn`}
          >
            1 · Still shaky (repeat)
          </button>
          <button
            type="button"
            onClick={() => mark(true)}
            className={`${buttonClass} py-2 text-xs`}
          >
            2 · Got it
          </button>
        </div>
      )}

      <p className="font-mono text-[10px] text-muted">Space flip · 1 repeat soon · 2 got it · Esc exit</p>
    </div>
  );
}

// Which field's cards to make. Detected on its own; a choice is kept with the file.
function LensSelect({ lens, onPick }: { lens: Lens; onPick: (lens: Lens) => void }) {
  return (
    <label className="flex items-center gap-2 text-xs text-muted">
      Field
      <select
        value={lens}
        onChange={(e) => isLens(e.target.value) && onPick(e.target.value)}
        className="h-7 min-w-0 cursor-pointer rounded-md border border-ink/25 bg-panel px-1.5 text-xs font-medium text-ink outline-none transition hover:border-ink focus-visible:border-ink"
      >
        {LENSES.map((l) => (
          <option key={l} value={l}>
            {LENS[l].name}
          </option>
        ))}
      </select>
    </label>
  );
}
