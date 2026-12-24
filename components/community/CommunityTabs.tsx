"use client";

import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { useFriendNotices } from "@/components/friends/FriendsLink";
import { SectionTabs } from "@/components/SectionTabs";

const tabs = (waiting: number) => [
  { href: "/threads", label: "Threads", hint: "Ask and answer questions" },
  { href: "/spaces", label: "Spaces", hint: "Subjects, classes and groups" },
  { href: "/rooms", label: "Study rooms", hint: "A shared focus timer" },
  { href: "/friends", label: "Friends", hint: "People you study with", waiting },
];

// The tabs read the URL to mark where you are, so they stream in after the
// page; until then they show unmarked.
export function CommunityTabs() {
  return (
    <Suspense fallback={<SectionTabs label="Community" tabs={tabs(0)} current={null} />}>
      <LiveTabs />
    </Suspense>
  );
}

function LiveTabs() {
  return <SectionTabs label="Community" tabs={tabs(useFriendNotices())} current={usePathname()} />;
}
