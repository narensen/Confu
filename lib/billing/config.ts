import "server-only";
import { headers } from "next/headers";
import type { Currency, PlanId } from "@/lib/plans";

// Dodo Payments, switched on by its env vars. Unset, nothing about buying Pro
// shows anywhere and the billing routes answer 404.

const PRODUCTS: Record<PlanId, Record<Currency, string>> = {
  pro: { USD: "DODO_PRODUCT_PRO_USD", INR: "DODO_PRODUCT_PRO_INR" },
  pass: { USD: "DODO_PRODUCT_PASS_USD", INR: "DODO_PRODUCT_PASS_INR" },
};

export const productId = (plan: PlanId, currency: Currency) => process.env[PRODUCTS[plan][currency]]?.trim() || null;

// The webhook can be checked and written down (it needs the service role key).
export const webhookReady = () => Boolean(process.env.DODO_PAYMENTS_WEBHOOK_KEY && process.env.SUPABASE_SERVICE_ROLE_KEY);

// Everything needed to sell Pro and deliver it: a payment nobody can record,
// or a plan with no keys behind it, must never be on offer.
export function billingReady(): boolean {
  const all = (["pro", "pass"] as const).every((p) => productId(p, "USD") && productId(p, "INR"));
  return Boolean(process.env.DODO_PAYMENTS_API_KEY && webhookReady() && all && (process.env.GROQ_API_KEYS || process.env.GROQ_API_KEY));
}

// Visitors in India pay in rupees, where UPI works; everyone else in dollars.
export async function visitorCurrency(): Promise<Currency> {
  return (await headers()).get("x-vercel-ip-country") === "IN" ? "INR" : "USD";
}

// What to offer this visitor, or null when Pro isn't on sale here.
export async function billingOffer(): Promise<Currency | null> {
  return billingReady() ? visitorCurrency() : null;
}
