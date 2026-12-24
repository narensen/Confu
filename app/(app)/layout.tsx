import type { ReactNode } from "react";
import { AppFrame } from "@/components/AppFrame";

// The signed-in app's frame: library, review, threads, spaces, rooms,
// friends, settings and the rest. The header (and, on phones, the tab bar)
// lives here rather than in each page, so it stays put as you move between
// them: no reload, no flash of the account placeholder, and the marker under
// the current place slides to the next one. (A session has its own header,
// with its title; Discover's public pages show the same bar through SiteNav.)
export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppFrame>{children}</AppFrame>;
}
