import type { Lens } from "@/lib/discipline";
export type OutlineItem = { title: string; page: number; level: number };

export type StudySession = { id: string; title: string; created_at: string; updated_at: string };

export type DocumentRow = {
  id: string;
  session_id: string;
  position: number;
  title: string;
  storage_path: string | null;
  page_count: number;
  outline: OutlineItem[];
  status: "processing" | "ready" | "failed";
  last_page: number;
  created_at: string;
};

export type Level = "beginner" | "intermediate" | "advanced";

export type PlanPhase = { title: string; description: string };

// A PDF as the workspace sees it. `label` ("D1", "D2"…) is how the tutor and
// the plan refer to it.
export type SessionDoc = {
  id: string;
  label: string;
  title: string;
  pageCount: number;
  lastPage: number;
  position: number;
  url: string; // signed PDF URL; empty when the paper has no PDF
  hasPdf: boolean;
  sourceUrl: string | null; // landing page (arXiv, doi.org, …) for papers added by identifier
  meta: PaperDocMeta;
};

import type { PaperXRay } from "@/lib/paper";
import type { ExamSheet } from "@/lib/exam";

export type PaperDocMeta = {
  authors?: string[];
  year?: number | null;
  venue?: string | null;
  doi?: string | null;
  arxiv_id?: string | null;
  abstract?: string | null;
  pmid?: string | null;
  pmcid?: string | null;
  volume?: string | null;
  issue?: string | null;
  pages?: string | null;
  // The reading lens the student chose; without one it's detected (lib/discipline.ts).
  lens?: Lens | null;
  // "yes" once found to be a paper, "no" if the databases didn't know it.
  paper_check?: string;
  // Cached Paper X-Ray brief (TL;DR, reading map, notation glossary, peer-review questions).
  xray?: PaperXRay | null;
  // Cached Exam Cram Sheet (high-yield topics, formulas/definitions, classic examiner traps).
  exam_sheet?: ExamSheet | null;
};

export function docLabel(index: number) {
  return `D${index + 1}`;
}

export type StudyPlan = {
  id: string;
  session_id: string;
  goal: string;
  goal_title: string;
  goal_summary: string;
  materials: string;
  phases: PlanPhase[];
  level: Level;
  start_date: string;
  deadline: string;
  minutes_per_day: number;
  overview: string;
};

export type TopicStatus = "not_started" | "in_progress" | "completed";

export type ResourceType = "lecture" | "video" | "reading" | "course" | "practice" | "paper";

// Suggested outside material. We store a search query rather than a URL so a
// suggestion can never be a dead or invented link.
export type Resource = { type: ResourceType; title: string; search: string };

export type PlanTopic = {
  id: string;
  plan_id: string;
  position: number;
  phase: number;
  source: "pdf" | "external";
  document_id: string | null;
  title: string;
  objectives: string[];
  key_concepts: string[];
  resources: Resource[];
  page_start: number | null;
  page_end: number | null;
  est_minutes: number;
  due_date: string;
  status: TopicStatus;
  mastery: number;
  completed_at: string | null;
};

export type LearnerMemory = {
  summary: string;
  understood: string[];
  struggling: string[];
  misconceptions: string[];
  open_questions: string[];
  explained: string[];
};

export const EMPTY_MEMORY: LearnerMemory = {
  summary: "",
  understood: [],
  struggling: [],
  misconceptions: [],
  open_questions: [],
  explained: [],
};

export type Rect = { x: number; y: number; w: number; h: number };

export type Highlight = {
  id: string;
  document_id: string;
  kind: "text" | "region";
  page_number: number;
  color: string;
  selected_text: string | null;
  rects: Rect[];
  image_path: string | null;
  vlm_description: string | null;
  note: string | null;
  created_at: string;
};

// What the student can ask the tutor to do. Selection actions operate on a
// highlighted passage; the rest operate on the current topic.
export type TutorAction =
  | "chat"
  | "ask"
  | "summarize"
  | "context"
  | "simplify"
  | "figure"
  | "quiz"
  | "teach"
  | "diagram"
  // Paper reading actions
  | "paper_intuition"
  | "paper_math"
  | "paper_critique"
  | "paper_feynman"
  | "paper_followups"
  // Exam prep actions
  | "exam_quiz"
  | "exam_model"
  | "exam_traps"
  | "exam_mnemonic"
  | "exam_hint";

export const TUTOR_ACTIONS = [
  "chat",
  "ask",
  "summarize",
  "context",
  "simplify",
  "figure",
  "quiz",
  "teach",
  "diagram",
  "paper_intuition",
  "paper_math",
  "paper_critique",
  "paper_feynman",
  "paper_followups",
  "exam_quiz",
  "exam_model",
  "exam_traps",
  "exam_mnemonic",
  "exam_hint",
] as const satisfies readonly TutorAction[];

export type SessionKind = "study" | "paper" | "exam";

// A tutor answer the student kept (migration 0041): under Highlights, and in
// the tutor's context for the rest of the session, even after Clear chat.
export type SavedAnswer = {
  id: string;
  question: string | null;
  answer: string;
  page_number: number | null;
  document_id: string | null;
  created_at: string;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  action: TutorAction;
  content: string;
  page_number: number | null;
  document_id: string | null;
  highlight_id: string | null;
  created_at: string;
  // Ephemeral client-only preview for pasted/attached screenshots in the current session.
  image?: string | null;
};
