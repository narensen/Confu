"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "@/components/dialogs";
import { buttonClass, ghostButtonClass, inputClass, Eyebrow } from "@/components/ui";
import { Markdown } from "@/components/workspace/Markdown";
import { JSON_HEADERS, notifyAiUsed, readAiError } from "@/lib/ai-errors";
import { bibKeys, toBibtex, type BibPaper } from "@/lib/bibtex";
import { cite, citeAll, CITE_STYLES, isCiteStyle, type Citation, type CiteStyle } from "@/lib/citations";
import { connectZotero, sendNotesToZotero, type ZoteroAccount } from "@/lib/import/zotero";
import { hasPaperNotes, paperNoteText, paperStatus, STATUS_LABEL, type PaperReview } from "@/lib/paper";
import { track } from "@/lib/telemetry";
import type { SessionDoc } from "@/lib/types";
import type { PaperTool } from "./PaperPanel";
import { useModal } from "@/components/Modal";

// The paper tools behind the Papers panel's buttons: citations in any
// style, sending notes to Zotero, a related-work draft and a side-by-side comparison.

const bibOf = (d: SessionDoc): BibPaper => ({
  title: d.title,
  authors: d.meta.authors ?? [],
  year: d.meta.year ?? null,
  venue: d.meta.venue ?? null,
  doi: d.meta.doi ?? null,
  arxiv_id: d.meta.arxiv_id ?? null,
  url: d.sourceUrl,
  volume: d.meta.volume ?? null,
  issue: d.meta.issue ?? null,
  pages: d.meta.pages ?? null,
  pmid: d.meta.pmid ?? null,
});

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Rich text where the clipboard takes it, so italics survive into Word and Docs.
async function copyCitation(c: Citation, rich: boolean) {
  try {
    if (rich && typeof ClipboardItem !== "undefined") {
      await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([c.html], { type: "text/html" }), "text/plain": new Blob([c.text], { type: "text/plain" }) })]);
    } else await navigator.clipboard.writeText(c.text);
    return true;
  } catch {
    toast("Couldn't copy. Select the text and copy it instead.", "error");
    return false;
  }
}

const STYLE_KEY = "confu:cite-style";

// Every paper here in the style the student's field uses. The style is
// remembered on this device.
function Cite({ papers, title }: { papers: SessionDoc[]; title: string }) {
  const [style, setStyle] = useState<CiteStyle>(() => {
    try {
      const saved = localStorage.getItem(STYLE_KEY);
      return isCiteStyle(saved) ? saved : "apa";
    } catch {
      return "apa";
    }
  });
  const [copied, setCopied] = useState<string | null>(null);
  const spec = CITE_STYLES.find((s) => s.id === style)!;
  const rich = style !== "bibtex" && style !== "ris";

  function pick(next: CiteStyle) {
    setStyle(next);
    setCopied(null);
    try {
      localStorage.setItem(STYLE_KEY, next);
    } catch {}
  }

  async function copy(id: string, c: Citation) {
    if (!(await copyCitation(c, rich))) return;
    setCopied(id);
    track("paper.cite", { style, all: id === "all" });
  }

  if (!papers.length) return <p className="text-sm text-muted">Add a paper first.</p>;
  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Citation style" className="flex flex-wrap gap-1.5">
        {CITE_STYLES.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={style === s.id}
            title={s.hint}
            onClick={() => pick(s.id)}
            className={`rounded-full border px-3 py-1 text-xs font-medium transition ${style === s.id ? "border-ink bg-ink text-on-ink" : "border-ink/25 text-muted hover:border-ink hover:text-ink"}`}
          >
            {s.label}
          </button>
        ))}
      </div>
      <ul className="divide-y divide-line rounded-xl border border-line">
        {papers.map((d) => {
          const c = cite(bibOf(d), style);
          return (
            <li key={d.id} className="flex items-start gap-3 px-3.5 py-3">
              {rich ? (
                <p className="min-w-0 flex-1 text-sm leading-relaxed break-words select-text" dangerouslySetInnerHTML={{ __html: c.html }} />
              ) : (
                <pre className="min-w-0 flex-1 overflow-x-auto font-mono text-xs leading-relaxed whitespace-pre select-text">{c.text.trim()}</pre>
              )}
              <button type="button" onClick={() => void copy(d.id, c)} className="w-16 shrink-0 rounded-md border border-ink/30 px-2 py-1 text-xs font-medium transition hover:border-ink hover:bg-paper">
                {copied === d.id ? "Copied" : "Copy"}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted">Built from the paper&apos;s record. Check names, capitals and page numbers before you hand it in.</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => void copy("all", citeAll(papers.map(bibOf), style))} className={`${ghostButtonClass} py-1.5 text-xs`}>
            {copied === "all" ? "Copied" : papers.length > 1 ? `Copy all ${papers.length}` : "Copy"}
          </button>
          <button
            type="button"
            onClick={() => {
              download(`${title.replace(/[^\w-]+/g, "-").slice(0, 60) || "confu"}.${spec.ext}`, citeAll(papers.map(bibOf), style).text, spec.type);
              track("paper.cite_export", { style, count: papers.length });
            }}
            className={`${buttonClass} py-1.5 text-xs`}
          >
            Download .{spec.ext}
          </button>
        </div>
      </div>
    </div>
  );
}

const hasNotes = (d: SessionDoc, r: PaperReview | undefined) => Boolean(hasPaperNotes(r) || d.meta.xray?.tldr);

function notesHtml(d: SessionDoc, r: PaperReview | undefined) {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const status = STATUS_LABEL[paperStatus(r)];
  const parts: string[] = [`<p><b>Read with Confu</b> · ${esc(status)}</p>`];
  const xray = d.meta.xray;
  if (xray?.tldr) {
    parts.push(`<h2>Paper X-Ray</h2>`);
    parts.push(`<p>${esc(xray.tldr)}</p>`);
    if (xray.method) parts.push(`<p><b>Method</b>: ${esc(xray.method)}</p>`);
    if (xray.evidence) parts.push(`<p><b>Evidence</b>: ${esc(xray.evidence)}</p>`);
  }
  const note = paperNoteText(r).trim();
  if (note) {
    parts.push(`<h2>Notes</h2><p>${esc(note).replace(/\n/g, "<br>")}</p>`);
  }
  return parts.join("\n");
}

export function PaperTools({
  tool,
  sessionId,
  papers,
  reviews,
  goal,
  title,
  onClose,
}: {
  tool: PaperTool;
  sessionId: string;
  papers: SessionDoc[];
  reviews: Record<string, PaperReview>;
  goal: string;
  title: string; // the session's, for the exported file's name
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const titles: Record<PaperTool, string> = { cite: "Cite papers", zotero: "Send notes to Zotero", related: "Draft related work", compare: "Compare papers" };
  const dialogRef = useModal(true, onClose);
  return createPortal(
    <div className="animate-fade fixed inset-0 z-[60] flex items-center justify-center bg-scrim p-3 backdrop-blur-[2px] sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="tool-title" className={`animate-pop flex max-h-full w-full flex-col overflow-hidden rounded-2xl border border-ink bg-panel shadow-hard ${tool === "compare" ? "max-w-6xl" : "max-w-2xl"}`}>
        <div className="flex items-start justify-between gap-4 border-b border-ink px-6 py-4">
          <div>
            <Eyebrow>Papers</Eyebrow>
            <h2 id="tool-title" className="mt-0.5 font-serif text-2xl">
              {titles[tool]}
            </h2>
          </div>
          <button onClick={onClose} aria-label="Close" className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-paper">
            ✕
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {tool === "cite" && <Cite papers={papers} title={title} />}
          {tool === "zotero" && <ZoteroSend papers={papers} reviews={reviews} />}
          {tool === "related" && <RelatedWork sessionId={sessionId} papers={papers} reviews={reviews} goal={goal} />}
          {tool === "compare" && <Compare sessionId={sessionId} papers={papers} />}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function PaperPicker({ papers, picked, setPicked, max, note }: { papers: SessionDoc[]; picked: Set<string>; setPicked: (s: Set<string>) => void; max: number; note?: (d: SessionDoc) => string | null }) {
  return (
    <ul className="space-y-1">
      {papers.map((d) => (
        <li key={d.id}>
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-paper">
            <input
              type="checkbox"
              checked={picked.has(d.id)}
              onChange={() => {
                const next = new Set(picked);
                if (next.has(d.id)) next.delete(d.id);
                else if (next.size < max) next.add(d.id);
                setPicked(next);
              }}
              className="mt-0.5 size-4 shrink-0 accent-[var(--ink)]"
            />
            <span className="min-w-0">
              <span className="block leading-snug">
                <span className="mr-1.5 font-mono text-xs text-muted">{d.label}</span>
                {d.title}
              </span>
              {note?.(d) && <span className="block text-xs text-muted">{note(d)}</span>}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

const ZOTERO_KEY = "confu:zotero-key";

function ZoteroSend({ papers, reviews }: { papers: SessionDoc[]; reviews: Record<string, PaperReview> }) {
  const withNotes = papers.filter((d) => hasNotes(d, reviews[d.id]));
  const [key, setKey] = useState(() => {
    try {
      return localStorage.getItem(ZOTERO_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [picked, setPicked] = useState(() => new Set(withNotes.map((d) => d.id)));
  const [status, setStatus] = useState<string | null>(null);
  const [result, setResult] = useState<{ sent: string[]; failed: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setError(null);
    setResult(null);
    setStatus("Connecting to Zotero…");
    try {
      const acc: ZoteroAccount = await connectZotero(key);
      try {
        localStorage.setItem(ZOTERO_KEY, key.trim());
      } catch {}
      const list = withNotes
        .filter((d) => picked.has(d.id))
        .map((d) => ({
          paper: { title: d.title, authors: d.meta.authors ?? [], year: d.meta.year ?? null, venue: d.meta.venue ?? null, abstract: d.meta.abstract ?? null, doi: d.meta.doi ?? null, arxiv_id: d.meta.arxiv_id ?? null, url: d.sourceUrl ?? "", pdf_url: null },
          html: notesHtml(d, reviews[d.id]),
        }));
      const r = await sendNotesToZotero(acc, list, setStatus);
      setResult(r);
      track("paper.zotero_send", { sent: r.sent.length, failed: r.failed.length });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't reach Zotero.");
    } finally {
      setStatus(null);
    }
  }

  if (!withNotes.length) return <p className="text-sm text-muted">No notes or X-Ray briefs yet. Run an X-Ray or jot a note in a paper&apos;s panel, then send them here.</p>;
  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-muted">
        Each paper&apos;s notes and X-Ray brief go to its item in your Zotero library (found by title, or created) as a note tagged “Confu”. Sending again adds a new note.
        Your key goes straight from your browser to Zotero.
      </p>
      <label className="block">
        <span className="mb-1 block text-sm font-medium">Zotero API key, with write access</span>
        <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="24 letters and numbers" className={`${inputClass} font-mono`} autoComplete="off" />
        <span className="mt-1 block text-xs text-muted">
          Make one at{" "}
          <a href="https://www.zotero.org/settings/keys/new" target="_blank" rel="noreferrer" className="underline underline-offset-2">
            zotero.org/settings/keys
          </a>{" "}
          and tick “Allow library access” and “Allow write access”.
        </span>
      </label>
      <PaperPicker papers={withNotes} picked={picked} setPicked={setPicked} max={50} />
      {error && <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">{error}</p>}
      {result && (
        <p className="rounded-lg border border-ink bg-brand-faint px-3 py-2 text-sm whitespace-pre-line">
          {result.sent.length ? `Sent notes for ${result.sent.length} ${result.sent.length === 1 ? "paper" : "papers"}.` : ""}
          {result.failed.length ? `\nCouldn't send:\n${result.failed.join("\n")}` : ""}
        </p>
      )}
      <div className="flex items-center gap-3">
        <button type="button" onClick={send} disabled={Boolean(status) || key.trim().length < 20 || !picked.size} className={`${buttonClass} py-1.5`}>
          {status ? "Sending…" : `Send ${picked.size} to Zotero`}
        </button>
        {status && <span className="truncate text-xs text-muted">{status}</span>}
      </div>
    </div>
  );
}

function RelatedWork({ sessionId, papers, reviews, goal }: { sessionId: string; papers: SessionDoc[]; reviews: Record<string, PaperReview>; goal: string }) {
  const [picked, setPicked] = useState(() => new Set(papers.slice(0, 15).map((d) => d.id)));
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = papers.filter((d) => picked.has(d.id));
  const keys = bibKeys(chosen.map(bibOf));

  async function run() {
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/paper/related-work", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ sessionId, docIds: chosen.map((d) => d.id), keys, goal }) });
      if (!res.ok) throw new Error(await readAiError(res));
      const j = (await res.json()) as { markdown: string };
      setDraft(j.markdown);
      track("paper.related_work", { papers: chosen.length });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't draft it.");
    } finally {
      setPending(false);
      notifyAiUsed();
    }
  }

  // [@a][@b] → \cite{a,b}
  const latex = (md: string) =>
    md
      .replace(/(?:\[@[^\]]+\]\s*)+/g, (m) => `\\cite{${[...m.matchAll(/\[@([^\]]+)\]/g)].map((x) => x[1]).join(",")}} `)
      .replace(/\*\*(.+?)\*\*/g, "\\textbf{$1}")
      .replace(/\*(.+?)\*/g, "\\emph{$1}")
      .replace(/ +([.,;])/g, "$1");

  if (draft !== null) {
    return (
      <div className="space-y-4">
        <p className="rounded-lg border border-line bg-paper px-3 py-2 text-xs leading-relaxed text-muted">
          A starting point built from your notes and the abstracts. Check every claim against the papers, and rewrite it in your own voice.
        </p>
        <div className="rounded-xl border border-ink bg-panel p-5 text-sm leading-relaxed">
          <Markdown content={draft} />
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => navigator.clipboard.writeText(draft).then(() => toast("Copied as Markdown."))} className={`${buttonClass} py-1.5 text-xs`}>
            Copy Markdown
          </button>
          <button type="button" onClick={() => navigator.clipboard.writeText(latex(draft)).then(() => toast("Copied as LaTeX, citing with \\cite."))} className={`${ghostButtonClass} py-1.5 text-xs`}>
            Copy LaTeX
          </button>
          <button type="button" onClick={() => download("references.bib", toBibtex(chosen.map(bibOf)) + "\n", "application/x-bibtex")} className={`${ghostButtonClass} py-1.5 text-xs`}>
            Download .bib
          </button>
          <button type="button" onClick={() => setDraft(null)} className="px-2 text-xs text-muted underline-offset-2 hover:text-ink hover:underline">
            Start again
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-muted">
        Confu groups the papers by theme and links them to your goal, citing them by their BibTeX keys. It works from your notes and X-Ray briefs where you have them.
      </p>
      <PaperPicker papers={papers} picked={picked} setPicked={setPicked} max={15} note={(d) => (hasNotes(d, reviews[d.id]) ? "Has notes / X-Ray" : "Abstract only")} />
      {error && <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">{error}</p>}
      <button type="button" onClick={run} disabled={pending || chosen.length < 2} className={`${buttonClass} py-1.5`}>
        {pending ? "Drafting…" : chosen.length < 2 ? "Pick at least two papers" : `Draft from ${chosen.length} papers`}
      </button>
    </div>
  );
}

type Row = { id: string; title: string; year: number | null; cells: Record<string, string> };
const FIELDS = [
  ["problem", "Problem"],
  ["approach", "Approach"],
  ["data", "Data and setup"],
  ["results", "Key results"],
  ["limitations", "Limitations"],
] as const;

function Compare({ sessionId, papers }: { sessionId: string; papers: SessionDoc[] }) {
  const [picked, setPicked] = useState(() => new Set(papers.slice(0, 6).map((d) => d.id)));
  const [rows, setRows] = useState<Row[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/paper/compare", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ sessionId, docIds: [...picked] }) });
      if (!res.ok) throw new Error(await readAiError(res));
      setRows(((await res.json()) as { rows: Row[] }).rows);
      track("paper.compare", { papers: picked.size });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't compare them.");
    } finally {
      setPending(false);
      notifyAiUsed();
    }
  }

  const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
  const markdown = (r: Row[]) =>
    [`| Paper | ${FIELDS.map((f) => f[1]).join(" | ")} |`, `|${"---|".repeat(FIELDS.length + 1)}`, ...r.map((x) => `| ${cell(x.title)}${x.year ? ` (${x.year})` : ""} | ${FIELDS.map((f) => cell(x.cells[f[0]])).join(" | ")} |`)].join("\n");
  const csv = (r: Row[]) => {
    const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
    return [["Paper", "Year", ...FIELDS.map((f) => f[1])].map(q).join(","), ...r.map((x) => [x.title, String(x.year ?? ""), ...FIELDS.map((f) => x.cells[f[0]])].map(q).join(","))].join("\n");
  };

  if (rows) {
    return (
      <div className="space-y-4">
        <div className="overflow-x-auto rounded-xl border border-ink">
          <table className="w-full min-w-[56rem] text-sm">
            <thead>
              <tr className="border-b border-ink bg-paper text-left font-mono text-xs tracking-wider text-muted uppercase">
                <th className="w-48 px-3 py-2.5 font-medium">Paper</th>
                {FIELDS.map((f) => (
                  <th key={f[0]} className="px-3 py-2.5 font-medium">
                    {f[1]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line align-top last:border-0">
                  <td className="px-3 py-3 font-medium leading-snug">
                    {r.title}
                    {r.year && <span className="block font-mono text-xs font-normal text-muted">{r.year}</span>}
                  </td>
                  {FIELDS.map((f) => (
                    <td key={f[0]} className={`px-3 py-3 leading-relaxed ${r.cells[f[0]] === "Not stated" ? "text-muted" : ""}`}>
                      {r.cells[f[0]]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-muted">From the abstracts, opening pages and your notes. Check the details against the papers.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => navigator.clipboard.writeText(markdown(rows)).then(() => toast("Copied as a Markdown table."))} className={`${buttonClass} py-1.5 text-xs`}>
            Copy as Markdown
          </button>
          <button type="button" onClick={() => download("paper-comparison.csv", csv(rows), "text/csv")} className={`${ghostButtonClass} py-1.5 text-xs`}>
            Download CSV
          </button>
          <button type="button" onClick={() => setRows(null)} className="px-2 text-xs text-muted underline-offset-2 hover:text-ink hover:underline">
            Compare others
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Pick two to eight papers. Confu lines up their problem, approach, data, results and limitations.</p>
      <PaperPicker papers={papers} picked={picked} setPicked={setPicked} max={8} />
      {error && <p className="rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">{error}</p>}
      <button type="button" onClick={run} disabled={pending || picked.size < 2} className={`${buttonClass} py-1.5`}>
        {pending ? "Comparing…" : `Compare ${picked.size}`}
      </button>
    </div>
  );
}
