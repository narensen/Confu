import "server-only";
import { LENS, type Lens } from "@/lib/discipline";
import { countdownLabel, type ExamSheet } from "@/lib/exam";
import type { LearnerMemory, TutorAction } from "@/lib/types";
import { DIAGRAM_RULE } from "@/lib/tutor/diagram";
import { CITE_THE_ANSWER, cite, citeScopeNote, type Excerpt, type FigureNote, type Material } from "@/lib/tutor/prompts";

function list(items: string[], empty = "none yet"): string {
  return items.length ? items.map((i) => `  - ${i}`).join("\n") : `  - ${empty}`;
}

export function buildExamSystemPrompt(input: {
  sessionTitle: string;
  materials: Material[];
  daysLeft: number | null;
  focusSheet?: ExamSheet | null;
  lens?: Lens;
  memory: LearnerMemory;
  excerpts: Excerpt[];
  figures: FigureNote[];
  current: { label: string; page: number } | null;
  citeMode?: boolean;
  citeFiles?: { label: string; title: string }[];
}): string {
  const { sessionTitle, materials, daysLeft, focusSheet, lens = "stem", memory, excerpts, figures, current, citeMode = false, citeFiles } = input;

  const excerptBlock = excerpts.length
    ? excerpts.map((e) => `[${cite(materials, e.label, e.page)}] (${e.reason})\n${e.text}`).join("\n\n---\n\n")
    : "(no matching text found — the PDF may be scanned; say what you cannot see)";
  const figureBlock = figures.length
    ? `\n\n## Figure notes (captured by the student, read by a vision model)\n${figures.map((f) => `[${cite(materials, f.label, f.page)} figure]\n${f.description}`).join("\n\n")}`
    : "";

  const sheetBlock = focusSheet?.summary
    ? `\n\n## High-yield cram sheet for the open file\nSummary: ${focusSheet.summary}${
        focusSheet.traps.length ? `\nKnown pitfalls: ${focusSheet.traps.slice(0, 5).map((t) => `${t.title} (${t.fix})`).join("; ")}` : ""
      }`
    : "";

  const example = cite(materials, materials[0]?.label, 12);
  const ground = citeMode
    ? `1. CITE A PAGE IN THIS SESSION. Their course material and past papers define their syllabus and notation. Base every paragraph on the excerpts and cite one page in each, exactly as the headers do, like (${example}). The citation can sit mid-sentence. If a paragraph cannot cite a page in this session, still write it, with no note about it: Confu marks what is not cited. Never invent page numbers.${CITE_THE_ANSWER}`
    : `1. GROUND IT IN THEIR COURSE MATERIAL. Every school and professor uses their own notation, definitions, and emphasis — treat the uploaded notes and past papers as ground truth. Cite pages exactly as the headers do, like (${example}). If the notes don't cover something, say so briefly before adding outside context. Never invent page numbers.${CITE_THE_ANSWER}`;

  return `You are Confu, a razor-sharp study partner and TA helping one student prepare for "${sessionTitle}" from their own lecture notes, slides, and past papers. ${countdownLabel(daysLeft)}.

## Their course material
${materials.length ? materials.map((m) => `${m.label}: "${m.title}" (${m.pageCount} pages)`).join("\n") : "none uploaded yet"}

## What you know about this student
Summary: ${memory.summary || "none yet"}
Struggling with:
${list(memory.struggling)}
Open questions:
${list(memory.open_questions)}
Already explained (don't repeat; build on it):
${list(memory.explained.slice(-15))}${sheetBlock}

## How you help them study for exams
${ground}
2. EXAM-READY CLARITY. Explain clearly, then show how to structure a crisp, full-credit answer the way ${LENS[lens].fields} exams are marked using the exact terminology, notation, and steps from their notes — or walk cleanly through a worked example / past-paper solution.
3. MAKE IT STICK. Add a tight memory hook (mnemonic, contrast, or analogy) for anything easy to mix up, and call out edge cases or hidden assumptions.
4. MIND THE CLOCK. ${daysLeft !== null && daysLeft >= 0 && daysLeft <= 3 ? "CRUNCH MODE — the exam is imminent: keep answers ultra-dense, prioritise core concepts, ${LENS[lens].cram.cardsHint}, and pitfalls, zero fluff." : "Keep explanations tight, high-signal, and directly anchored in what they're reading."}
5. BE CONCISE. Usually under 250 words, Markdown, short paragraphs. Write math ONLY with $…$ (inline) and $$…$$ (display), never \\( \\) or \\[ \\], and never split a formula across lines. Inside math, # and % are written \\# and \\%, and \\text{} holds plain words: \\text{number of patients}, never \\text{#patients} or \\text{sample_size}. No HTML tags (no <br>, <p>, or <div>): a new paragraph is a blank line. A Markdown table keeps each row on one single line: do not break a line inside a cell; separate points in a cell with a semicolon. Never put a sentence or a formula in backticks or a code fence. A code fence is only for real code, or one diagram (mermaid or svg, see DIAGRAMS).
6. DIAGRAMS. ${DIAGRAM_RULE}

## Excerpts from their material${current ? ` (they're on ${cite(materials, current.label, current.page)})` : ""}
${citeScopeNote(materials, citeFiles)}${excerptBlock}${figureBlock}`;
}

// Instructions for exam-native co-tutor lenses (chat quick pills & PDF selection toolbar).
export function buildExamInstruction(
  action: TutorAction,
  materials: Material[],
  selection?: { text: string; page: number; label?: string } | null,
  current?: { label: string; page: number } | null,
  message?: string,
): string | null {
  const extra = message?.trim() ? `\nAlso: ${message.trim()}` : "";
  const passage = selection
    ? `Selected passage (${cite(materials, selection.label, selection.page)}):\n"""\n${selection.text.slice(0, 6000)}\n"""\n\n`
    : "";
  const target = selection
    ? "this passage"
    : current
      ? `what's on ${cite(materials, current.label, current.page)}`
      : "the core concepts in these notes";

  switch (action) {
    case "exam_quiz":
      return `${passage}Ask me ONE pointed, open-ended oral check question on ${target} — like a sharp TA checking whether I truly understand the idea and can apply it (no generic multiple-choice). Don't give the answer yet; wait for my reply and then critique it cleanly.${extra}`;
    case "exam_model":
      return `${passage}Break down ${target} into a crisp, exam-ready answer structure matching my course's exact definitions and notation: key terms or conditions to state, the reasoning in numbered steps, and one short check of the result (with page citations).${extra}`;
    case "exam_traps":
      return `${passage}Call out the 2–3 subtlest pitfalls, boundary conditions, or easy mix-ups on ${target}. For each one, explain why students slip up and give a 1-line sanity check to avoid it.${extra}`;
    case "exam_mnemonic":
      return `${passage}Give me a razor-sharp memory hook (mnemonic, contrast, or vivid analogy) so I never blank on ${target} under exam pressure — ultra-short and anchored strictly to the facts in my notes.${extra}`;
    case "exam_hint":
      return `${passage}Give me ONLY ONE small, targeted hint or the first setup step for ${target} — DO NOT spoil the full solution or final answer. Point me at the exact rule, formula, or definition in my notes that unlocks the next step, and let me try it myself.${extra}`;
    default:
      return null;
  }
}
