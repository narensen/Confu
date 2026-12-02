import { after } from "next/server";
import { z } from "zod";
import { groqErrorResponse, resolveGroq } from "@/lib/ai-access";
import { MODELS, modelBudget, stripReasoning } from "@/lib/groq";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 30;

const Body = z.object({
  sessionId: z.uuid(),
  term: z.string().trim().min(1).max(160),
  context: z.string().max(600).optional(),
});

// Lightweight inline definition lookup for terms selected inside a tutor answer.
// Grounded in the session's PDFs when matching pages exist, without interrupting the main chat.
export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  const { sessionId, term, context } = parsed.data;

  const { data: session } = await supabase.from("study_sessions").select("id, title").eq("id", sessionId).maybeSingle();
  if (!session) return Response.json({ error: "Not found" }, { status: 404 });

  const access = await resolveGroq(supabase, userId, sessionId, "chat");
  if ("error" in access) return access.error;

  const { data: hits } = await supabase
    .rpc("search_session_pages", { p_session_id: sessionId, p_query: term.slice(0, 160), p_limit: 2 })
    .then((r) => r, () => ({ data: [] as { page_number: number; content: string }[] }));

  const snippets = ((hits ?? []) as { page_number: number; content: string }[])
    .map((h) => `[p. ${h.page_number}] ${h.content.replace(/\s+/g, " ").trim().slice(0, 500)}`)
    .join("\n\n");

  try {
    const res = await access.groq.chat.completions.create({
      model: MODELS.fast,
      temperature: 0.2,
      ...modelBudget(MODELS.fast, 260),
      messages: [
        {
          role: "system",
          content: `You give crisp, student-friendly inline definitions for a study session called "${session.title}". Reply in 2–3 short sentences max (under 70 words): first plain-English intuition, then how it connects to this topic. Use $…$ for math if needed. No headings, no filler.`,
        },
        {
          role: "user",
          content: [
            `Define: "${term}"`,
            context ? `Surrounding sentence: "${context.slice(0, 500)}"` : "",
            snippets ? `Relevant notes from the student's PDFs:\n${snippets}` : "",
          ]
            .filter(Boolean)
            .join("\n\n"),
        },
      ],
    });
    after(() => access.meter.flush());
    const definition = stripReasoning(res.choices[0]?.message?.content ?? "").trim();
    if (!definition) return Response.json({ error: "No definition returned." }, { status: 502 });
    return Response.json({ definition, grounded: Boolean(snippets) });
  } catch (err) {
    after(() => access.meter.flush());
    return groqErrorResponse(err, "Couldn't define that term right now.");
  }
}
