"use client";

import { useMemo, useState } from "react";
import { colorOf, HIGHLIGHT_COLORS } from "@/lib/highlights";
import type { PaperIndex } from "@/lib/pdf/paper-index";
import type { Highlight } from "@/lib/types";

type Marker = {
  page: number;
  yPct: number;
  kind: "highlight" | "visual" | "equation";
  color: string;
  label: string;
};

// Ultra-slim spatial X-Ray scrubber rail on the right edge of the PDF viewer:
// shows where highlights, figures, tables, equations, and your current page
// live across the whole paper. Click any tick to teleport (with Jump-Back).
export function PaperMinimap({
  numPages,
  current,
  highlights,
  paperIndex,
  onJump,
}: {
  numPages: number;
  current: number;
  highlights: Highlight[];
  paperIndex: PaperIndex | null;
  onJump: (page: number) => void;
}) {
  const [hover, setHover] = useState<{ yPct: number; text: string } | null>(null);

  const markers = useMemo<Marker[]>(() => {
    if (numPages < 2) return [];
    const out: Marker[] = [];
    const pct = (page: number, subY = 0.5) => Math.max(1.5, Math.min(98.5, ((page - 1 + subY) / numPages) * 100));

    if (paperIndex) {
      for (const f of paperIndex.figures.values()) {
        out.push({ page: f.page, yPct: pct(f.page, f.rect.y), kind: "visual", color: "var(--ink)", label: `${f.label} · p. ${f.page}` });
      }
      for (const t of paperIndex.tables.values()) {
        out.push({ page: t.page, yPct: pct(t.page, t.rect.y), kind: "visual", color: "var(--ink)", label: `${t.label} · p. ${t.page}` });
      }
      for (const eq of paperIndex.equations.values()) {
        out.push({ page: eq.page, yPct: pct(eq.page, eq.rect.y), kind: "equation", color: "var(--muted)", label: `${eq.label} · p. ${eq.page}` });
      }
    }

    for (const h of highlights) {
      const swatch = h.kind === "region" ? "var(--ink)" : HIGHLIGHT_COLORS[colorOf(h.color)].swatch;
      const top = h.rects[0]?.y ?? 0.5;
      out.push({
        page: h.page_number,
        yPct: pct(h.page_number, top),
        kind: "highlight",
        color: swatch,
        label: h.note ? `Note · p. ${h.page_number}: ${h.note.slice(0, 42)}` : `Highlight · p. ${h.page_number}`,
      });
    }

    return out;
  }, [highlights, numPages, paperIndex]);

  if (numPages < 3) return null;

  const currentPct = Math.max(1, Math.min(99, ((current - 0.5) / numPages) * 100));

  function jumpAtClick(e: React.MouseEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientY - box.top) / Math.max(1, box.height)));
    const page = Math.max(1, Math.min(numPages, Math.floor(frac * numPages) + 1));
    onJump(page);
  }

  return (
    <div
      aria-label="Paper minimap"
      onClick={jumpAtClick}
      onMouseLeave={() => setHover(null)}
      onMouseMove={(e) => {
        if (e.target !== e.currentTarget) return;
        const box = e.currentTarget.getBoundingClientRect();
        const frac = Math.max(0, Math.min(1, (e.clientY - box.top) / Math.max(1, box.height)));
        const page = Math.max(1, Math.min(numPages, Math.floor(frac * numPages) + 1));
        setHover({ yPct: frac * 100, text: `p. ${page} of ${numPages}` });
      }}
      className="group/map absolute inset-y-2.5 right-1.5 z-10 hidden w-3.5 cursor-pointer select-none md:block"
    >
      {/* Subtle vertical spine */}
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 rounded-full bg-ink/10 transition group-hover/map:bg-ink/20" />

      {/* Markers: equations -> figures/tables -> highlights */}
      {markers.map((m, i) => (
        <button
          key={`${m.kind}-${m.page}-${i}`}
          type="button"
          aria-label={m.label}
          onClick={(e) => {
            e.stopPropagation();
            onJump(m.page);
          }}
          onMouseEnter={() => setHover({ yPct: m.yPct, text: m.label })}
          style={{ top: `${m.yPct}%`, background: m.color }}
          className={`absolute -translate-y-1/2 rounded-full transition-transform hover:scale-125 ${
            m.kind === "highlight"
              ? "right-0 h-1.5 w-3 border border-ink/30"
              : m.kind === "visual"
                ? "left-0 h-[3px] w-2.5 opacity-75"
                : "left-0.5 h-[2px] w-1.5 opacity-55"
          }`}
        />
      ))}

      {/* Current page thumb */}
      <span
        aria-hidden
        style={{ top: `${currentPct}%` }}
        className="pointer-events-none absolute inset-x-0 h-2 -translate-y-1/2 rounded-full border border-ink bg-brand transition-[top] duration-200 ease-fluid"
      />

      {/* Crisp floating label */}
      {hover && (
        <div
          role="tooltip"
          style={{ top: `${Math.max(5, Math.min(95, hover.yPct))}%` }}
          className="pointer-events-none absolute right-5 z-20 -translate-y-1/2 rounded-md border border-ink bg-panel px-2 py-1 font-mono text-[11px] whitespace-nowrap text-ink shadow-hard-sm"
        >
          {hover.text}
        </div>
      )}
    </div>
  );
}
