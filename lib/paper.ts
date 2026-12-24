import type { Lens } from "@/lib/discipline";

// Lightweight research-paper state shared by the UI, exports and tutor prompts.
// Backed by the existing `paper_reviews` table (zero schema migration needed)
// and `documents.meta.xray` for the cached Paper X-Ray brief.

export type PaperStatus = "unread" | "reading" | "read";

export type PaperNotes = Record<string, string>;

export type PaperXRaySection = {
  title: string;
  page: number;
  takeaway: string;
  role: "problem" | "method" | "results" | "discussion" | "other";
};

export type PaperXRaySymbol = {
  symbol: string;
  meaning: string;
  page: number | null;
};

export type PaperXRayQuestion = {
  title: string;
  detail: string;
  page: number | null;
};

export type PaperXRay = {
  tldr: string;
  problem: string;
  method: string;
  evidence: string;
  sections: PaperXRaySection[];
  notation: PaperXRaySymbol[];
  questions: PaperXRayQuestion[];
  lens?: Lens; // which lens wrote it; absent on briefs from before lenses (stem)
  generated_at: string;
};

export type PaperReview = {
  document_id: string;
  target_pass: 1 | 2 | 3;
  passes_done: 0 | 1 | 2 | 3;
  triage_reason: string;
  pass1: PaperNotes;
  pass2: PaperNotes;
  pass3: PaperNotes;
};

export function emptyReview(documentId: string): PaperReview {
  return { document_id: documentId, target_pass: 2, passes_done: 0, triage_reason: "", pass1: {}, pass2: {}, pass3: {} };
}

// Study sessions can mix papers with other material. A document counts as a
// paper once it has a paper record or was added by arXiv ID / DOI; anything up
// to this many pages can be detected automatically.
export const PAPER_MAX_PAGES = 80;

export function isPaperDoc(doc: { id: string; meta?: { doi?: unknown; arxiv_id?: unknown; pmid?: unknown; paper_check?: unknown } | null }, reviews: Record<string, unknown>) {
  return doc.id in reviews || Boolean(doc.meta?.doi || doc.meta?.arxiv_id || doc.meta?.pmid || doc.meta?.paper_check === "yes");
}

// Reading status mapped cleanly onto the existing `passes_done` column:
//   0 -> unread, 1 -> reading, >=2 (or legacy >= target_pass when target_pass=1 and done=1? keep 1=reading unless done>=2) -> read.
export function paperStatus(review: Pick<PaperReview, "passes_done" | "target_pass"> | undefined): PaperStatus {
  if (!review) return "unread";
  if (review.passes_done >= 2) return "read";
  if (review.passes_done === 1) return "reading";
  return "unread";
}

export function statusPatch(status: PaperStatus): Pick<PaperReview, "passes_done" | "target_pass"> {
  if (status === "read") return { passes_done: 2, target_pass: 2 };
  if (status === "reading") return { passes_done: 1, target_pass: 2 };
  return { passes_done: 0, target_pass: 2 };
}

export function nextPaperStatus(status: PaperStatus): PaperStatus {
  if (status === "unread") return "reading";
  if (status === "reading") return "read";
  return "unread";
}

export const STATUS_LABEL: Record<PaperStatus, string> = {
  unread: "To read",
  reading: "Reading",
  read: "Read",
};

const LEGACY_LABELS: Record<string, string> = {
  category: "Category",
  context: "Context",
  correctness: "Correctness",
  contributions: "Contributions",
  clarity: "Clarity",
  main_idea: "Main idea",
  evidence: "Evidence",
  figures: "Figures",
  references: "References",
  derivation: "Derivation",
  assumptions: "Assumptions",
  missing: "Missing experiments",
  weaknesses: "Weaknesses",
  ideas: "Ideas",
};

// Freeform scratchpad note stored in `pass1.note`. If the user previously wrote
// structured notes in legacy fields, fold them in smoothly so nothing is lost.
export function paperNoteText(review: PaperReview | undefined): string {
  if (!review) return "";
  if (typeof review.pass1?.note === "string") return review.pass1.note;
  const parts: string[] = [];
  for (const bag of [review.pass1, review.pass2, review.pass3]) {
    for (const [k, v] of Object.entries(bag ?? {})) {
      if (k === "note" || k.startsWith("check_") || typeof v !== "string" || !v.trim()) continue;
      const label = LEGACY_LABELS[k];
      parts.push(label ? `${label}: ${v.trim()}` : v.trim());
    }
  }
  return parts.join("\n\n");
}

export function hasPaperNotes(review: PaperReview | undefined): boolean {
  return paperNoteText(review).trim().length > 0;
}

// Notes as plain text for the tutor's context.
export function notesText(review: PaperReview | undefined): string {
  const text = paperNoteText(review).trim();
  return text ? text.slice(0, 2400) : "No notes yet.";
}
