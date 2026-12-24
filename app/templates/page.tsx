import type { Metadata } from "next";
import { SiteFooter, SiteNav } from "@/components/site/SiteNav";
import { TemplateGrid } from "./TemplateGrid";
import { Eyebrow } from "@/components/ui";
import { CATEGORIES, TEMPLATES } from "@/lib/templates";

export const metadata: Metadata = {
  title: "Goal templates — Confu",
  description: "Ready-made learning goals for every major, with free lectures, papers and readings: physiology, clinical trials, landmark cases, microeconomics, organic chemistry, moral philosophy, machine learning and more.",
};

export default function TemplatesPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <SiteNav />
      <main className="flex-1">
        <section className="border-b border-ink">
          <div className="mx-auto max-w-6xl px-6 pt-16 pb-12">
            <Eyebrow>Goal templates</Eyebrow>
            <h1 className="mt-3 max-w-3xl font-serif text-5xl leading-[1.05] tracking-tight">Pick a goal. The sources are already found.</h1>
            <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">
              Each template comes with free, hand-picked lectures, readings and papers. Start one and Confu brings them into a session and
              builds a plan around your level, deadline and hours.
            </p>
          </div>
        </section>
        <section>
          <div className="mx-auto max-w-6xl px-6 py-12">
            <TemplateGrid categories={CATEGORIES} templates={TEMPLATES.map(({ slug, category, title, tagline, tags, sources, weeks, level, kind }) => ({ slug, category, title, tagline, tags, sources: sources.length, weeks, level, kind }))} />
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
