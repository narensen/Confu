import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { PASS_DAYS, type Currency, type PlanId } from "@/lib/plans";
import { productId } from "@/lib/billing/config";
import { SITE } from "@/lib/site";

const base = () => (process.env.DODO_PAYMENTS_ENVIRONMENT === "live_mode" ? "https://live.dodopayments.com" : "https://test.dodopayments.com");

async function dodo<T>(method: "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${base()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.DODO_PAYMENTS_API_KEY}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Dodo Payments ${method} ${path.split("/")[1]}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return (await res.json().catch(() => ({}))) as T;
}

export function checkoutBody(input: { plan: PlanId; currency: Currency; userId: string; email: string; name: string | null; customerId: string | null }) {
  const india = input.currency === "INR";
  return {
    product_cart: [{ product_id: productId(input.plan, input.currency), quantity: 1 }],
    customer: input.customerId ? { customer_id: input.customerId } : { email: input.email, name: input.name || input.email.split("@")[0] },
    // UPI is only offered when the country is India, the currency is INR and
    // "upi_intent" is listed; "credit" and "debit" keep cards beside it.
    ...(india ? { billing_address: { country: "IN" }, billing_currency: "INR", allowed_payment_method_types: ["upi_intent", "credit", "debit"] } : { billing_currency: "USD" }),
    feature_flags: { allow_currency_selection: false },
    metadata: { user_id: input.userId, plan: input.plan },
    return_url: `${SITE.url}/settings?billing=done#plan`,
    cancel_url: `${SITE.url}/settings#plan`,
  };
}

export async function createCheckout(input: Parameters<typeof checkoutBody>[0]): Promise<string> {
  const { checkout_url } = await dodo<{ checkout_url?: string | null }>("POST", "/checkouts", checkoutBody(input));
  if (!checkout_url) throw new Error("Dodo Payments returned no checkout link");
  return checkout_url;
}

export async function createPortal(customerId: string): Promise<string> {
  const back = encodeURIComponent(`${SITE.url}/settings#plan`);
  const { link } = await dodo<{ link: string }>("POST", `/customers/${encodeURIComponent(customerId)}/customer-portal/session?return_url=${back}`);
  return link;
}

// Stop a subscription at once: the account it belongs to is being deleted.
export const cancelSubscription = (id: string) => dodo("PATCH", `/subscriptions/${encodeURIComponent(id)}`, { status: "cancelled" });

/* -------------------------------------------------------------- webhook */

const TOLERANCE_S = 5 * 60;

// Standard Webhooks: HMAC-SHA256 over "id.timestamp.body", base64, any "v1," entry.
export function verifyWebhook(headers: Headers, body: string, secret: string, now = Date.now()): boolean {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  if (!id || !timestamp || !signatures || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_S) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  if (!key.length) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`).digest();
  return signatures.split(" ").some((s) => {
    const [version, value] = s.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

export type BillingEvent = {
  type: string;
  timestamp: string;
  data: {
    metadata?: Record<string, unknown> | null;
    customer?: { customer_id?: string } | null;
    payment_id?: string | null;
    subscription_id?: string | null;
    next_billing_date?: string | null;
  };
};

export type BillingProfile = {
  role: string | null;
  pro_until: string | null;
  dodo_customer_id: string | null;
  dodo_subscription_id: string | null;
  dodo_event_at: string | null;
  dodo_payment_ids: string[] | null;
};

const STARTS = new Set(["subscription.active", "subscription.renewed", "subscription.reactivated", "subscription.unpaused"]);
const STOPS = new Set(["subscription.cancelled", "subscription.expired", "subscription.on_hold", "subscription.paused"]);
const later = (a: string | null, b: string | null) => (!a ? b : !b ? a : Date.parse(a) >= Date.parse(b) ? a : b);

// What an event changes on the profile, or null for nothing. Events can arrive
// twice and out of order, so each is checked against what's already recorded.
export function applyEvent(event: BillingEvent, p: BillingProfile, now = Date.now()): Partial<BillingProfile> | null {
  const { type, data } = event;
  const customer = data.customer?.customer_id ? { dodo_customer_id: data.customer.customer_id } : {};

  if (type === "payment.succeeded") {
    // Subscription payments are handled by the subscription's own events.
    if (data.subscription_id || data.metadata?.plan !== "pass" || !data.payment_id) return null;
    const paid = p.dodo_payment_ids ?? [];
    if (paid.includes(data.payment_id)) return null;
    // A second pass adds to the first instead of overlapping it.
    const from = Math.max(now, p.pro_until ? Date.parse(p.pro_until) : 0);
    return { ...customer, pro_until: new Date(from + PASS_DAYS * 86_400_000).toISOString(), dodo_payment_ids: [...paid, data.payment_id] };
  }

  const starts = STARTS.has(type);
  if (!(starts || STOPS.has(type)) || !data.subscription_id) return null;
  if (p.dodo_event_at && Date.parse(event.timestamp) < Date.parse(p.dodo_event_at)) return null;
  const stamp = { ...customer, dodo_event_at: event.timestamp };
  const role = (next: "pro" | null) => (p.role === "admin" ? {} : { role: next }); // the owner stays the owner

  if (starts) return { ...stamp, ...role("pro"), dodo_subscription_id: data.subscription_id };
  // An old subscription ending says nothing about the one they have now.
  if (p.dodo_subscription_id && p.dodo_subscription_id !== data.subscription_id) return null;
  // Cancelled keeps what's already paid for. On hold and expired mean the last
  // paid period is over.
  const paidUntil = type === "subscription.cancelled" && p.role === "pro" && data.next_billing_date && Date.parse(data.next_billing_date) > now ? data.next_billing_date : null;
  return {
    ...stamp,
    ...role(null),
    ...(paidUntil ? { pro_until: later(p.pro_until, paidUntil) } : {}),
    ...(type === "subscription.cancelled" || type === "subscription.expired" ? { dodo_subscription_id: null } : {}),
  };
}
