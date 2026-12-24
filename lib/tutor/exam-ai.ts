import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { ExamSheet } from "@/lib/exam";
import { MODELS, modelBudget, parseJsonObject, type Groq } from "@/lib/groq";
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

const ExamSheetSchema = z.object({
  summary: clipped(420),
  topics: z
    .array(
      z.object({
        title: clipped(100),
        weight: z.enum(["high", "medium"]).catch("high"),
        summary: clipped(240),
        page: loosePage,
      }),
    )
    .transform((arr) => arr.slice(0, 12))
    .catch([]),
  formulas: z
    .array(
      z.object({
        term: clipped(110),
        latex: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 180) : null), z.string().nullable()).catch(null),
        answer: clipped(260),
        page: loosePage,
      }),
    )
    .transform((arr) => arr.slice(0, 18))
    .catch([]),
  traps: z
    .array(
      z.object({
        title: clipped(110),
        detail: clipped(240),
        fix: clipped(220),
        page: loosePage,
      }),
    )
    .transform((arr) => arr.slice(0, 8))
    .catch([]),
});

function sampleExamPages(pageCount: number, outline: OutlineItem[]): number[] {
  if (pageCount <= 12) return Array.from({ length: pageCount }, (_, i) => i + 1);
  const picked = new Set<number>([1, 2]);
  for (const o of outline) {
    if (picked.size >= 10) break;
    if (/^(references|bibliography|table of contents|contents|index)/i.test(o.title)) continue;
    if (o.page >= 1 && o.page <= pageCount) picked.add(o.page);
  }
  for (let i = 1; i <= 10 && picked.size < 12; i++) {
    picked.add(Math.max(1, Math.min(pageCount, Math.round((pageCount * i) / 10))));
  }
  return [...picked].sort((a, b) => a - b);
}

// Distil a high-yield Exam Cram Sheet (core concepts map, active-recall
// formulas/theorems/definitions, and common pitfalls) cached on documents.meta.exam_sheet.
export async function generateExamSheet(supabase: SupabaseClient, groq: Groq, documentId: string): Promise<ExamSheet> {
  const { data: doc } = await supabase
    .from("documents")
    .select("id, title, page_count, outline, meta")
    .eq("id", documentId)
    .single();
  if (!doc) throw new Error("Document not found");

  const pageCount = Math.max(1, (doc.page_count as number) || 1);
  const outline = (doc.outline ?? []) as OutlineItem[];
  const wantPages = sampleExamPages(pageCount, outline);

  const { data: rows } = await supabase
    .from("document_pages")
    .select("page_number, content")
    .eq("document_id", documentId)
    .in("page_number", wantPages)
    .order("page_number");

  const pages = ((rows ?? []) as { page_number: number; content: string }[])
    .map((r) => ({ page: r.page_number, text: r.content.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n").trim() }))
    .filter((p) => p.text.length > 40);

  if (!pages.length) throw new Error("Couldn't find readable text in this PDF. Scanned PDFs need text first.");

  const perPage = Math.max(850, Math.floor(15_500 / pages.length));
  const excerpts = pages.map((p) => `[p. ${p.page}]\n${p.text.slice(0, perPage)}`).join("\n\n---\n\n");
  const headings = outline
    .slice(0, 35)
    .map((o) => `p. ${o.page}: ${o.title}`)
    .join("\n");

  const prompt = `You are distilling a razor-sharp Exam Cram Sheet from a student's own course material "${doc.title}" (${pageCount} pages).
Works for any school, university, or syllabus — stay 100% faithful to THIS document's terminology, notation, and emphasis. Never invent facts or page numbers.

${headings ? `OUTLINE:\n${headings}\n\n` : ""}PAGES:
${excerpts}

Return ONLY a JSON object with this exact shape:
{
  "summary": "1–2 crisp sentences on the core exam focus of this material.",
  "topics": [
    { "title": "2–6 word concept/topic name", "weight": "high" | "medium", "summary": "1 tight sentence on what you must understand, derive, or apply", "page": 3 }
  ],
  "formulas": [
    { "term": "concept, theorem, rule, law, or formula name (the cue on an active-recall card)", "latex": "optional valid LaTeX equation WITHOUT $ delimiters, e.g. P(A|B) = \\\\frac{P(B|A)P(A)}{P(B)}, or null if conceptual", "answer": "concise definition, condition, complexity, or key takeaway (under 25 words — the hidden answer)", "page": 5 }
  ],
  "traps": [
    { "title": "short pitfall name (3–7 words)", "detail": "what students commonly confuse, misapply, or forget in this material", "fix": "1 crisp rule or sanity check to get it right every time", "page": 7 }
  ]
}

Rules:
- "topics": 5–10 distinct examinable concepts in logical study order. Mark core/heavy concepts "high", secondary ones "medium". Page MUST be 1..${pageCount}.
- "formulas": 6–14 must-know definitions, theorems, rules, complexities, or equations directly from these pages. Each works as an active-recall card ("term" is the cue; "latex" + "answer" is the hidden answer). Keep "latex" null if there is no equation.
- "traps": 4–6 specific edge cases, subtle conditions, or easy mix-ups directly from THIS material.
- Dense, crisp, zero-fluff study notes.`;

  const res = await groq.chat.completions.create({
    model: MODELS.chat,
    messages: [{ role: "user", content: prompt }],
    response_format: { type: "json_object" },
    temperature: 0.25,
    ...modelBudget(MODELS.chat, 2800),
  });

  const parsed = ExamSheetSchema.parse(parseJsonObject(res.choices[0]?.message?.content ?? "{}"));
  const clampPage = (p: number | null) => (p == null ? null : Math.min(pageCount, Math.max(1, p)));

  const sheet: ExamSheet = {
    summary: parsed.summary,
    topics: parsed.topics
      .filter((t) => t.title)
      .map((t) => ({ ...t, page: Math.min(pageCount, Math.max(1, t.page ?? 1)) })),
    formulas: parsed.formulas
      .filter((f) => f.term && (f.answer || f.latex))
      .map((f) => ({
        term: f.term,
        latex: f.latex ? f.latex.replace(/^\$+|\$+$/g, "").trim() : null,
        answer: f.answer,
        page: clampPage(f.page),
      })),
    traps: parsed.traps
      .filter((t) => t.title && t.detail)
      .map((t) => ({ ...t, page: clampPage(t.page) })),
    generated_at: new Date().toISOString(),
  };

  const meta = (doc.meta ?? {}) as Record<string, unknown>;
  await supabase
    .from("documents")
    .update({ meta: { ...meta, exam_sheet: sheet } })
    .eq("id", documentId);

  return sheet;
}

const Grade = z.object({
  score: z.coerce.number().catch(0),
  feedback: z.string().catch(""),
});

// Mark a short written explanation against a reference answer (used by Explain Back and Spaced Review).
export async function gradeShortAnswer(groq: Groq, input: { question: string; expected: string; answer: string }) {
  const res = await groq.chat.completions.create({
    model: MODELS.chat,
    messages: [
      {
        role: "user",
        content: `You are a fair examiner. Mark the student's answer against the reference answer.

QUESTION: ${input.question}
MODEL ANSWER: ${input.expected}
STUDENT ANSWER: ${input.answer.slice(0, 2000)}

Give credit for the right idea in different words, but mark strictly:
- 1: all the key points, correct.
- 0.5: correct as far as it goes, but missing an important part.
- 0: empty, or contains a wrong result, a wrong final answer, or a key misconception, even if it mentions related ideas.
"feedback": under 50 words, speaking to the student: what they got right, and exactly what's missing or wrong.
Return ONLY JSON: {"score": 0 | 0.5 | 1, "feedback": ""}`,
      },
    ],
    response_format: { type: "json_object" },
    temperature: 0.1,
    ...modelBudget(MODELS.chat, 700),
  });
  const g = Grade.parse(parseJsonObject(res.choices[0]?.message?.content ?? "{}"));
  const score = g.score >= 0.75 ? 1 : g.score >= 0.25 ? 0.5 : 0;
  return { score, feedback: g.feedback.trim() };
}
