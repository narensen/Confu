import type { ReactNode } from "react";
import { SiteFooter, SiteNav } from "@/components/site/SiteNav";

// Discover: templates, study packs and roadmaps. The bar lives here rather
// than in each page, so it stays put as you move between them.
export default function DiscoverLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <SiteNav />
      {children}
      <SiteFooter />
    </div>
  );
}
