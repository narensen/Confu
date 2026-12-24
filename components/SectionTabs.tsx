import Link from "next/link";

// The parts of one place (Community, Discover) as tabs along the top of each:
// one entry in the nav instead of several.
export type SectionTab = { href: string; label: string; hint: string; waiting?: number };

export function SectionTabs({ label, tabs, current }: { label: string; tabs: SectionTab[]; current: string | null }) {
  return (
    <nav aria-label={label} className="-mx-4 mb-8 overflow-x-auto border-b border-ink/15 px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
      <ul className="flex gap-1">
        {tabs.map((t) => {
          const here = Boolean(current?.startsWith(t.href));
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                title={t.hint}
                aria-current={here ? "page" : undefined}
                className={`relative -mb-px flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm whitespace-nowrap transition-colors ${
                  here ? "border-stroke font-medium text-ink" : "border-transparent text-muted hover:text-ink"
                }`}
              >
                {t.label}
                {Boolean(t.waiting) && (
                  <span className="inline-flex min-w-4 items-center justify-center rounded-full bg-brand px-1 font-mono text-xs leading-4 font-medium text-ink">
                    {t.waiting! > 9 ? "9+" : t.waiting}
                    <span className="sr-only"> waiting</span>
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
