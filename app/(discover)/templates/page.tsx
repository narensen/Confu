import type { Metadata } from "next";
import { DiscoverPage } from "@/components/site/DiscoverPage";
import { TemplateGrid } from "./TemplateGrid";
import { CATEGORIES, TEMPLATES } from "@/lib/templates";

export const metadata: Metadata = {
  title: "Goal templates — Confu",
  description: "Ready-made learning goals for every major, with free lectures, papers and readings: physiology, clinical trials, landmark cases, microeconomics, organic chemistry, moral philosophy, machine learning and more.",
};

export default function TemplatesPage() {
  return (
    <DiscoverPage
      current="/templates"
      eyebrow="Goal templates"
      title="Pick a goal. The sources are already found."
      intro={
        <p>
          Each template comes with free, hand-picked lectures, readings and papers. Start one and Confu brings them into a session and builds a plan around
          your level, deadline and hours.
        </p>
      }
    >
      <div className="mt-8">
        <TemplateGrid categories={CATEGORIES} templates={TEMPLATES.map(({ slug, category, title, tagline, tags, sources, weeks, level, kind }) => ({ slug, category, title, tagline, tags, sources: sources.length, weeks, level, kind }))} />
      </div>
    </DiscoverPage>
  );
}
