import type { ReactNode } from "react";
import { SectionTabs } from "@/components/SectionTabs";
import { Eyebrow } from "@/components/ui";

const TABS = [
  { href: "/templates", label: "Templates", hint: "Goals with free sources, ready to go" },
  { href: "/packs", label: "Study packs", hint: "Sessions other people shared" },
  { href: "/roadmaps", label: "Roadmaps", hint: "Study plans shared as a path" },
];

// One of Discover's pages, laid out like the app's own, so it's one place
// whether or not you're signed in. (The bar is in app/(discover)/layout.tsx.)
export function DiscoverPage({ current, eyebrow, title, intro, children }: { current: "/templates" | "/packs" | "/roadmaps"; eyebrow: string; title: string; intro: ReactNode; children: ReactNode }) {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-4 pb-16 sm:px-6 sm:pt-6">
      <SectionTabs label="Discover" tabs={TABS} current={current} />
      <div className="animate-enter max-w-3xl">
        <Eyebrow>{eyebrow}</Eyebrow>
        <h1 className="mt-1 font-serif text-4xl tracking-tight sm:text-5xl">{title}</h1>
        <div className="mt-3 space-y-2 leading-relaxed text-muted">{intro}</div>
      </div>
      {children}
    </main>
  );
}
