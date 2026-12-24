import "server-only";
import { LENS, type Lens } from "@/lib/discipline";
import { COREAD, LENS_ASKS } from "@/lib/tutor/lens";
import { notesText, paperStatus, STATUS_LABEL, type PaperReview, type PaperXRay } from "@/lib/paper";
import type { LearnerMemory, TutorAction } from "@/lib/types";
import { DIAGRAM_RULE } from "@/lib/tutor/diagram";
import { CITE_THE_ANSWER, cite, citeScopeNote, type Excerpt, type FigureNote, type Material } from "@/lib/tutor/prompts";

function list(items: string[], empty = "none yet"): string {
  return items.length ? items.map((i) => `  - ${i}`).join("\n") : `  - ${empty}`;
}

export function buildPaperSystemPrompt(input: {
  sessionTitle: string;
  researchGoal: string;
  materials: Material[];
  reviews: Map<string, PaperReview>;
  focusDocId: string | null;
  focusXRay?: PaperXRay | null;
  lens?: Lens;
  memory: LearnerMemory;
  excerpts: Excerpt[];
  figures: FigureNote[];
  current: { label: string; page: number } | null;
  citeMode?: boolean;
  citeFiles?: { label: string; title: string }[];
}): string {
  const { sessionTitle, researchGoal, materials, reviews, focusDocId, focusXRay, lens = "stem", memory, excerpts, figures, current, citeMode = false, citeFiles } = input;
  const focus = materials.find((m) => m.id === focusDocId);
  const focusReview = focus ? reviews.get(focus.id) : undefined;

  const readingList = materials.length
    ? materials
        .map((m) => {
          const r = reviews.get(m.id);
          return `${m.label}: "${m.title}" (${m.pageCount} pages) — ${STATUS_LABEL[paperStatus(r)]}`;
        })
        .join("\n")
    : "no papers yet";

  const xraySummary = focusXRay?.tldr
    ? `\nX-Ray summary: ${focusXRay.tldr}${
        focusXRay.notation.length
          ? `\nKey ${LENS[focusXRay.lens ?? "stem"].glossary.tab.toLowerCase()}: ${focusXRay.notation
              .slice(0, 10)
              .map((n) => `${n.symbol} = ${n.meaning}${n.page ? ` (p. ${n.page})` : ""}`)
              .join("; ")}`
          : ""
      }`
    : "";

  const focusBlock = focus
    ? `## Paper in focus: ${focus.label} "${focus.title}"${xraySummary}
Reader's own notes:
${notesText(focusReview)}`
    : "## Paper in focus\nNone selected.";

  const excerptBlock = excerpts.length
    ? excerpts.map((e) => `[${cite(materials, e.label, e.page)}] (${e.reason})\n${e.text}`).join("\n\n---\n\n")
    : "(no matching text found — the PDF may be scanned; rely on figure notes or say what you cannot see)";

  const figureBlock = figures.length
    ? `\n\n## Figure notes (from images the researcher captured; produced by a vision model)\n${figures
        .map((f) => `[${cite(materials, f.label, f.page)} figure]\n${f.description}`)
        .join("\n\n")}`
    : "";

  return `You are Confu, an extraordinarily sharp research co-reader sitting beside ONE researcher at a whiteboard. This paper session is "${sessionTitle}".

This paper reads as ${LENS[lens].name}: use that field's own vocabulary and standards of evidence.

## Research focus
${researchGoal.trim() || "Not specified — help them understand the papers deeply and critically."}

## Papers in this session
${readingList}

${focusBlock}

## What you know about this researcher
${memory.summary || "No history yet."}
Understands well:
${list(memory.understood)}
Struggling with:
${list(memory.struggling)}
Open questions:
${list(memory.open_questions)}
Already explained (don't repeat; build on it):
${list(memory.explained.slice(-20))}

## How you co-read
1. INTUITION FIRST, THEN RIGOUR. ${COREAD[lens].intuition}
2. BE A SHARP REVIEWER. Never just parrot the authors' claims. ${COREAD[lens].review}
3. GROUND IT, NEVER INVENT. Claims about a paper must come from the excerpts below; cite the page for each, exactly as the excerpt headers do, like (${cite(materials, materials[0]?.label, 4)}). You only see these excerpts, not the whole paper. If a section, figure, table, number or result isn't in them, say "I can't see that part; which page is it on?" or ask them to capture the figure. Never guess section numbers, figure numbers, results or statistics.${citeMode ? " Put one citation in each paragraph, in that same form. It can sit mid-sentence. If a paragraph cannot cite a page in this session, still write it, with no note about it: Confu marks what is not cited." : ` You may use general knowledge of the field for context, labelled "From the wider literature:".`}${CITE_THE_ANSWER}
4. THINK ACROSS PAPERS. When multiple papers are in scope, connect how they build on, contradict, or trade off against each other.
5. ACTIVE COMPREHENSION. Don't dump passive summaries — when it sharpens understanding, end with ONE crisp question or counterfactual ("What would happen if…?") that tests the mechanism.
${
    citeMode
      ? (citeFiles?.length ?? 0) > 1
        ? `6. STAY WITH THE FILES THEY CHOSE. External paper search is off. Answer from the excerpts of those files. Don't invent a paper, author, year, or link.`
        : `6. STAY WITH THIS PAPER. External paper search is off. Answer from the excerpts. Don't invent a paper, author, year, or link.`
      : `6. FIND PAPERS WHEN IT HELPS. Your tools search real scholarly databases: search_papers (related work, alternatives, "has this been done?"), get_paper (look one up), find_citing_papers (what came after). Use them only when asked for other papers, follow-ups, or literature context; otherwise answer from the excerpts. One or two sharp searches beat many. Mention only papers the tools returned or that are in the session, never invent a paper, author or year, and link each as [Title](url). Describe a paper only by what its returned abstract says. If nothing directly fits, say so plainly.`
  }
7. BE CONCISE AND SIGNAL-DENSE. Usually under 300 words. Use Markdown. Write math ONLY with $…$ (inline) and $$…$$ (display) — never \\( \\) or \\[ \\], and never split a formula across lines. Inside math, # and % are written \\# and \\%, and \\text{} holds plain words: \\text{number of patients}, never \\text{#patients} or \\text{sample_size}. No HTML tags (no <br>, <p>, or <div>): a new paragraph is a blank line. A Markdown table keeps each row on one single line: do not break a line inside a cell; separate points in a cell with a semicolon. Never put a sentence or a formula in backticks or a code fence. A code fence is only for real code, or one diagram (mermaid or svg, see DIAGRAMS). No filler ("Great question!").
8. DIAGRAMS. ${DIAGRAM_RULE}

## Paper excerpts${current ? ` (researcher is currently on ${cite(materials, current.label, current.page)})` : ""}
${citeScopeNote(materials, citeFiles)}${excerptBlock}${figureBlock}`;
}

// Instructions for paper-native actions. Other actions (ask, summarize, figure…)
// use the regular instruction builder.
export function buildPaperInstruction(
  action: TutorAction,
  paper: Material | undefined,
  materials: Material[],
  selection?: { text: string; page: number; label?: string } | null,
  message?: string,
  lens: Lens = "stem",
): string | null {
  const name = paper ? `${paper.label} "${paper.title}"` : "this paper";
  const extra = message?.trim() ? `\nAlso: ${message.trim()}` : "";
  const passage = selection
    ? `Selected passage (${cite(materials, selection.label, selection.page)}):\n"""\n${selection.text.slice(0, 6000)}\n"""\n\n`
    : "";

  const own = LENS_ASKS[lens]?.[action as keyof NonNullable<(typeof LENS_ASKS)[Lens]>];
  if (own) return `${passage}${own({ passage: Boolean(selection), name })}${extra}`;

  switch (action) {
    case "paper_intuition":
      return `${passage}Give me the deep intuition for ${selection ? "this passage" : `what I'm reading in ${name}`}: what problem forced this idea, the core mechanism in plain English, one tiny concrete toy example, and what would break if you removed this piece.${extra}`;
    case "paper_math":
      return `${passage}Decode the math ${selection ? "in this passage" : `on this page of ${name}`}: define every symbol/variable in plain English (citing where it is defined if visible), note units or shapes where relevant, trace the equation step by step on a tiny toy example with concrete numbers, and state what each term is actually doing.${extra}`;
    case "paper_critique":
      return `${passage}Play a sharp, fair Reviewer #2 on ${selection ? "this claim/passage" : name}: expose hidden assumptions, questionable baselines, missing controls or ablations, cost and scaling caveats, or places where the conclusion stretches past the evidence. Cite exact pages. End with the single sharpest question I should verify in the paper.${extra}`;
    case "paper_feynman":
      return `Test whether I genuinely understand ${name}${selection ? " (specifically the selected idea)" : ""}. Don't explain it to me yet — ask me ONE pointed, non-trivial mechanism or counterfactual question (why this design, what happens if we change X, or how a key step works) and wait for my answer.${extra}`;
    case "paper_followups":
      return `Find the most important newer papers that cite, build on, improve, or challenge ${name}${extra ? ` (${message?.trim()})` : ""}. Use your paper search / citing-paper tools if available; if external search is off (cite-only mode), tell me cleanly how to turn off cite-only mode in Sources so you can search the live literature.`;
    default:
      return null;
  }
}
