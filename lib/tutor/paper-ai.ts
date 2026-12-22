import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { MODELS, modelBudget, parseJsonObject, type Groq } from "@/lib/groq";
import type { PaperXRay } from "@/lib/paper";
import type { OutlineItem } from "@/lib/types";

const clipped = (max: number) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim().slice(0, max) : ""), z.string()).catch("");

const loosePage = z.preprocess((v) => {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(1, Math.round(v));
  if (typeof v === "string") {
    const m = v.match(/\d+/);
    if (m) return Math.max(1, Number(m[0]));
  }
  return null;
}, z.number().int().min(1).nullable().catch(null));

const XRaySchema = z.object({
  tldr: clipped(600),
  problem: clipped(400),
  method: clipped(500),
  evidence: clipped(500),
  sections: z
    .array(
      z.object({
        title: clipped(140),
        page: loosePage,
        takeaway: clipped(260),
        role: z.enum(["problem", "method", "results", "discussion", "other"]).catch("other"),
      }),
    )
    .transform((arr) => arr.slice(0, 12))
    .catch([]),
  notation: z
    .array(
      z.object({
        symbol: clipped(80),
        meaning: clipped(240),
        page: loosePage,
      }),
    )
    .transform((arr) => arr.slice(0, 20))
    .catch([]),
  questions: z
    .array(
      z.object({
        title: clipped(140),
        detail: clipped(320),
        page: loosePage,
      }),
    )
    .transform((arr) => arr.slice(0, 6))
    .catch([]),
});

// Pick a balanced spread of pages across the paper (start, core method/results,
// and conclusion before references) while staying cleanly under the token budget.
function samplePageNumbers(pageCount: number, outline: OutlineItem[]): number[] {
  if (pageCount <= 10) return Array.from({ length: pageCount }, (_, i) => i + 1);
  const picked = new Set<number>([1, 2, 3]);
  // Include section starts from the outline (skipping references / appendix tails if many).
  for (const o of outline) {
    if (picked.size >= 10) break;
    if (/^(references|bibliography|acknowledg)/i.test(o.title)) continue;
    if (o.page >= 1 && o.page <= pageCount) picked.add(o.page);
  }
  // Fill evenly across the main body (roughly first 85% of the PDF before references).
  const bodyEnd = Math.max(4, Math.min(pageCount, Math.round(pageCount * 0.85)));
  for (let i = 1; i <= 5 && picked.size < 11; i++) {
    picked.add(Math.max(1, Math.min(pageCount, Math.round((bodyEnd * i) / 5))));
  }
  if (pageCount > 3) picked.add(Math.min(pageCount, bodyEnd));
  return [...picked].sort((a, b) => a - b);
}

// Generate a crisp, page-grounded Paper X-Ray: core bet TL;DR, semantic
// reading map, mathematical notation glossary, and skeptical peer-review probes.
export async function generatePaperXRay(supabase: SupabaseClient, groq: Groq, documentId: string): Promise<PaperXRay> {
  const { data: doc } = await supabase
    .from("documents")
    .select("id, title, page_count, outline, meta")
    .eq("id", documentId)
    .single();
  if (!doc) throw new Error("Paper not found");

  const pageCount = Math.max(1, (doc.page_count as number) || 1);
  const outline = (doc.outline ?? []) as OutlineItem[];
  const wantPages = samplePageNumbers(pageCount, outline);

  const { data: rows } = await supabase
    .from("document_pages")
    .select("page_number, content")
    .eq("document_id", documentId)
    .in("page_number", wantPages)
    .order("page_number");

  const pages = ((rows ?? []) as { page_number: number; content: string }[]).map((r) => ({
    page: r.page_number,
    text: r.content.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n").trim(),
  }));

  const perPage = Math.max(900, Math.floor(15_000 / Math.max(1, pages.length)));
  const excerpts = pages
    .map((p) => `[p. ${p.page}]\n${p.text.slice(0, perPage)}`)
    .join("\n\n---\n\n");

  const headings = outline
    .slice(0, 30)
    .map((o) => `p. ${o.page}: ${o.title}`)
    .join("\n");

  const meta = (doc.meta ?? {}) as Record<string, unknown>;
  const abstract = typeof meta.abstract === "string" ? meta.abstract.slice(0, 2000) : "";

  const prompt = `You are an elite research scientist creating a razor-sharp X-Ray brief for the paper "${doc.title}" (${pageCount} pages).
Your goal is to help a researcher understand this paper deeply and fast without fluff. Ground every single claim, symbol and page number ONLY in the provided pages. Never invent numbers, symbols or page numbers.

${headings ? `PDF OUTLINE:\n${headings}\n\n` : ""}${abstract ? `ABSTRACT:\n${abstract}\n\n` : ""}PAPER PAGES:
${excerpts || "(Abstract only.)"}

Return ONLY a JSON object with this exact shape:
{
  "tldr": "2 crisp sentences: what the paper bets on (the core trick) and its headline result with real numbers if present.",
  "problem": "1 concrete sentence on the bottleneck or gap this paper solves.",
  "method": "1–2 concrete sentences on the core mechanism or algorithm — how it actually works, not vague buzzwords.",
  "evidence": "1–2 concrete sentences on the key experiments, benchmarks or proofs and the headline numbers.",
  "sections": [
    { "title": "short readable section name", "page": 1, "takeaway": "1 crisp sentence on what this section actually establishes", "role": "problem" | "method" | "results" | "discussion" | "other" }
  ],
  "notation": [
    { "symbol": "LaTeX symbol WITHOUT $ delimiters, e.g. \\\\pi_\\\\theta or \\\\hat{A}_i or d_k", "meaning": "concise plain-English definition (under 18 words)", "page": 3 }
  ],
  "questions": [
    { "title": "short sharp reviewer concern (3–7 words)", "detail": "1–2 specific sentences questioning an assumption, baseline, scaling cost, ablation or generalization limit in THIS paper", "page": 5 }
  ]
}

Rules:
- "sections": 4–8 entries tracing the paper's spine from problem to method to results to limits. Page numbers MUST be between 1 and ${pageCount}. Skip References.
- "notation": 5–14 of the paper's most important mathematical symbols, variables, loss terms, or acronyms (if the paper has math; omit trivial symbols like i, n, x unless central). Keep "symbol" valid LaTeX without $ signs. Page is the page where it first appears or is defined (or null if abstract-only).
- "questions": 3–4 sharp Reviewer #2 questions specific to THIS paper — things a sharp researcher should scrutinise while reading.
- Plain, crisp scientific prose. No filler, no hype ("groundbreaking", "revolutionary").`;

  const res = await groq.chat.completions.create({
    model: MODELS.chat,
    messages: [{ role: "user", content: prompt }],
    response_format: { type: "json_object" },
    temperature: 0.2,
    ...modelBudget(MODELS.chat, 2600),
  });

  const parsed = XRaySchema.parse(parseJsonObject(res.choices[0]?.message?.content ?? "{}"));
  const clampPage = (p: number | null) => (p == null ? null : Math.min(pageCount, Math.max(1, p)));

  const xray: PaperXRay = {
    tldr: parsed.tldr.trim(),
    problem: parsed.problem.trim(),
    method: parsed.method.trim(),
    evidence: parsed.evidence.trim(),
    sections: parsed.sections
      .filter((s) => s.title.trim())
      .map((s) => ({ ...s, title: s.title.trim(), takeaway: s.takeaway.trim(), page: Math.min(pageCount, Math.max(1, s.page ?? 1)) })),
    notation: parsed.notation
      .filter((n) => n.symbol.trim() && n.meaning.trim())
      .map((n) => ({
        symbol: n.symbol.trim().replace(/^\$+|\$+$/g, ""),
        meaning: n.meaning.trim(),
        page: clampPage(n.page),
      })),
    questions: parsed.questions
      .filter((q) => q.title.trim() && q.detail.trim())
      .map((q) => ({ title: q.title.trim(), detail: q.detail.trim(), page: clampPage(q.page) })),
    generated_at: new Date().toISOString(),
  };

  // Cache on the document so reopening the paper is instant.
  await supabase
    .from("documents")
    .update({ meta: { ...meta, xray } })
    .eq("id", documentId);

  return xray;
}
