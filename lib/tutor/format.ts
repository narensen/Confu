import { LENS, type Lens, type PaperActionId } from "@/lib/discipline";
import type { TutorAction } from "@/lib/types";

export const ACTION_LABELS: Record<string, string> = {
  chat: "Chat",
  ask: "Doubt",
  summarize: "Summarize",
  context: "Context",
  simplify: "Explain simply",
  figure: "Figure",
  quiz: "Check my understanding",
  teach: "Teach me",
  diagram: "Diagram",
  paper_intuition: "Intuition",
  paper_math: "Decode math",
  paper_critique: "Reviewer #2",
  paper_feynman: "Explain back",
  paper_followups: "Follow-up papers",
  exam_quiz: "Oral check",
  exam_model: "Exam answer",
  exam_traps: "Pitfalls",
  exam_mnemonic: "Memory hook",
  exam_hint: "Hint",
  // Legacy stored messages stay readable.
  pass1_check: "Paper overview",
  pass2_figures: "Figures walkthrough",
  pass2_check: "Explanation check",
  pass3_rebuild: "Re-implementation",
  pass3_probe: "Critical review",
};

function quote(text: string, max = 600): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const clipped = clean.length > max ? `${clean.slice(0, max)}…` : clean;
  return `> ${clipped}`;
}

// The user-visible text for a turn. Stored in `messages` and replayed as
// conversation history, so it must read naturally on its own.
export function displayUserTurn(input: {
  action: TutorAction;
  message?: string;
  selection?: { text: string; page: number } | null;
  figurePage?: number | null;
  docLabel?: string | null; // "D2" when the session has several PDFs
  topicTitle?: string | null;
  citeLabels?: string[] | null; // files this question was allowed to cite, when that isn't just the open one
  lens?: Lens; // paper requests are named for the paper's field
}): string {
  const { action, message, selection, figurePage, docLabel, topicTitle, citeLabels, lens } = input;
  const where = (page: number) => `${docLabel ? `${docLabel} ` : ""}p. ${page}`;
  const parts: string[] = [];
  if (selection?.text) parts.push(`${quote(selection.text)}\n> — ${where(selection.page)}`);
  if (action === "figure" && figurePage) parts.push(`📷 Captured region on ${where(figurePage)}`);

  const label = (lens && LENS[lens].asks[action as PaperActionId]?.label) || (ACTION_LABELS[action] ?? "Paper");
  if (message?.trim()) {
    parts.push(action === "chat" || action === "ask" || action === "figure" ? message.trim() : `**${label}:** ${message.trim()}`);
  } else if (action.startsWith("paper_") || action.startsWith("exam_") || action === "quiz" || action === "teach" || action === "diagram") {
    parts.push(`**${label}**${topicTitle ? ` — ${topicTitle}` : ""}`);
  } else if (action !== "chat") {
    parts.push(`**${label}**`);
  }
  if (citeLabels?.length) parts.push(`Citing ${citeLabels.join(", ")}`);
  return parts.join("\n\n");
}

// The open file alone is the default, so the turn stays quiet. Anything else
// (another file, or several) is worth showing.
export function citeLabelsForTurn(chosen: string[], openLabel?: string | null): string[] | undefined {
  if (chosen.length === 0) return undefined;
  if (chosen.length === 1 && (!openLabel || chosen[0] === openLabel)) return undefined;
  return chosen;
}
