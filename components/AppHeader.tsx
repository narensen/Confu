import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Logo } from "@/components/Logo";
import { PrimaryNav } from "@/components/PrimaryNav";
import { UserBar } from "@/components/UserBar";
import { getBarUser } from "@/lib/bar-user";
import { getUser } from "@/lib/dal";

async function UserMenu({ workspace }: { workspace: boolean }) {
  const user = await getBarUser();
  return user && <UserBar user={user} workspace={workspace} />;
}

// The main places, for signed-in people only.
async function MainNav() {
  return (await getUser()) ? <PrimaryNav /> : null;
}

// Logo, the app's places (or, in a session, its title), then Go to…
// (Ctrl/Cmd+K), the room you're in, notifications and your account. In a
// session the places give way to the title; the logo, with a back chevron,
// returns to the library, and Go to… reaches everything else.
export function AppHeader({ children }: { children?: ReactNode }) {
  const workspace = Boolean(children);
  return (
    // Its own layer above the page, so the account dropdown is never painted over.
    <header className="glass-bar sticky top-0 z-40 flex h-14 shrink-0 items-center gap-3 border-b border-ink px-3 sm:px-5">
      {/* In a session the logo is also the way back: a chevron says so. */}
      <Link
        href="/dashboard"
        className="group flex shrink-0 items-center gap-1 transition hover:opacity-70"
        aria-label={workspace ? "Back to your library" : "Confu, your library"}
        title={workspace ? "Back to your library" : undefined}
      >
        {workspace && (
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="-ml-1 text-muted transition-transform group-hover:-translate-x-0.5 sm:size-3.5">
            <path d="m15 18-6-6 6-6" />
          </svg>
        )}
        {/* On a phone a session needs the width for its title: the chevron alone leads back. */}
        <span className={workspace ? "hidden sm:inline" : undefined}>
          <Logo />
        </span>
      </Link>
      {workspace ? (
        <div className="flex min-w-0 flex-1 items-center gap-2 border-l border-line pl-3">{children}</div>
      ) : (
        <div className="flex min-w-0 flex-1 items-center pl-2">
          <Suspense fallback={null}>
            <MainNav />
          </Suspense>
        </div>
      )}
      <Suspense fallback={<div className="skeleton h-8 w-24 rounded-full" />}>
        <UserMenu workspace={workspace} />
      </Suspense>
    </header>
  );
}
