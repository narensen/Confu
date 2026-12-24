import { webhookReady } from "@/lib/billing/config";
import { applyEvent, verifyWebhook, type BillingEvent, type BillingProfile } from "@/lib/billing/dodo";
import { logError } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const COLUMNS = "id, role, pro_until, dodo_customer_id, dodo_subscription_id, dodo_event_at, dodo_payment_ids";

// Dodo Payments tells us what was paid for. A failure answers 500, so Dodo
// sends the event again; applying one twice changes nothing.
export async function POST(request: Request) {
  const admin = webhookReady() ? adminClient() : null;
  if (!admin) return Response.json({ error: "Not found" }, { status: 404 });

  const body = await request.text(); // the signature covers the exact bytes
  if (!verifyWebhook(request.headers, body, process.env.DODO_PAYMENTS_WEBHOOK_KEY!)) {
    return Response.json({ error: "Bad signature" }, { status: 401 });
  }
  let event: BillingEvent;
  try {
    event = JSON.parse(body) as BillingEvent;
  } catch {
    return Response.json({ error: "Bad body" }, { status: 400 });
  }
  if (!event?.data || !/^(?:payment|subscription)\./.test(event.type ?? "")) return Response.json({ ok: true });

  // The account is in the metadata set at checkout; renewals can also be found
  // by the customer recorded the first time.
  const userId = String(event.data.metadata?.user_id ?? "");
  const customerId = event.data.customer?.customer_id;
  const query = admin.from("profiles").select(COLUMNS);
  const found = UUID.test(userId) ? await query.eq("id", userId).maybeSingle() : customerId ? await query.eq("dodo_customer_id", customerId).limit(1).maybeSingle() : null;
  if (found?.error) {
    logError("Billing webhook couldn't read the profile", found.error);
    return Response.json({ error: "Try again" }, { status: 500 });
  }
  const profile = found?.data as (BillingProfile & { id: string }) | null | undefined;
  // Not one of ours, or the account has since been deleted: nothing to retry.
  if (!profile) return Response.json({ ok: true });

  const change = applyEvent(event, profile);
  if (!change) return Response.json({ ok: true });
  let update = admin.from("profiles").update(change).eq("id", profile.id);
  // Two deliveries at once: only one of them may add the pass.
  if (change.dodo_payment_ids) update = update.not("dodo_payment_ids", "cs", `{${event.data.payment_id}}`);
  const { error } = await update;
  if (error) {
    logError("Billing webhook couldn't save", error);
    return Response.json({ error: "Try again" }, { status: 500 });
  }
  return Response.json({ ok: true });
}
