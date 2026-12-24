// Who runs on whose AI. Every feature is free; Pro only pays for the AI.
//   null     Free: the browser's own model, a tool on their computer, or their Groq key
//   'pro'    Pro, or inside a paid period: the server's GROQ_API_KEYS, up to
//            PRO_DAILY_TOKENS in a rolling 24 hours
//   'admin'  whoever runs this deployment: the same keys, no cap. Set by hand
//            in the database, never by the app.

export type Role = "admin" | "pro" | null;

export const isOwner = (role: Role) => role === "admin";
// Runs on the server's keys, so needs no key of their own.
export const isHosted = (role: Role) => role === "admin" || role === "pro";

// What Pro costs, where Dodo Payments is set up. Keep in step with the
// products in the Dodo dashboard: that's what is really charged.
export type PlanId = "pro" | "pass";
export type Currency = "USD" | "INR";
export const PASS_DAYS = 14;
export const PRICES: Record<PlanId, Record<"usd" | "inr", string>> = {
  pro: { usd: "$9", inr: "₹299" },
  pass: { usd: "$5", inr: "₹149" },
};
export const priceOf = (plan: PlanId, currency: Currency) => PRICES[plan][currency === "INR" ? "inr" : "usd"];
