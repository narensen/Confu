"use client";

import dynamic from "next/dynamic";
import type { BarUser } from "@/lib/bar-user";

// The app's bar on a public page, for someone who's signed in. Its pieces are
// separate downloads, so visitors without an account never fetch them.
const PrimaryNav = dynamic(() => import("@/components/PrimaryNav").then((m) => m.PrimaryNav));
const MobileTabBar = dynamic(() => import("@/components/PrimaryNav").then((m) => m.MobileTabBar));
const UserBar = dynamic(() => import("@/components/UserBar").then((m) => m.UserBar));

export function MemberBar({ user }: { user: BarUser }) {
  return (
    <>
      <div data-member-bar className="flex min-w-0 flex-1 items-center pl-2">
        <PrimaryNav />
      </div>
      <UserBar user={user} welcome={false} />
    </>
  );
}

export function MemberTabs() {
  return <MobileTabBar />;
}
