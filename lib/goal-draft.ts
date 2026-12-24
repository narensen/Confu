import type { StudyPlan } from "@/lib/types";

// What's typed in the goal form, kept in this browser per session until the
// plan is made. Starting from a school due date writes the first draft.
// paced: open the pace settings, so the deadline is used.
export type GoalDraft = { goal: string; materials?: string; deadline: string; hours: string; level: StudyPlan["level"]; paced?: boolean };

const keyOf = (sessionId: string) => `confu:goal-draft:${sessionId}`;

export function readDraft(sessionId: string): GoalDraft | null {
  try {
    const raw = localStorage.getItem(keyOf(sessionId));
    return raw ? (JSON.parse(raw) as GoalDraft) : null;
  } catch {
    return null;
  }
}

export function saveDraft(sessionId: string, draft: GoalDraft) {
  try {
    localStorage.setItem(keyOf(sessionId), JSON.stringify(draft));
  } catch {}
}

export function clearDraft(sessionId: string) {
  try {
    localStorage.removeItem(keyOf(sessionId));
  } catch {}
}
