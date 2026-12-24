"use client";

import { useRef, useState } from "react";
import { buttonClass, ghostButtonClass, inputClass, Eyebrow } from "@/components/ui";
import { JSON_HEADERS } from "@/lib/ai-errors";
import type { PaperMeta } from "@/lib/pdf/add-paper";
import { openRecommendPapers } from "./RecommendDialog";

// Direct, zero-friction landing canvas inside an empty paper session:
// paste a DOI, PMID, arXiv ID, link or title, or drop PDFs straight onto the reader.
export function QuickPaperStart({
  busy,
  onAddPapers,
  onUploadFiles,
  onOpenSearch,
  onOpenZotero,
}: {
  busy: boolean;
  onAddPapers: (papers: PaperMeta[]) => void;
  onUploadFiles: (files: File[]) => void;
  onOpenSearch: (query?: string) => void;
  onOpenZotero: () => void;
}) {
  const [query, setQuery] = useState("");
  const [looking, setLooking] = useState(false);
  const [results, setResults] = useState<PaperMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (q.length < 2 || looking || busy) return;
    setLooking(true);
    setError(null);
    setResults(null);
    try {
      const res = await fetch("/api/paper/resolve", {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify({ query: q }),
      });
      const json = (await res.json()) as { mode?: "single" | "batch" | "search"; results?: { paper: PaperMeta | null }[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Couldn't find that paper.");
      const papers = (json.results ?? []).map((r) => r.paper).filter((p): p is PaperMeta => Boolean(p));
      if (!papers.length) {
        setError("Nothing matched. Try a DOI, a PMID (e.g. PMID: 32678530), an arXiv ID, or the full title.");
        return;
      }
      // Exact identifier (DOI, PMID, arXiv ID, PDF URL) -> fetch & open immediately!
      if (json.mode !== "search" || papers.length === 1) {
        onAddPapers(papers);
        setQuery("");
        return;
      }
      setResults(papers.slice(0, 5));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Lookup failed.");
    } finally {
      setLooking(false);
    }
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = Array.from(e.dataTransfer.files).filter((f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name));
        if (files.length) onUploadFiles(files);
      }}
      className={`flex h-full items-center justify-center overflow-y-auto bg-viewer px-5 py-10 transition-colors duration-150 ${over ? "bg-brand-faint" : ""}`}
    >
      <div
        className={`animate-enter w-full max-w-xl rounded-2xl border bg-panel p-7 shadow-hard transition-[transform,border-color] duration-150 ease-[var(--ease-out)] ${
          over ? "scale-[1.01] border-dashed border-ink" : "border-ink"
        }`}
      >
        <Eyebrow>Research reader</Eyebrow>
        <h2 className="mt-1 font-serif text-3xl leading-tight tracking-tight">Drop a paper, start reading.</h2>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Paste a DOI, PubMed or preprint link, or a title, or drop a PDF right here. Hover any citation, footnote, figure or equation while you read to peek and pin it without losing your place.
        </p>

        <form onSubmit={submit} className="mt-5 flex gap-2">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={looking || busy}
            placeholder="DOI, PMID, PMC, arXiv, bioRxiv, SSRN, title, or PDF"
            aria-label="DOI, PMID, arXiv ID, link or paper title"
            className={`${inputClass} flex-1 font-mono text-[13px]`}
          />
          <button disabled={looking || busy || query.trim().length < 2} className={`${buttonClass} shrink-0 px-4`}>
            {looking ? "Finding…" : "Open"}
          </button>
        </form>

        {error && <p className="animate-pop mt-3 rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-xs text-danger">{error}</p>}

        <div className="disclosure" data-open={Boolean(results?.length)}>
          <div>
            {results && results.length > 0 && (
              <ul className="mt-4 divide-y divide-line rounded-xl border border-ink bg-panel">
                {results.map((p, i) => (
                  <li key={i} className="animate-pop flex items-start gap-3 px-3.5 py-2.5" style={{ animationDelay: `${i * 35}ms` }}>
                    <div className="min-w-0 flex-1">
                      <p className="font-serif text-sm leading-snug font-medium">{p.title}</p>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {[p.authors.slice(0, 3).join(", ") + (p.authors.length > 3 ? " et al." : ""), p.venue, p.year].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onAddPapers([p]);
                        setResults(null);
                        setQuery("");
                      }}
                      className="shrink-0 rounded-md border border-ink bg-ink px-2.5 py-1 text-xs font-medium text-on-ink transition hover:opacity-85 active:scale-[0.97]"
                    >
                      Open
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4">
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length) onUploadFiles(files);
            }}
          />
          <button type="button" onClick={() => fileInput.current?.click()} disabled={busy} className={`${ghostButtonClass} py-1.5 text-xs`}>
            Upload PDF
          </button>
          <button type="button" onClick={() => openRecommendPapers()} disabled={busy} className={`${ghostButtonClass} py-1.5 text-xs`}>
            Suggest a reading path
          </button>
          <button type="button" onClick={onOpenZotero} disabled={busy} className={`${ghostButtonClass} py-1.5 text-xs`}>
            Zotero / .bib
          </button>
          <button
            type="button"
            onClick={() => onOpenSearch(query.trim() || undefined)}
            disabled={busy}
            className="ml-auto text-xs text-muted underline-offset-4 hover:text-ink hover:underline"
          >
            Add several at once →
          </button>
        </div>
      </div>
    </div>
  );
}
