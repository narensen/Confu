"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { JSON_HEADERS } from "@/lib/ai-errors";
import { type PaperCallout, type PaperFootnote, type PaperIndex, type PaperRef, type PaperVisual } from "@/lib/pdf/paper-index";
import type { PaperMeta } from "@/lib/pdf/add-paper";
import { track } from "@/lib/telemetry";
import type { Rect } from "@/lib/types";
import type { StickyPin } from "./StickyPins";

export type XRayAnchor = {
  target: string; // "figure:2" | "table:1" | "equation:4" | "callout:theorem:1" | "footnote:3@12" | "ref:12,14" | "author:vaswani:2017"
  sourcePage: number;
  x: number; // viewport clientX center
  top: number; // viewport clientY top of token
  bottom: number; // viewport clientY bottom of token
};

// Session-wide cache of resolved citation metadata so re-hovering [14] is instant.
const resolvedCache = new Map<string, PaperMeta | null>();

function lookupQuery(ref: PaperRef): string {
  if (ref.arxivId) return `arXiv:${ref.arxivId}`;
  if (ref.doi) return ref.doi;
  return ref.title || ref.raw.slice(0, 140);
}

export function PaperXRayPeek({
  anchor,
  index,
  renderCrop,
  hostRef,
  pinnedIds,
  busy,
  onEnter,
  onLeave,
  onClose,
  onJump,
  onPin,
  onExplainVisual,
  onAskRef,
  onAskNote,
  onAddPaper,
}: {
  anchor: XRayAnchor;
  index: PaperIndex;
  renderCrop: (page: number, rect: Rect) => Promise<string | null>;
  hostRef: React.RefObject<HTMLElement | null>;
  pinnedIds: Set<string>;
  busy: boolean;
  onEnter: () => void;
  onLeave: () => void;
  onClose: () => void;
  onJump: (page: number) => void;
  onPin: (pin: StickyPin) => void;
  onExplainVisual: (item: PaperVisual | PaperCallout, image: string | null) => void;
  onAskRef: (ref: PaperRef, sourcePage: number) => void;
  onAskNote: (note: PaperFootnote, sourcePage: number) => void;
  onAddPaper?: (paper: PaperMeta) => Promise<void>;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; originX: number; placeAbove: boolean } | null>(null);

  // Resolve what this anchor points to.
  const [kind, rest] = (() => {
    const i = anchor.target.indexOf(":");
    return i < 0 ? [anchor.target, ""] : [anchor.target.slice(0, i), anchor.target.slice(i + 1)];
  })();

  const visual: PaperVisual | null =
    kind === "figure"
      ? (index.figures.get(rest) ?? null)
      : kind === "table"
        ? (index.tables.get(rest) ?? null)
        : kind === "equation"
          ? (index.equations.get(rest) ?? null)
          : null;
  const callout: PaperCallout | null = kind === "callout" ? (index.callouts.get(rest) ?? null) : null;
  const note: PaperFootnote | null = kind === "footnote" ? (index.footnotes.get(rest.split("@")[0])?.find((n) => n.id === anchor.target) ?? null) : null;
  const refs: PaperRef[] =
    kind === "ref"
      ? rest
          .split(",")
          .map((n) => index.refs.get(n))
          .filter((r): r is PaperRef => Boolean(r))
      : kind === "author"
        ? (index.authorRefs.get(rest) ?? [])
        : [];

  const visualOrCallout = visual ?? callout;

  // Render high-DPI crop on demand for figures, tables, equations, and callouts.
  const [crop, setCrop] = useState<{ id: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!visualOrCallout) return;
    let live = true;
    void renderCrop(visualOrCallout.page, visualOrCallout.rect).then((url) => {
      if (live) setCrop({ id: visualOrCallout.id, url });
    });
    return () => {
      live = false;
    };
  }, [renderCrop, visualOrCallout]);

  const cropUrl = visualOrCallout && crop?.id === visualOrCallout.id ? crop.url : null;
  const cropLoading = Boolean(visualOrCallout && crop?.id !== visualOrCallout.id);

  // Position cleanly inside the viewer without clipping.
  useLayoutEffect(() => {
    const el = cardRef.current;
    const host = hostRef.current;
    if (!el || !host) return;
    const hb = host.getBoundingClientRect();
    const w = el.offsetWidth || 380;
    const h = el.offsetHeight || 220;
    const pad = 12;
    const rawLeft = anchor.x - hb.left - w / 2;
    const left = Math.max(pad, Math.min(rawLeft, hb.width - w - pad));
    const spaceBelow = hb.bottom - anchor.bottom - pad;
    const spaceAbove = anchor.top - hb.top - pad;
    const placeAbove = spaceBelow < h + 10 && spaceAbove > spaceBelow;
    const rawTop = placeAbove ? anchor.top - hb.top - h - 10 : anchor.bottom - hb.top + 10;
    const top = Math.max(pad, Math.min(rawTop, hb.height - h - pad));
    const originX = Math.max(16, Math.min(w - 16, anchor.x - hb.left - left));
    setPos({ left, top, originX, placeAbove });
  }, [anchor, cropUrl, hostRef]);

  if (!visualOrCallout && !note && !refs.length) return null;

  return (
    <div
      ref={cardRef}
      role="dialog"
      aria-label={visualOrCallout ? `Preview of ${visualOrCallout.label}` : note ? `Preview of ${note.label}` : "Citation preview"}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      style={
        pos
          ? {
              left: pos.left,
              top: pos.top,
              transformOrigin: `${Math.round(pos.originX)}px ${pos.placeAbove ? "100%" : "0%"}`,
            }
          : { left: 12, top: 12, visibility: "hidden" }
      }
      className={`${pos ? (pos.placeAbove ? "animate-pop-up" : "animate-pop-down") : ""} absolute z-40 w-[min(27rem,calc(100%-1.5rem))] overflow-hidden rounded-xl border border-ink bg-panel shadow-hard`}
    >
      {visualOrCallout ? (
        <VisualPeek
          item={visualOrCallout}
          cropUrl={cropUrl}
          loading={cropLoading}
          pinned={pinnedIds.has(visualOrCallout.id)}
          busy={busy}
          onClose={onClose}
          onJump={() => {
            onJump(visualOrCallout.page);
            onClose();
          }}
          onPin={() => {
            if (!cropUrl) return;
            onPin({
              id: visualOrCallout.id,
              label: visualOrCallout.label,
              page: visualOrCallout.page,
              image: cropUrl,
              caption: "caption" in visualOrCallout ? visualOrCallout.caption : visualOrCallout.snippet,
            });
            track("paper.pin_element", { kind });
            onClose();
          }}
          onExplain={() => {
            onExplainVisual(visualOrCallout, cropUrl);
            onClose();
          }}
        />
      ) : note ? (
        <NotePeek
          note={note}
          busy={busy}
          onClose={onClose}
          onJump={() => {
            onJump(note.page);
            onClose();
          }}
          onAsk={() => {
            onAskNote(note, anchor.sourcePage);
            onClose();
          }}
        />
      ) : (
        <RefPeek
          key={anchor.target}
          refs={refs}
          sourcePage={anchor.sourcePage}
          busy={busy}
          onClose={onClose}
          onJump={(p) => {
            onJump(p);
            onClose();
          }}
          onAsk={(ref) => {
            onAskRef(ref, anchor.sourcePage);
            onClose();
          }}
          onAddPaper={onAddPaper}
        />
      )}
    </div>
  );
}

function VisualPeek({
  item,
  cropUrl,
  loading,
  pinned,
  busy,
  onClose,
  onJump,
  onPin,
  onExplain,
}: {
  item: PaperVisual | PaperCallout;
  cropUrl: string | null;
  loading: boolean;
  pinned: boolean;
  busy: boolean;
  onClose: () => void;
  onJump: () => void;
  onPin: () => void;
  onExplain: () => void;
}) {
  const caption = "caption" in item ? item.caption : item.snippet;
  return (
    <div>
      <div className="flex items-center gap-2 border-b border-line bg-paper px-3 py-2 text-xs">
        <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[11px] font-medium text-on-ink">{item.label}</span>
        <span className="font-mono text-muted">p. {item.page}</span>
        <span className="flex-1" />
        <button type="button" onClick={onClose} aria-label="Close preview" className="rounded px-1 text-muted hover:text-ink">
          ✕
        </button>
      </div>
      <div className="xray-crop-box flex max-h-72 min-h-[8.5rem] items-center justify-center overflow-y-auto bg-[#ffffff] p-2.5">
        {loading ? (
          <div className="skeleton h-32 w-full rounded-md" />
        ) : cropUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- local offscreen canvas crop
          <img src={cropUrl} alt={item.label} className="animate-fade-fast mx-auto max-h-64 w-auto max-w-full rounded border border-ink/10 object-contain" />
        ) : (
          <p className="p-3 text-xs leading-relaxed text-neutral-700">{caption}</p>
        )}
      </div>
      {caption && (
        <p className="line-clamp-2 border-t border-line px-3 py-2 text-xs leading-relaxed text-muted" title={caption}>
          {caption}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5 border-t border-line bg-paper px-3 py-2">
        <button
          type="button"
          disabled={!cropUrl}
          onClick={onPin}
          className={`flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition disabled:opacity-40 ${
            pinned ? "border-ink bg-brand text-ink" : "border-ink bg-ink text-on-ink hover:opacity-85"
          }`}
        >
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
            <path d="M12 17v5M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2v.8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9a2 2 0 0 1-1.1-1.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
          </svg>
          {pinned ? "Pinned" : "Pin to viewer"}
        </button>
        <button type="button" onClick={onJump} className="rounded-md border border-ink/30 bg-panel px-2.5 py-1 text-xs font-medium transition hover:border-ink">
          Jump to p. {item.page}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onExplain}
          className="ml-auto rounded-md border border-ink/30 bg-panel px-2.5 py-1 text-xs font-medium transition hover:border-ink disabled:opacity-40"
        >
          {"kind" in item && item.kind === "equation" ? "Decode math" : "Explain"}
        </button>
      </div>
    </div>
  );
}

// A footnote or endnote, read without losing the sentence it hangs from.
function NotePeek({ note, busy, onClose, onJump, onAsk }: { note: PaperFootnote; busy: boolean; onClose: () => void; onJump: () => void; onAsk: () => void }) {
  return (
    <div>
      <div className="flex items-center gap-2 border-b border-line bg-paper px-3 py-2 text-xs">
        <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[11px] font-medium text-on-ink">{note.label}</span>
        <span className="font-mono text-muted">
          {note.end ? "Endnote" : "Footnote"} · p. {note.page}
        </span>
        <span className="flex-1" />
        <button type="button" onClick={onClose} aria-label="Close note" className="rounded px-1 text-muted hover:text-ink">
          ✕
        </button>
      </div>
      <p className="max-h-60 overflow-y-auto px-3.5 py-3 text-sm leading-relaxed">{note.text}</p>
      <div className="flex items-center gap-1.5 border-t border-line bg-paper px-3 py-2">
        <button type="button" onClick={onJump} className="rounded-md border border-ink/30 bg-panel px-2.5 py-1 text-xs font-medium transition hover:border-ink">
          Jump to p. {note.page}
        </button>
        <button type="button" disabled={busy} onClick={onAsk} className="ml-auto rounded-md border border-ink/30 bg-panel px-2.5 py-1 text-xs font-medium transition hover:border-ink disabled:opacity-40">
          Explain
        </button>
      </div>
    </div>
  );
}

function RefPeek({
  refs,
  sourcePage,
  busy,
  onClose,
  onJump,
  onAsk,
  onAddPaper,
}: {
  refs: PaperRef[];
  sourcePage: number;
  busy: boolean;
  onClose: () => void;
  onJump: (page: number) => void;
  onAsk: (ref: PaperRef) => void;
  onAddPaper?: (paper: PaperMeta) => Promise<void>;
}) {
  const [idx, setIdx] = useState(0);
  const current = refs[Math.min(idx, refs.length - 1)];
  if (!current) return null;
  const cacheKey = lookupQuery(current);
  return (
    <RefPeekCard
      key={cacheKey}
      current={current}
      cacheKey={cacheKey}
      refs={refs}
      idx={idx}
      onSelectIdx={setIdx}
      sourcePage={sourcePage}
      busy={busy}
      onClose={onClose}
      onJump={onJump}
      onAsk={onAsk}
      onAddPaper={onAddPaper}
    />
  );
}

function RefPeekCard({
  current,
  cacheKey,
  refs,
  idx,
  onSelectIdx,
  sourcePage,
  busy,
  onClose,
  onJump,
  onAsk,
  onAddPaper,
}: {
  current: PaperRef;
  cacheKey: string;
  refs: PaperRef[];
  idx: number;
  onSelectIdx: (i: number) => void;
  sourcePage: number;
  busy: boolean;
  onClose: () => void;
  onJump: (page: number) => void;
  onAsk: (ref: PaperRef) => void;
  onAddPaper?: (paper: PaperMeta) => Promise<void>;
}) {
  const [meta, setMeta] = useState<PaperMeta | null | undefined>(() => (cacheKey && resolvedCache.has(cacheKey) ? resolvedCache.get(cacheKey) : undefined));
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function inspect(): Promise<PaperMeta | null> {
    if (resolvedCache.has(cacheKey)) {
      const hit = resolvedCache.get(cacheKey) ?? null;
      setMeta(hit);
      return hit;
    }
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch("/api/paper/resolve", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ query: cacheKey }),
      });
      if (!res.ok) throw new Error("Couldn't look up this reference.");
      const json = (await res.json()) as { results?: { paper: PaperMeta | null }[] };
      const paper = json.results?.find((r) => r.paper)?.paper ?? null;
      resolvedCache.set(cacheKey, paper);
      setMeta(paper);
      if (!paper) setErr("Not found in Crossref, PubMed, arXiv or OpenAlex.");
      return paper;
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Lookup failed.");
      return null;
    } finally {
      setLoading(false);
    }
  }

  async function addToSession() {
    if (!onAddPaper) return;
    setAdding(true);
    setErr(null);
    try {
      const found = meta ?? (await inspect());
      if (!found) return;
      await onAddPaper(found);
      setAdded(true);
      track("paper.ref_add");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Couldn't add that paper.");
    } finally {
      setAdding(false);
    }
  }

  const shownTitle = meta?.title || current.title;
  const shownAuthors = meta?.authors?.length
    ? `${meta.authors.slice(0, 3).join(", ")}${meta.authors.length > 3 ? " et al." : ""}`
    : current.authors;

  return (
    <div>
      <div className="flex items-center gap-2 border-b border-line bg-paper px-3 py-2 text-xs">
        <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[11px] font-medium text-on-ink">
          {current.num ? `[${current.num}]` : "Reference"}
        </span>
        {refs.length > 1 && (
          <div className="flex items-center gap-1">
            {refs.map((r, i) => (
              <button
                key={r.key + i}
                type="button"
                onClick={() => onSelectIdx(i)}
                className={`rounded px-1.5 py-0.5 font-mono text-[11px] transition ${
                  i === idx ? "bg-brand font-medium text-ink" : "text-muted hover:text-ink"
                }`}
              >
                {r.num ? `[${r.num}]` : i + 1}
              </button>
            ))}
          </div>
        )}
        <span className="ml-auto font-mono text-muted">Ref · p. {current.page}</span>
        <button type="button" onClick={onClose} aria-label="Close reference" className="rounded px-1 text-muted hover:text-ink">
          ✕
        </button>
      </div>

      <div className="max-h-64 overflow-y-auto px-3.5 py-3">
        <p className="font-serif text-[1.02rem] leading-snug font-medium">{shownTitle}</p>
        {(shownAuthors || meta?.year || current.year || meta?.venue) && (
          <p className="mt-1 text-xs leading-relaxed text-muted">
            {[shownAuthors, meta?.venue, meta?.year ?? current.year, meta?.cited_by ? `${meta.cited_by.toLocaleString()} citations` : null]
              .filter(Boolean)
              .join(" · ")}
          </p>
        )}
        {(current.arxivId || current.doi || meta?.arxiv_id) && (
          <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[11px]">
            {(meta?.arxiv_id || current.arxivId) && (
              <span className="rounded border border-ink/25 px-1.5 py-px text-muted">arXiv:{meta?.arxiv_id || current.arxivId}</span>
            )}
            {(meta?.doi || current.doi) && (
              <span className="max-w-full truncate rounded border border-ink/25 px-1.5 py-px text-muted">DOI:{meta?.doi || current.doi}</span>
            )}
            {meta?.pdf_url && <span className="rounded bg-ink px-1.5 py-px text-on-ink">PDF available</span>}
          </div>
        )}
        {meta?.abstract && <p className="mt-2.5 line-clamp-5 text-xs leading-relaxed text-ink/85">{meta.abstract}</p>}
        {!meta && <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-muted">{current.raw}</p>}
        {err && <p className="mt-2 text-xs text-danger">{err}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-line bg-paper px-3 py-2">
        {!meta && (
          <button
            type="button"
            disabled={loading}
            onClick={() => void inspect()}
            className="rounded-md border border-ink/30 bg-panel px-2.5 py-1 text-xs font-medium transition hover:border-ink disabled:opacity-40"
          >
            {loading ? "Looking up…" : "Inspect abstract"}
          </button>
        )}
        {onAddPaper && (
          <button
            type="button"
            disabled={adding || added}
            onClick={() => void addToSession()}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition disabled:opacity-50 ${
              added ? "border-ok/50 bg-ok/10 text-ok" : "border-ink bg-ink text-on-ink hover:opacity-85"
            }`}
          >
            {added ? "Added ✓" : adding ? "Adding…" : "+ Add to session"}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => onAsk(current)}
          title={`Ask the tutor why this paper is cited on p. ${sourcePage}`}
          className="rounded-md border border-ink/30 bg-panel px-2.5 py-1 text-xs font-medium transition hover:border-ink disabled:opacity-40"
        >
          Why cited here?
        </button>
        <button
          type="button"
          onClick={() => onJump(current.page)}
          className="ml-auto text-xs text-muted underline-offset-2 hover:text-ink hover:underline"
        >
          p. {current.page}
        </button>
      </div>
    </div>
  );
}
