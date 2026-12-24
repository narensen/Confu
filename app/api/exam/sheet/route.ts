import { after } from "next/server";
import { z } from "zod";
import { groqErrorResponse, resolveGroq } from "@/lib/ai-access";
import type { ExamSheet } from "@/lib/exam";
import { logError } from "@/lib/log";
import { createClient } from "@/lib/supabase/server";
import { generateExamSheet } from "@/lib/tutor/exam-ai";

export const maxDuration = 60;

const Body = z.object({
  documentId: z.uuid(),
  refresh: z.boolean().optional(),
});

// Generate (or return cached) High-Yield Exam Cram Sheet: key examinable
// topics, active-recall formulas/definitions, and classic examiner traps.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const { documentId, refresh = false } = parsed.data;

  const { data: doc } = await supabase.from("documents").select("session_id, meta").eq("id", documentId).maybeSingle();
  if (!doc) return Response.json({ error: "Document not found" }, { status: 404 });

  const cached = ((doc.meta ?? {}) as { exam_sheet?: ExamSheet | null }).exam_sheet;
  if (!refresh && cached?.summary) return Response.json({ sheet: cached, cached: true });

  const access = await resolveGroq(supabase, userId, doc.session_id, "sheet");
  if ("error" in access) return access.error;
  after(() => access.meter.flush());

  try {
    const sheet = await generateExamSheet(supabase, access.groq, documentId);
    return Response.json({ sheet, cached: false });
  } catch (err) {
    if ((err as { status?: number })?.status) return groqErrorResponse(err, "Couldn't build the cram sheet. Try again.");
    logError("exam cram sheet failed", err);
    return Response.json({ error: err instanceof Error ? err.message : "Couldn't build the cram sheet. Try again." }, { status: 502 });
  }
}
