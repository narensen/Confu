import type { ReactNode } from "react";
import { SiteFooter, SiteNav } from "@/components/site/SiteNav";
import { eyebrowClass, Eyebrow } from "@/components/ui";
import { SITE } from "@/lib/site";

export function LegalPage({
  eyebrow,
  title,
  summary,
  updated,
  email = SITE.contactEmail,
  children,
}: {
  eyebrow: string;
  title: string;
  summary?: ReactNode;
  updated?: string;
  email?: string | null; // for questions at the foot; null leaves the line out
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <SiteNav />
      <main className="mx-auto w-full max-w-2xl flex-1 px-5 py-12">
        <p className={`${eyebrowClass} animate-enter`}>{eyebrow}</p>
        <h1 className="animate-enter mt-1 font-serif text-4xl tracking-tight">{title}</h1>
        {updated && <p className="mt-2 font-mono text-xs text-muted">Last updated: {updated}</p>}
        {summary && (
          <div className="animate-enter mt-8 rounded-xl border border-ink bg-panel p-5 shadow-hard-sm">
            <Eyebrow>In short</Eyebrow>
            <div className="mt-2 text-sm leading-relaxed">{summary}</div>
          </div>
        )}
        <div className="legal mt-10 space-y-8 text-[0.94rem] leading-relaxed">{children}</div>
        {email && (
          <p className="mt-12 border-t border-line pt-6 text-sm text-muted">
            Questions? Email{" "}
            <a href={`mailto:${email}`} className="text-ink underline underline-offset-4">
              {email}
            </a>
            .
          </p>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}

export function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6">
      <h2 className="font-serif text-2xl">{title}</h2>
      <div className="mt-3 space-y-3 text-ink/85">{children}</div>
    </section>
  );
}

export function Bullets({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-2">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3">
          <span className="mt-[0.6em] size-1.5 shrink-0 bg-ink" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}
