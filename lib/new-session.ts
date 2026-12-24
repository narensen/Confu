import type { SessionKind } from "@/lib/types";

// Opening the New session dialog from anywhere (the palette, the welcome, an
// empty library), without importing the dialog itself: that's fetched when
// it's first needed (components/dashboard/NewSessionLauncher.tsx).
export const NEW_SESSION_EVENT = "confu:new-session";

// Started from a school due date: the title and date are filled in, and the
// item remembers its session.
export type SessionStart = { title: string; course: string; due: string; schoolId: string };

export function openNewSession(kind?: SessionKind, start?: SessionStart) {
  window.dispatchEvent(new CustomEvent(NEW_SESSION_EVENT, { detail: { kind, start } }));
}
