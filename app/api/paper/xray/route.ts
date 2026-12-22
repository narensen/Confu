import { after } from "next/server";
import { z } from "zod";
import { groqErrorResponse, resolveGroq } from "@/lib/ai-access";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";
import { generatePaperXRay } from "@/lib/tutor/paper-ai";
import type { PaperXRay } from "@/lib/paper";

export const maxDuration = 60;

const Body = z.object({
  documentId: z.uuid(),
  refresh: z.boolean().optional(),
});

// Generate (or return cached) Paper X-Ray: core bet TL;DR, semantic reading
// map, notation cheat sheet, and sharp peer-review questions.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const { documentId, refresh = false } = parsed.data;

  const { data: doc } = await supabase.from("documents").select("session_id, meta").eq("id", documentId).maybeSingle();
  if (!doc) return Response.json({ error: "Paper not found" }, { status: 404 });

  const cached = ((doc.meta ?? {}) as { xray?: PaperXRay | null }).xray;
  if (!refresh && cached?.tldr) return Response.json({ xray: cached, cached: true });

  const access = await resolveGroq(supabase, userId, doc.session_id, "xray");
  if ("error" in access) return access.error;
  after(() => access.meter.flush());

  try {
    const xray = await generatePaperXRay(supabase, access.groq, documentId);
    return Response.json({ xray, cached: false });
  } catch (err) {
    if ((err as { status?: number })?.status) return groqErrorResponse(err, "Couldn't X-Ray this paper. Try again.");
    logError("paper xray failed", err);
    return Response.json({ error: "Couldn't X-Ray this paper. Try again." }, { status: 502 });
  }
}
