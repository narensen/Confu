import type { TutorAction } from "@/lib/types";

export const ACTION_LABELS: Record<TutorAction, string> = {
  chat: "Chat",
  ask: "Doubt",
  summarize: "Summarize",
  context: "Understand context",
  simplify: "Explain simply",
  ladder: "Build up from basics",
  figure: "Figure",
  quiz: "Check my understanding",
  teach: "Teach me",
  diagram: "Diagram",
  pass1_check: "Check my five Cs",
  pass2_figures: "Walk me through the figures",
  pass2_check: "Check my explanation",
  pass3_rebuild: "Re-implementation",
  pass3_probe: "Probe for weaknesses",
};

function quote(text: string, max = 600, preserveLines = false): string {
  if (preserveLines) {
    const lines = text
      .split(/\n+/)
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    const joined = lines.join("\n");
    const clipped = joined.length > max ? `${joined.slice(0, max)}…` : joined;
    return clipped
      .split("\n")
      .map((l) => `> ${l}`)
      .join("\n");
  }
  const clean = text.replace(/\s+/g, " ").trim();
  const clipped = clean.length > max ? `${clean.slice(0, max)}…` : clean;
  return `> ${clipped}`;
}

// The user-visible text for a turn. Stored in `messages` and replayed as
// conversation history, so it must read naturally on its own.
export function displayUserTurn(input: {
  action: TutorAction;
  message?: string;
  selection?: { text: string; page: number; pages?: number[]; ordered?: boolean } | null;
  figurePage?: number | null;
  docLabel?: string | null; // "D2" when the session has several PDFs
  topicTitle?: string | null;
  citeLabels?: string[] | null; // files this question was allowed to cite, when that isn't just the open one
}): string {
  const { action, message, selection, figurePage, docLabel, topicTitle, citeLabels } = input;
  const where = (page: number) => `${docLabel ? `${docLabel} ` : ""}p. ${page}`;
  const whereSelection = (sel: { page: number; pages?: number[]; ordered?: boolean }) => {
    const uniquePages = sel.pages?.length ? Array.from(new Set(sel.pages)) : [sel.page];
    if (uniquePages.length > 1) {
      return `${docLabel ? `${docLabel} ` : ""}pp. ${uniquePages.join(", ")} (in order)`;
    }
    return sel.ordered ? `${where(sel.page)} (in order)` : where(sel.page);
  };
  const parts: string[] = [];
  if (selection?.text) {
    parts.push(`${quote(selection.text, selection.ordered ? 1400 : 600, Boolean(selection.ordered))}\n> — ${whereSelection(selection)}`);
  }
  if (action === "figure" && figurePage) parts.push(`📷 Captured region on ${where(figurePage)}`);

  const label = ACTION_LABELS[action];
  if (message?.trim()) {
    parts.push(action === "chat" || action === "ask" || action === "figure" ? message.trim() : `**${label}:** ${message.trim()}`);
  } else if (action.startsWith("pass") || action === "quiz" || action === "teach" || action === "diagram") {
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
