"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "@/components/dialogs";
import { buttonClass, ghostButtonClass } from "@/components/ui";
import { PASS_DAYS, priceOf, type Currency, type PlanId } from "@/lib/plans";
import { track } from "@/lib/telemetry";

async function go(path: string, body?: unknown) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const json = (await res.json().catch(() => null)) as { url?: string; error?: string } | null;
  if (!res.ok || !json?.url) throw new Error(json?.error ?? "Couldn't reach the payment page. Try again.");
  window.location.assign(json.url);
}

// Both ways to buy Pro. Paying happens on Dodo's page, not here.
export function UpgradeButtons({ currency: detected, stacked = false }: { currency: Currency; stacked?: boolean }) {
  const [currency, setCurrency] = useState(detected);
  const [busy, setBusy] = useState<PlanId | null>(null);
  const buy = async (plan: PlanId) => {
    setBusy(plan);
    track("billing.checkout", { plan, currency });
    try {
      await go("/api/billing/checkout", { plan, currency });
    } catch (err) {
      toast(err instanceof Error ? err.message : "Couldn't open the checkout.", "error");
      setBusy(null);
    }
  };
  return (
    <div>
      <div className={`flex gap-2 ${stacked ? "flex-col" : "flex-wrap"}`}>
        <button type="button" disabled={busy !== null} onClick={() => void buy("pro")} className={`${buttonClass} justify-center disabled:opacity-60`}>
          {busy === "pro" ? "Opening checkout…" : `Pro · ${priceOf("pro", currency)} a month`}
        </button>
        <button type="button" disabled={busy !== null} onClick={() => void buy("pass")} className={`${ghostButtonClass} justify-center disabled:opacity-60`}>
          {busy === "pass" ? "Opening checkout…" : `${PASS_DAYS}-day Exam Pass · ${priceOf("pass", currency)} once`}
        </button>
      </div>
      <p className="mt-2 text-xs text-muted">
        {currency === "INR" ? "Pay with UPI or a card. " : ""}
        <button type="button" onClick={() => setCurrency(currency === "INR" ? "USD" : "INR")} className="underline underline-offset-2 hover:text-ink">
          {currency === "INR" ? "Pay in dollars instead" : "In India? Pay in rupees with UPI"}
        </button>
      </p>
      <p className="mt-1 text-xs text-muted">
        No refunds, except where the law requires it.{" "}
        <Link href="/refund" target="_blank" className="underline underline-offset-2 hover:text-ink">
          Refund policy
        </Link>
      </p>
    </div>
  );
}

export function ManageBilling() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await go("/api/billing/portal");
        } catch (err) {
          toast(err instanceof Error ? err.message : "Couldn't open billing.", "error");
          setBusy(false);
        }
      }}
      className={`${ghostButtonClass} py-1 text-xs disabled:opacity-60`}
    >
      {busy ? "Opening…" : "Invoices, card or cancel"}
    </button>
  );
}
