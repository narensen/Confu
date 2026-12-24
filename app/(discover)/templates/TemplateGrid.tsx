"use client";

import Link from "next/link";
import { useState } from "react";
import type { Category, Template } from "@/lib/templates";

type CardData = Pick<Template, "slug" | "category" | "title" | "tagline" | "tags" | "weeks" | "level" | "kind"> & { sources: number };

export function TemplateGrid({ templates, categories }: { templates: CardData[]; categories: readonly Category[] }) {
  const [category, setCategory] = useState<Category | null>(null);
  const shown = category ? templates.filter((t) => t.category === category) : templates;
  return (
    <>
      <div role="group" aria-label="Filter by field" className="mb-7 flex flex-wrap gap-1.5">
        {[null, ...categories].map((c) => (
          <button
            key={c ?? "all"}
            type="button"
            aria-pressed={category === c}
            onClick={() => setCategory(c)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
              category === c ? "border-ink bg-ink text-on-ink" : "border-ink/25 bg-panel text-muted hover:border-ink hover:text-ink"
            }`}
          >
            {c ?? "All"}
          </button>
        ))}
      </div>
      <ul className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
        {shown.map((t) => (
          <li key={t.slug}>
            <Link
              href={`/templates/${t.slug}`}
              className="group flex h-full flex-col rounded-2xl border border-ink bg-panel p-6 transition-[translate,box-shadow] duration-300 ease-fluid hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-hard"
            >
              <span className="flex flex-wrap gap-1.5">
                {t.tags.slice(0, 2).map((tag) => (
                  <span key={tag} className="rounded border border-ink/25 px-1.5 py-px font-mono text-xs tracking-wider text-muted uppercase">
                    {tag}
                  </span>
                ))}
              </span>
              <span className="mt-3 font-serif text-2xl leading-snug">{t.title}</span>
              <span className="mt-2 text-sm leading-relaxed text-muted">{t.tagline}</span>
              <span className="mt-auto pt-5 font-mono text-xs text-muted">
                {t.sources} sources · {t.weeks} {t.weeks === 1 ? "week" : "weeks"} · {t.level}
                {t.kind === "exam" ? " · starts as an exam session" : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
