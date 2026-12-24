import type { Metadata } from "next";
import Link from "next/link";
import { Bullets } from "@/components/legal/LegalPage";
import { SiteFooter, SiteNav } from "@/components/site/SiteNav";
import { buttonClass, Eyebrow, ghostButtonClass } from "@/components/ui";
import { billingReady } from "@/lib/billing/config";
import { PASS_DAYS, PRICES } from "@/lib/plans";

export const metadata: Metadata = {
  title: "Pricing — Confu",
  description: `Every feature is free with your own AI. Confu Pro is ${PRICES.pro.usd} or ${PRICES.pro.inr} a month, and an Exam Pass is ${PRICES.pass.usd} or ${PRICES.pass.inr} once.`,
  alternates: { canonical: "/pricing" },
};

// The buy buttons lead somewhere only where Dodo Payments is set up.
const ON_SALE = billingReady();

const PLANS = [
  {
    name: "Free",
    price: "$0 / ₹0",
    terms: "No card needed.",
    includes: [
      "Every study, exam prep and paper-reading feature",
      "A tutor that runs in your browser, on a computer with a suitable graphics card",
      "Or bring your own: a Groq key, Ollama, or Claude, ChatGPT, Gemini or Grok on your computer",
    ],
    cta: { href: "/signup", label: "Start free" },
  },
  {
    name: "Confu Pro",
    price: `${PRICES.pro.usd}/month (USD) or ${PRICES.pro.inr}/month (INR)`,
    terms: "Billed monthly, renews automatically until canceled. Access starts immediately after payment.",
    includes: ["Everything in Free", "The tutor, plans and practice run on Confu's AI", "No API key, download or setup"],
    cta: { href: "/settings#plan", label: "Get Confu Pro" },
  },
  {
    name: "Exam Pass",
    price: `${PRICES.pass.usd} (USD) or ${PRICES.pass.inr} (INR)`,
    terms: "One-time payment, does not auto-renew. Access starts immediately after payment.",
    includes: [`Everything in Confu Pro for ${PASS_DAYS} days`, "Goes back to Free by itself when it ends"],
    cta: { href: "/settings#plan", label: "Get an Exam Pass" },
  },
];

export default function PricingPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-paper">
      <SiteNav />
      <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-12 sm:px-6">
        <Eyebrow>Pricing</Eyebrow>
        <h1 className="mt-1 font-serif text-4xl tracking-tight sm:text-5xl">Confu Pricing</h1>
        <p className="mt-4 max-w-2xl leading-relaxed text-muted">
          Prices include applicable taxes. Payments are processed securely by Dodo Payments (our merchant of record).
        </p>
        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {PLANS.map((p, i) => (
            <article key={p.name} className="flex flex-col rounded-2xl border border-ink bg-panel p-6">
              <h2 className="font-serif text-2xl">{p.name}</h2>
              <p className="mt-2 font-medium">{p.price}</p>
              <p className="mt-2 text-sm leading-relaxed text-muted">{p.terms}</p>
              <div className="mt-5 mb-6 text-sm leading-relaxed">
                <Bullets items={p.includes} />
              </div>
              <div className="mt-auto">
                {i === 0 || ON_SALE ? (
                  <Link href={p.cta.href} className={`${i === 1 ? buttonClass : ghostButtonClass} w-full justify-center`}>
                    {p.cta.label}
                  </Link>
                ) : (
                  <p className="text-sm text-muted">On sale soon.</p>
                )}
              </div>
            </article>
          ))}
        </div>
        <p className="mt-8 max-w-2xl text-sm leading-relaxed text-muted">
          Cancel Confu Pro any time and keep it to the end of the period you paid for. Purchases are non-refundable except where
          the law requires it. See the{" "}
          <Link href="/refund" className="text-ink underline underline-offset-4">
            Refund and Cancellation Policy
          </Link>
          , or{" "}
          <Link href="/contact" className="text-ink underline underline-offset-4">
            contact us
          </Link>
          .
        </p>
      </main>
      <SiteFooter />
    </div>
  );
}
