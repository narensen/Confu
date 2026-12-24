"use client";

import katex from "katex";
import "katex/dist/katex.min.css";
import { LENS } from "@/lib/discipline";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ExamSheet } from "@/lib/exam";
import type { PaperXRay } from "@/lib/paper";
import type { PaperIndex } from "@/lib/pdf/paper-index";
import type { Highlight, OutlineItem, Rect } from "@/lib/types";
import type { StickyPin } from "./StickyPins";

type JumpItem = {
  id: string;
  kind: "section" | "figure" | "table" | "equation" | "callout" | "notation" | "exam" | "footnote" | "ref" | "highlight";
  badge: string;
  title: string;
  sub?: string;
  page: number;
  latex?: string;
  pinData?: { id: string; label: string; page: number; rect: Rect; caption?: string };
  search: string;
};

const KIND_ORDER: Record<JumpItem["kind"], number> = {
  section: 0,
  exam: 1,
  figure: 2,
  table: 3,
  equation: 4,
  callout: 5,
  notation: 6,
  highlight: 7,
  footnote: 8,
  ref: 9,
};

function renderLatex(sym: string): string {
  try {
    return katex.renderToString(sym, { throwOnError: false, strict: "ignore", displayMode: false });
  } catch {
    return sym;
  }
}

// Instant Spotlight-style palette inside the PDF viewer (press `g` or click
// the section breadcrumb). Fuzzy-jumps to any section, figure, table, equation,
// theorem, symbol, highlight, or bibliography reference — and Shift+Enter pins
// visuals right onto the Sticky Pin Dock without leaving your current page.
export function PaperJumpPalette({
  outline,
  paperIndex,
  xray,
  examSheet,
  highlights,
  currentPage,
  renderCrop,
  onJump,
  onPin,
  onClose,
}: {
  outline: OutlineItem[] | null;
  paperIndex: PaperIndex | null;
  xray?: PaperXRay | null;
  examSheet?: ExamSheet | null;
  highlights: Highlight[];
  currentPage: number;
  renderCrop: (page: number, rect: Rect) => Promise<string | null>;
  onJump: (page: number) => void;
  onPin: (pin: StickyPin) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [pinningId, setPinningId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [onClose]);

  const items = useMemo<JumpItem[]>(() => {
    const out: JumpItem[] = [];

    // Sections (prefer X-Ray semantic sections if present, merge outline)
    const seenSec = new Set<string>();
    for (const s of xray?.sections ?? []) {
      const k = `${s.page}:${s.title.toLowerCase()}`;
      seenSec.add(k);
      out.push({
        id: `xsec:${k}`,
        kind: "section",
        badge: "Sec",
        title: s.title,
        sub: s.takeaway,
        page: s.page,
        search: `section ${s.title} ${s.takeaway} p.${s.page}`.toLowerCase(),
      });
    }
    for (const o of outline ?? []) {
      const k = `${o.page}:${o.title.toLowerCase()}`;
      if (seenSec.has(k)) continue;
      out.push({
        id: `sec:${k}`,
        kind: "section",
        badge: "Sec",
        title: o.title,
        page: o.page,
        search: `section ${o.title} p.${o.page}`.toLowerCase(),
      });
    }

    if (paperIndex) {
      for (const f of paperIndex.figures.values()) {
        out.push({
          id: f.id,
          kind: "figure",
          badge: f.label,
          title: f.caption.replace(/^(?:Figure|Fig\.?)\s*\d+[a-z]?\s*[:.\-–—]?\s*/i, "") || f.label,
          page: f.page,
          pinData: { id: f.id, label: f.label, page: f.page, rect: f.rect, caption: f.caption },
          search: `${f.label} fig ${f.num} ${f.caption} p.${f.page}`.toLowerCase(),
        });
      }
      for (const t of paperIndex.tables.values()) {
        out.push({
          id: t.id,
          kind: "table",
          badge: t.label,
          title: t.caption.replace(/^(?:Table|Tab\.?)\s*[\dIVXa-z]+\s*[:.\-–—]?\s*/i, "") || t.label,
          page: t.page,
          pinData: { id: t.id, label: t.label, page: t.page, rect: t.rect, caption: t.caption },
          search: `${t.label} tab ${t.num} ${t.caption} p.${t.page}`.toLowerCase(),
        });
      }
      for (const eq of paperIndex.equations.values()) {
        out.push({
          id: eq.id,
          kind: "equation",
          badge: eq.label,
          title: eq.caption,
          page: eq.page,
          pinData: { id: eq.id, label: eq.label, page: eq.page, rect: eq.rect, caption: eq.caption },
          search: `${eq.label} eq equation ${eq.num} ${eq.caption} p.${eq.page}`.toLowerCase(),
        });
      }
      for (const c of paperIndex.callouts.values()) {
        if (c.heading) continue; // already there as a section
        out.push({
          id: c.id,
          kind: "callout",
          badge: c.label,
          title: c.snippet,
          page: c.page,
          pinData: { id: c.id, label: c.label, page: c.page, rect: c.rect, caption: c.snippet },
          search: `${c.label} ${c.subtype} ${c.snippet} p.${c.page}`.toLowerCase(),
        });
      }
      for (const n of [...paperIndex.footnotes.values()].flat()) {
        out.push({
          id: n.id,
          kind: "footnote",
          badge: `n. ${n.num}`,
          title: n.text.slice(0, 220),
          page: n.page,
          search: `footnote endnote note ${n.num} ${n.text} p.${n.page}`.toLowerCase(),
        });
      }
      for (const r of paperIndex.allRefs) {
        out.push({
          id: `ref:${r.key}:${r.page}`,
          kind: "ref",
          badge: r.num ? `[${r.num}]` : "Ref",
          title: r.title,
          sub: [r.authors, r.year].filter(Boolean).join(" · ") || undefined,
          page: r.page,
          search: `ref citation ${r.num ?? ""} ${r.title} ${r.authors} ${r.year ?? ""}`.toLowerCase(),
        });
      }
    }

    // Terms and authorities are plain words; only symbols are typeset.
    const math = LENS[xray?.lens ?? "stem"].glossary.math;
    for (const sym of xray?.notation ?? []) {
      if (!sym.page) continue;
      out.push({
        id: `sym:${sym.symbol}:${sym.page}`,
        kind: "notation",
        badge: math ? "Sym" : "Term",
        title: math ? sym.meaning : `${sym.symbol}: ${sym.meaning}`,
        latex: math ? sym.symbol : undefined,
        page: sym.page,
        search: `symbol notation ${sym.symbol} ${sym.meaning} p.${sym.page}`.toLowerCase(),
      });
    }

    if (examSheet) {
      for (const t of examSheet.topics) {
        out.push({
          id: `etopic:${t.title}:${t.page}`,
          kind: "exam",
          badge: t.weight === "high" ? "High" : "Topic",
          title: t.title,
          sub: t.summary,
          page: t.page,
          search: `exam topic high yield ${t.title} ${t.summary} p.${t.page}`.toLowerCase(),
        });
      }
      for (const f of examSheet.formulas) {
        if (!f.page) continue;
        out.push({
          id: `eform:${f.term}:${f.page}`,
          kind: "exam",
          badge: "Def",
          title: f.term,
          sub: f.answer,
          latex: f.latex ?? undefined,
          page: f.page,
          search: `formula definition ${f.term} ${f.latex ?? ""} ${f.answer} p.${f.page}`.toLowerCase(),
        });
      }
      for (const tr of examSheet.traps) {
        if (!tr.page) continue;
        out.push({
          id: `etrap:${tr.title}:${tr.page}`,
          kind: "exam",
          badge: "Trap",
          title: tr.title,
          sub: tr.fix || tr.detail,
          page: tr.page,
          search: `trap mistake ${tr.title} ${tr.detail} ${tr.fix} p.${tr.page}`.toLowerCase(),
        });
      }
    }

    for (const h of highlights) {
      if (h.kind !== "text" || !h.selected_text) continue;
      out.push({
        id: `hl:${h.id}`,
        kind: "highlight",
        badge: "Mark",
        title: h.note ? `${h.note} — "${h.selected_text}"` : h.selected_text,
        page: h.page_number,
        search: `highlight note ${h.selected_text} ${h.note ?? ""} p.${h.page_number}`.toLowerCase(),
      });
    }

    return out.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.page - b.page);
  }, [examSheet, highlights, outline, paperIndex, xray]);

  const filtered = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return items.slice(0, 40);
    return items.filter((it) => terms.every((t) => it.search.includes(t))).slice(0, 40);
  }, [items, query]);

  const safeActive = filtered.length ? Math.min(active, filtered.length - 1) : 0;

  async function pinItem(it: JumpItem) {
    if (!it.pinData) return;
    setPinningId(it.id);
    try {
      const img = await renderCrop(it.pinData.page, it.pinData.rect);
      if (img) {
        onPin({
          id: it.pinData.id,
          label: it.pinData.label,
          page: it.pinData.page,
          image: img,
          caption: it.pinData.caption,
        });
        onClose();
      }
    } finally {
      setPinningId(null);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = filtered.length ? (safeActive + 1) % filtered.length : 0;
      setActive(next);
      listRef.current?.children[next]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const next = filtered.length ? (safeActive - 1 + filtered.length) % filtered.length : 0;
      setActive(next);
      listRef.current?.children[next]?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = filtered[safeActive];
      if (!chosen) {
        // Direct page number typing: e.g. "7" or "p. 7"
        const m = query.trim().match(/^p?\.?\s*(\d{1,4})$/i);
        if (m) {
          onJump(Number(m[1]));
          onClose();
        }
        return;
      }
      if (e.shiftKey && chosen.pinData) {
        void pinItem(chosen);
      } else {
        onJump(chosen.page);
        onClose();
      }
    }
  }

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label="Jump inside paper"
      className="absolute top-3 left-1/2 z-30 flex max-h-[min(28rem,calc(100%-1.5rem))] w-[min(32rem,calc(100%-1.5rem))] -translate-x-1/2 flex-col overflow-hidden rounded-xl border border-ink bg-panel shadow-hard"
    >
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className="shrink-0 text-muted">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder={
            examSheet
              ? "Jump to topic, formula, trap, section, highlight, or page #…"
              : "Jump to section, Fig. 2, Eq. (3), symbol, [14], or page #…"
          }
          aria-label="Jump inside this paper"
          className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted/80"
        />
        <span className="shrink-0 font-mono text-[11px] text-muted">p. {currentPage}</span>
        <button type="button" onClick={onClose} aria-label="Close jump palette" className="rounded px-1 text-xs text-muted hover:text-ink">
          ✕
        </button>
      </div>

      {filtered.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-muted">
          {items.length ? "No match. Type a page number and press Enter to jump." : "Indexing this paper — type a page number and press Enter."}
        </p>
      ) : (
        <ul ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {filtered.map((it, i) => {
            const on = i === safeActive;
            return (
              <li key={it.id} className="flex items-center gap-1">
                <button
                  type="button"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => {
                    onJump(it.page);
                    onClose();
                  }}
                  className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                    on ? "bg-paper text-ink" : "text-ink/85 hover:bg-paper/60"
                  }`}
                >
                  {it.latex ? (
                    <span
                      className="flex min-w-12 shrink-0 items-center justify-center rounded border border-ink/25 bg-panel px-1.5 py-0.5 text-xs"
                      dangerouslySetInnerHTML={{ __html: renderLatex(it.latex) }}
                    />
                  ) : (
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                        it.kind === "figure" || it.kind === "table" || it.kind === "equation"
                          ? "bg-ink text-on-ink"
                          : it.kind === "highlight" || (it.kind === "exam" && it.badge === "High")
                            ? "bg-brand text-ink"
                            : "border border-ink/25 bg-panel text-muted"
                      }`}
                    >
                      {it.badge}
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{it.title}</span>
                    {it.sub && <span className="block truncate text-[11px] text-muted">{it.sub}</span>}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-muted">p. {it.page}</span>
                </button>
                {it.pinData && (
                  <button
                    type="button"
                    disabled={pinningId === it.id}
                    onClick={() => void pinItem(it)}
                    title="Pin floating to viewer without leaving your page (Shift+Enter)"
                    className="shrink-0 rounded-md border border-ink/25 bg-panel px-2 py-1 text-[11px] font-medium text-muted transition hover:border-ink hover:text-ink disabled:opacity-40"
                  >
                    {pinningId === it.id ? "…" : "Pin"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex items-center justify-between gap-3 border-t border-line bg-paper px-3 py-1.5 font-mono text-[10px] text-muted">
        <span>↑↓ navigate · ↵ jump · ⇧↵ pin figure/eq</span>
        <span>esc close</span>
      </div>
    </div>
  );
}
