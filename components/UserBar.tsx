"use client";

import { useEffect } from "react";
import { AccountMenu } from "@/components/AccountMenu";
import { CommandPalette, PaletteButton } from "@/components/CommandPalette";
import { Guide } from "@/components/onboarding/Guide";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { SessionNav } from "@/components/PrimaryNav";
import { RoomStatus } from "@/components/rooms/RoomStatus";
import type { BarUser } from "@/lib/bar-user";

// The right-hand side of the bar for signed-in people, the same everywhere:
// in the app, in a session, and on the public pages (Discover, packs…).
export function UserBar({ user, workspace = false, welcome = true }: { user: BarUser; workspace?: boolean; welcome?: boolean }) {
  // Signed in without a page load: the same mark lib/head-script.ts leaves.
  useEffect(() => {
    document.documentElement.dataset.member = "";
  }, []);
  return (
    <div className="animate-fade flex shrink-0 items-center gap-1.5">
      {/* No button: opens by itself for new accounts, or from Settings. */}
      {welcome && <Guide userId={user.id} firstTime={user.firstTime} needsKey={user.needsKey} />}
      {/* Go to… (Ctrl/Cmd+K): sessions, places and, in a session, its tools. */}
      <CommandPalette />
      {workspace ? <SessionNav /> : <PaletteButton compact />}
      {/* The room you're in, with its timer (and its voice, if you're talking). */}
      <RoomStatus />
      <div className="flex shrink-0 items-center gap-2 border-l border-line pl-2.5">
        <NotificationBell userId={user.id} />
        <AccountMenu name={user.name} email={user.email} owner={user.owner} keyLast4={user.keyLast4} />
      </div>
    </div>
  );
}
