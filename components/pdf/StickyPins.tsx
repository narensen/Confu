"use client";

import { useState } from "react";

export type StickyPin = {
  id: string;
  label: string;
  page: number;
  docId?: string;
  docLabel?: string;
  image: string;
  caption?: string;
};

// Floating reference dock anchored inside the PDF viewer: keep equations,
// figures, or formula tables pinned on screen — even as you switch between
// lecture notes and past papers in the same session.
export function StickyPins({
  pins,
  busy,
  onJump,
  onAsk,
  onRemove,
  onClear,
}: {
  pins: StickyPin[];
  busy: boolean;
  onJump: (page: number, docId?: string) => void;
  onAsk: (pin: StickyPin) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [wideId, setWideId] = useState<string | null>(null);

  if (!pins.length) return null;

  return (
    <aside
      aria-label="Pinned references"
      className="animate-pop pointer-events-auto absolute right-3 bottom-3 z-20 flex max-h-[68%] origin-bottom-right flex-col overflow-hidden rounded-xl border border-ink bg-panel shadow-hard"
      style={{
        width: collapsed
          ? "min(19rem, calc(100% - 1.5rem))"
          : wideId
            ? "min(34rem, calc(100% - 1.5rem))"
            : "min(22rem, calc(100% - 1.5rem))",
      }}
    >
      <div className={`flex shrink-0 items-center gap-2 bg-paper px-3 py-1.5 text-xs ${collapsed ? "" : "border-b border-line"}`}>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="size-2 shrink-0 rounded-full bg-brand" />
          <span className="shrink-0 font-mono text-[11px] font-medium tracking-wider uppercase">Pinned</span>
          {collapsed ? (
            <span className="min-w-0 truncate text-muted">{pins.map((p) => p.label).join(", ")}</span>
          ) : (
            <span className="font-mono text-muted">{pins.length}</span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="shrink-0 rounded px-1.5 py-0.5 text-muted transition hover:bg-panel hover:text-ink"
        >
          {collapsed ? "Show" : "Hide"}
        </button>
        {!collapsed && pins.length > 1 && (
          <button type="button" onClick={onClear} className="shrink-0 rounded px-1.5 py-0.5 text-muted transition hover:text-danger">
            Clear
          </button>
        )}
      </div>

      {/* Smoothly folds into and out of the bottom-right pill — no teleporting swap. */}
      <div className="disclosure min-h-0 flex-1" data-open={!collapsed}>
        <div className="flex min-h-0 flex-col">
          <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain">
            {pins.map((p) => {
              const expanded = wideId === p.id;
              return (
                <li key={p.id} className="bg-panel">
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => onJump(p.page, p.docId)}
                      title={`Jump to ${p.docLabel ? `${p.docLabel} ` : ""}p. ${p.page}`}
                      className="flex items-center gap-1.5 font-medium hover:underline"
                    >
                      <span className="rounded bg-ink px-1.5 py-px font-mono text-[11px] text-on-ink">{p.label}</span>
                      <span className="font-mono text-muted">
                        {p.docLabel ? `${p.docLabel} ` : ""}p. {p.page}
                      </span>
                    </button>
                    <span className="flex-1" />
                    <button
                      type="button"
                      onClick={() => setWideId(expanded ? null : p.id)}
                      className="rounded px-1.5 py-0.5 text-muted transition hover:bg-paper hover:text-ink"
                      title={expanded ? "Shrink" : "Enlarge"}
                    >
                      {expanded ? "Shrink" : "Larger"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onAsk(p)}
                      className="rounded px-1.5 py-0.5 text-muted transition hover:bg-paper hover:text-ink disabled:opacity-40"
                    >
                      Ask
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (wideId === p.id) setWideId(null);
                        onRemove(p.id);
                      }}
                      aria-label={`Unpin ${p.label}`}
                      className="rounded px-1 py-0.5 text-muted transition hover:text-danger"
                    >
                      ✕
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWideId(expanded ? null : p.id)}
                    className="xray-crop-box block w-full bg-[#ffffff] px-2 pb-2 text-left"
                    title={expanded ? "Click to shrink" : "Click to enlarge"}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- local canvas crop */}
                    <img
                      src={p.image}
                      alt={p.label}
                      className={`animate-fade-fast mx-auto w-auto max-w-full rounded border border-ink/10 object-contain ${expanded ? "max-h-80" : "max-h-36"}`}
                    />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </aside>
  );
}
