import { z } from "zod";
import { getRole } from "@/lib/ai-access";
import { billingReady, visitorCurrency } from "@/lib/billing/config";
import { createCheckout } from "@/lib/billing/dodo";
import { logError } from "@/lib/log";
import { isHosted } from "@/lib/plans";
import { createClient } from "@/lib/supabase/server";

const Body = z.object({ plan: z.enum(["pro", "pass"]), currency: z.enum(["USD", "INR"]).optional() });

// Start a purchase: answers with the Dodo checkout page to send the student to.
// Nothing is granted here; the webhook does that once the money has arrived.
export async function POST(request: Request) {
  if (!billingReady()) return Response.json({ error: "Not found" }, { status: 404 });
  const body = Body.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Pick a plan" }, { status: 400 });

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  const email = auth?.claims?.email as string | undefined;
  if (!userId || !email) return Response.json({ error: "Sign in first" }, { status: 401 });

  const { data: profile, error } = await supabase.from("profiles").select("role, full_name, dodo_customer_id").eq("id", userId).maybeSingle();
  // Without migration 0042 a payment couldn't be recorded, so don't take one.
  if (error) {
    logError("Billing columns are missing (migration 0042)", error);
    return Response.json({ error: "Payments aren't ready yet. Try again later." }, { status: 503 });
  }
  if (profile?.role === "pro" || (body.data.plan === "pass" && isHosted(await getRole(supabase, userId)))) {
    return Response.json({ error: "You already have Pro." }, { status: 409 });
  }

  try {
    const url = await createCheckout({
      plan: body.data.plan,
      currency: body.data.currency ?? (await visitorCurrency()),
      userId,
      email,
      name: (profile?.full_name as string | null) ?? null,
      customerId: (profile?.dodo_customer_id as string | null) ?? null,
    });
    return Response.json({ url });
  } catch (err) {
    logError("Couldn't start a checkout", err);
    return Response.json({ error: "Couldn't open the checkout. Nothing was charged; try again in a minute." }, { status: 502 });
  }
}
