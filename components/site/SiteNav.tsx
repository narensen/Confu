import Link from "next/link";
import { Suspense } from "react";
import { Logo } from "@/components/Logo";
import { ghostButtonClass, ButtonLink } from "@/components/ui";
import { getBarUser } from "@/lib/bar-user";
import { getUser } from "@/lib/dal";
import { SITE } from "@/lib/site";
import { MemberBar, MemberTabs } from "./MemberBar";
import { MobileMenu } from "./MobileMenu";

// The one top bar for every public page, the landing page included: logo,
// a few links (in a menu on a phone), and sign-in or "Home".
const FOOTER_LINKS = [
  { href: "/demo", label: "Demo" },
  { href: "/templates", label: "Templates" },
  { href: "/packs", label: "Study packs" },
  { href: "/roadmaps", label: "Roadmaps" },
  { href: "/changelog", label: "What's new" },
  { href: SITE.repo, label: "GitHub" },
  { href: "/pricing", label: "Pricing" },
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/refund", label: "Refund Policy" },
  { href: "/contact", label: "Contact" },
];

type NavLink = { href: string; label: string };

// Few enough to read at a glance: Discover holds templates, packs and roadmaps.
const NAV: NavLink[] = [
  { href: "/demo", label: "Demo" },
  { href: "/templates", label: "Discover" },
  { href: "/changelog", label: "What's new" },
  { href: SITE.repo, label: "GitHub" },
];

// Signed in, every page but the landing page shows the app's own bar (and its
// tab bar on phones), so browsing templates doesn't mean leaving the app.
export function SiteNav({ landing = false }: { landing?: boolean }) {
  return (
    <>
      <nav aria-label="Confu" className="glass-bar sticky top-0 z-40 border-b border-ink">
        <div className="site-bar relative mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:px-6">
          {/* Who's signed in arrives after the static page. */}
          <Suspense fallback={<GuestBar pending />}>
            <Bar landing={landing} />
          </Suspense>
        </div>
      </nav>
      {!landing && (
        <Suspense fallback={null}>
          <Tabs />
        </Suspense>
      )}
    </>
  );
}

async function Bar({ landing }: { landing: boolean }) {
  if (landing) return <GuestBar signedIn={Boolean(await getUser())} />;
  const user = await getBarUser();
  if (!user) return <GuestBar />;
  return (
    <>
      <Link href="/dashboard" className="shrink-0 transition hover:opacity-70" aria-label="Confu, your library">
        <Logo />
      </Link>
      <MemberBar user={user} />
    </>
  );
}

async function Tabs() {
  return (await getUser()) ? <MemberTabs /> : null;
}

function GuestBar({ signedIn = false, pending = false }: { signedIn?: boolean; pending?: boolean }) {
  return (
    <>
      <Link href="/" className="shrink-0 transition hover:opacity-70" aria-label="Confu, home">
        <Logo />
      </Link>
      {/* While it's pending, hidden from people who look signed in (globals.css). */}
      <div data-guest-pending={pending || undefined} className="hidden flex-1 items-center justify-center gap-6 text-sm text-muted md:flex">
        {NAV.map((l) => (
          <Link key={l.href} href={l.href} className="transition hover:text-ink">
            {l.label}
          </Link>
        ))}
      </div>
      {pending ? (
        <div className="ml-auto h-9 w-44" />
      ) : (
        <div className="animate-fade ml-auto flex items-center gap-2">
          {signedIn ? (
            <ButtonLink href="/dashboard">Home</ButtonLink>
          ) : (
            <>
              <Link href="/login" className={`${ghostButtonClass} hidden sm:inline-flex`}>
                Sign in
              </Link>
              <ButtonLink href="/signup">Get started</ButtonLink>
            </>
          )}
          <MobileMenu links={NAV} signedIn={signedIn} />
        </div>
      )}
    </>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-ink bg-panel">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-6 text-sm text-muted">
        <div className="flex items-center gap-4">
          <Logo />
          <span className="hidden sm:inline">Free and open source. A study aid: AI can make mistakes, so check important facts.</span>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {FOOTER_LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="hover:text-ink">
              {l.label}
            </Link>
          ))}
        </div>
      </div>
    </footer>
  );
}
