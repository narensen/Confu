import type { SessionKind } from "@/lib/types";

// Opening the New session dialog from anywhere (the palette, the welcome, an
// empty library), without importing the dialog itself: that's fetched when
// it's first needed (components/dashboard/NewSessionLauncher.tsx).
export const NEW_SESSION_EVENT = "confu:new-session";

export function openNewSession(kind?: SessionKind) {
  window.dispatchEvent(new CustomEvent(NEW_SESSION_EVENT, { detail: { kind } }));
}
