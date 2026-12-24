import { z } from "zod";
import { fetchPublicCalendar } from "@/lib/scholar";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 30;

const Body = z.object({ url: z.url().max(2000) });

// Fetch a student's school calendar for their browser to read (schools' sites
// don't allow that directly). Signed-in users only; public addresses only.
// The link is private to them, so it's never logged.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) return Response.json({ error: "Sign in first." }, { status: 401 });

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "That isn't a link." }, { status: 400 });
  try {
    const text = await fetchPublicCalendar(parsed.data.url);
    return new Response(text, { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } });
  } catch (err) {
    // Our own messages are plain sentences; a network failure's isn't.
    const message = err instanceof Error && !(err instanceof TypeError) && /^(The|That|Too|Only|Links|Unsupported) /.test(err.message) && !err.message.startsWith("The operation") ? err.message : "Couldn't open that calendar. Check the link, or save the calendar as a file and add that.";
    return Response.json({ error: message }, { status: 422 });
  }
}
