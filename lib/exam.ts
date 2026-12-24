import type { Lens } from "@/lib/discipline";

// Exam sessions: High-yield Cram Sheet types, confidence tracking, and exam
// countdown. Zero extra DB tables required (cram sheets cache on
// documents.meta.exam_sheet).

export type ExamSheetTopic = {
  title: string;
  weight: "high" | "medium";
  summary: string;
  page: number;
};

export type ExamSheetFormula = {
  term: string;
  latex: string | null;
  answer: string;
  page: number | null;
};

export type ExamSheetTrap = {
  title: string;
  detail: string;
  fix: string;
  page: number | null;
};

export type ExamSheet = {
  summary: string;
  topics: ExamSheetTopic[];
  formulas: ExamSheetFormula[];
  traps: ExamSheetTrap[];
  lens?: Lens; // absent on sheets made before lenses (stem)
  generated_at: string;
};

export type TopicConfidence = "unseen" | "shaky" | "solid";

export function nextConfidence(c: TopicConfidence): TopicConfidence {
  if (c === "unseen") return "shaky";
  if (c === "shaky") return "solid";
  return "unseen";
}

export function daysUntil(date: string | null, today: string): number | null {
  if (!date) return null;
  const [y1, m1, d1] = today.split("-").map(Number);
  const [y2, m2, d2] = date.split("-").map(Number);
  return Math.round((new Date(y2, m2 - 1, d2).getTime() - new Date(y1, m1 - 1, d1).getTime()) / 86_400_000);
}

export function countdownLabel(days: number | null): string {
  if (days === null) return "No exam date set";
  if (days < 0) return "Exam date has passed";
  if (days === 0) return "Exam is today";
  if (days === 1) return "Exam is tomorrow";
  return `${days} days to the exam`;
}
