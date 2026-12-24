import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createClient as createAnon } from "@supabase/supabase-js";
import { DiscoverPage } from "@/components/site/DiscoverPage";
import { ButtonLink, eyebrowClass } from "@/components/ui";

export const metadata: Metadata = {
  title: "Study packs — Confu",
  description: "Study plans, sources and highlights shared by other learners. Copy one into your Confu library and make it yours.",
};

type Listed = { slug: string; kind: "study" | "paper" | "exam"; title: string; description: string; author_name: string | null; sources: number; topics: number; copies: number };

export default function PacksPage() {
  return (
    <DiscoverPage
      current="/packs"
      eyebrow="Study packs"
      title="Start from what worked for someone else."
      intro={
        <>
          <p>
            A pack is a study session someone shared: their sources, plan and highlights. Copy one and Confu fetches everything into your library, with a plan
            that starts today.
          </p>
          <p className="text-sm">
            Share your own from any session: the <span className="font-medium text-ink">Share</span> button next to its title.
          </p>
        </>
      }
    >
      <div className="mt-8">
        <Suspense fallback={<div className="grid gap-4 md:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-44 rounded-2xl" />)}</div>}>
          <Gallery />
        </Suspense>
      </div>
    </DiscoverPage>
  );
}

async function Gallery() {
  // This runs while the page is prerendered. createClient throws if the public
  // Supabase env is missing, and that fails the whole build.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const packs: Listed[] = [];
  if (url && key) {
    const anon = createAnon(url, key, { auth: { persistSession: false } });
    const { data } = await anon.rpc("public_packs", { p_limit: 60 });
    packs.push(...((data ?? []) as Listed[]));
  }
  if (!packs.length) {
    return (
      <div className="rounded-2xl border border-dashed border-ink/40 bg-panel px-6 py-12 text-center">
        <p className="font-serif text-2xl">The gallery is just getting started</p>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted">
          Be one of the first: open a session you&apos;re proud of, press Share, and list it here. Meanwhile, the templates are a great start.
        </p>
        <ButtonLink href="/templates" variant="ghost" className="mt-5">
          Browse templates
        </ButtonLink>
      </div>
    );
  }
  return (
    <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
      {packs.map((p) => (
        <li key={p.slug}>
          <Link href={`/p/${p.slug}`} className="group flex h-full flex-col rounded-2xl border border-ink bg-panel p-5 transition-[translate,box-shadow] duration-300 ease-fluid hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-hard">
            <span className={eyebrowClass}>{p.kind === "paper" ? "Paper pack" : p.kind === "exam" ? "Exam pack" : "Study pack"}</span>
            <span className="mt-2 line-clamp-2 font-serif text-xl leading-snug">{p.title}</span>
            {p.description && <span className="mt-2 line-clamp-3 text-sm text-muted">{p.description}</span>}
            <span className="mt-auto pt-4 font-mono text-xs text-muted">
              {p.sources} sources{p.topics ? ` · ${p.topics} topics` : ""} · {p.copies} copies{p.author_name ? ` · by ${p.author_name}` : ""}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
