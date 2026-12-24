import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Newsreader } from "next/font/google";
import "katex/dist/katex.min.css";
import { Suspense } from "react";
import "./globals.css";
import { SITE } from "@/lib/site";
import { AppShell } from "@/components/AppShell";
import { DialogHost } from "@/components/dialogs";
import { FeedbackHost } from "@/components/Feedback";
import { Telemetry } from "@/components/Telemetry";
import { HEAD_SCRIPT } from "@/lib/head-script";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

const newsreader = Newsreader({
  variable: "--font-newsreader",
  subsets: ["latin"],
  display: "swap",
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f5f1" },
    { media: "(prefers-color-scheme: dark)", color: "#10100f" },
  ],
};

const SUPABASE_ORIGIN = (() => {
  try {
    return process.env.NEXT_PUBLIC_SUPABASE_URL ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin : null;
  } catch {
    return null;
  }
})();

export const metadata: Metadata = {
  // Absolute links for social preview images (packs, templates, Wrapped).
  metadataBase: new URL(SITE.url),
  title: "Confu — learn anything, deeply",
  description: "Set a goal, bring your files and lectures, and learn with a tutor that remembers your progress.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: browser extensions add attributes to <html>.
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} ${newsreader.variable} h-full antialiased`}
    >
      <head>
        {SUPABASE_ORIGIN && <link rel="preconnect" href={SUPABASE_ORIGIN} crossOrigin="anonymous" />}
        {/* The chosen theme and motion, before first paint (lib/head-script.ts). */}
        <script dangerouslySetInnerHTML={{ __html: HEAD_SCRIPT }} />
      </head>
      <body className="flex min-h-full flex-col">
        {children}
        <DialogHost />
        <FeedbackHost />
        <AppShell />
        <Suspense fallback={null}>
          <Telemetry />
        </Suspense>
      </body>
    </html>
  );
}
