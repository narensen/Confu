import { createPortal } from "@/lib/billing/dodo";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";

// Dodo's own page for a customer's invoices, card and cancelling.
export async function POST() {
  if (!process.env.DODO_PAYMENTS_API_KEY) return Response.json({ error: "Not found" }, { status: 404 });
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) return Response.json({ error: "Sign in first" }, { status: 401 });

  const { data } = await supabase.from("profiles").select("dodo_customer_id").eq("id", auth.claims.sub).maybeSingle();
  const customerId = (data as { dodo_customer_id?: string | null } | null)?.dodo_customer_id;
  if (!customerId) return Response.json({ error: "You haven't bought anything yet." }, { status: 404 });
  try {
    return Response.json({ url: await createPortal(customerId) });
  } catch (err) {
    logError("Couldn't open the billing portal", err);
    return Response.json({ error: "Couldn't open billing. Try again in a minute." }, { status: 502 });
  }
}
