import { Suspense, type ReactNode } from "react";
import { AppHeader } from "@/components/AppHeader";
import { MobileTabBar } from "@/components/PrimaryNav";

// The signed-in app's frame: the bar on top and, on phones, the places as a
// tab bar along the bottom (room is left for it).
export function AppFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-paper pb-[calc(3.75rem+env(safe-area-inset-bottom))] md:pb-0">
      <AppHeader />
      {children}
      {/* It reads the URL to mark where you are, so it streams in after the page. */}
      <Suspense fallback={null}>
        <MobileTabBar />
      </Suspense>
    </div>
  );
}
