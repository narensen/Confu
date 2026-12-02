export type OutlineItem = { title: string; page: number; level: number };

// ---------------------------------------------------------------------------
// Document groups: a chapter / file can belong to multiple sessions via groups.
// ---------------------------------------------------------------------------

export type DocumentGroup = {
  id: string;
  user_id: string;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string;
};

/** Which documents are in a group, in order. */
export type DocumentGroupDoc = {
  group_id: string;
  document_id: string;
  position: number;
  added_at: string;
};

/** Which groups are attached to which sessions. */
export type SessionGroup = {
  session_id: string;
  group_id: string;
  position: number;
  added_at: string;
};

/** A group as returned from the library view: enriched with its ordered doc ids, doc count, and attached sessions. */
export type GroupSummary = DocumentGroup & {
  doc_count: number;
  document_ids: string[];
  session_ids: string[];
};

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
  /** True when this doc belongs to another session and is only present here via an attached group. */
  fromGroup?: boolean;
  /** Primary group metadata when pulled in via a group. */
  groupId?: string | null;
  groupName?: string | null;
};

export type PaperDocMeta = {
  authors?: string[];
  year?: number | null;
  venue?: string | null;
  doi?: string | null;
  arxiv_id?: string | null;
  abstract?: string | null;
  // "yes" once found to be a paper, "no" if the databases didn't know it.
  paper_check?: string;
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
  | "ladder"
  | "figure"
  | "quiz"
  | "teach"
  | "diagram"
  // Paper sessions (three-pass method)
  | "pass1_check"
  | "pass2_figures"
  | "pass2_check"
  | "pass3_rebuild"
  | "pass3_probe";

export const TUTOR_ACTIONS = [
  "chat",
  "ask",
  "summarize",
  "context",
  "simplify",
  "ladder",
  "figure",
  "quiz",
  "teach",
  "diagram",
  "pass1_check",
  "pass2_figures",
  "pass2_check",
  "pass3_rebuild",
  "pass3_probe",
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
};
