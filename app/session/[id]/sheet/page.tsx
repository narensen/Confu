import { notFound } from "next/navigation";
import { Suspense } from "react";
import { StudySheetClient } from "@/components/workspace/StudySheetClient";
import { requireUser } from "@/lib/dal";
import { sheetOf } from "@/lib/sheet";
import { createClient } from "@/lib/supabase/server";
import type { PlanTopic } from "@/lib/types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// One page for a topic, from the plan, pages already read, highlights, and saved answers.
// Interactive Cloze / Blur mode lets the sheet double as an active self-test drill.
export default function SheetPage({ params, searchParams }: PageProps<"/session/[id]/sheet">) {
  return (
    <Suspense fallback={<div className="skeleton m-8 h-80 rounded-xl" />}>
      <Sheet params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Sheet({ params, searchParams }: { params: PageProps<"/session/[id]/sheet">["params"]; searchParams: PageProps<"/session/[id]/sheet">["searchParams"] }) {
  const { id } = await params;
  const topicId = (await searchParams).topic;
  const wanted = typeof topicId === "string" ? topicId : null;
  if (!UUID.test(id) || !wanted || !UUID.test(wanted)) notFound();
  await requireUser();
  const supabase = await createClient();

  const { data: session } = await supabase.from("study_sessions").select("id, title").eq("id", id).maybeSingle();
  if (!session) notFound();
  const { data: topicRow } = await supabase.from("plan_topics").select("*").eq("id", wanted).maybeSingle();
  const topic = topicRow as PlanTopic | null;
  if (!topic) notFound();
  const { data: plan } = await supabase.from("study_plans").select("id, session_id").eq("id", topic.plan_id).maybeSingle();
  if (!plan || plan.session_id !== id) notFound();

  const from = topic.page_start;
  const to = topic.page_start && topic.page_end ? Math.min(topic.page_end, topic.page_start + 3) : null;

  const [pagesRes, hlRes, savedRes] = await Promise.all([
    topic.document_id && from && to
      ? supabase.from("document_pages").select("page_number, content").eq("document_id", topic.document_id).gte("page_number", from).lte("page_number", to)
      : Promise.resolve({ data: [] }),
    topic.document_id && from && topic.page_end
      ? supabase
          .from("highlights")
          .select("id, page_number, selected_text, color, note")
          .eq("document_id", topic.document_id)
          .eq("kind", "text")
          .gte("page_number", from)
          .lte("page_number", topic.page_end)
          .order("page_number")
          .limit(8)
      : Promise.resolve({ data: [] }),
    supabase
      .from("saved_answers")
      .select("id, question, answer, page_number, document_id")
      .eq("session_id", id)
      .order("created_at", { ascending: false })
      .limit(12),
  ]);

  const pages = (pagesRes.data ?? []) as { page_number: number; content: string }[];
  const highlights = ((hlRes.data ?? []) as { id: string; page_number: number; selected_text: string | null; color: string; note: string | null }[])
    .filter((h) => h.selected_text?.trim())
    .map((h) => ({ id: h.id, page: h.page_number, text: h.selected_text!.trim(), color: h.color, note: h.note }));
  const savedAnswers = ((savedRes.data ?? []) as { id: string; question: string | null; answer: string; page_number: number | null; document_id: string | null }[])
    .filter(
      (a) =>
        !topic.document_id ||
        !from ||
        !topic.page_end ||
        (a.document_id === topic.document_id && a.page_number !== null && a.page_number >= from && a.page_number <= topic.page_end),
    )
    .slice(0, 4)
    .map((a) => ({ id: a.id, question: a.question, answer: a.answer }));

  const sheet = sheetOf(topic, pages);
  const pagesLabel =
    topic.page_start == null ? "" : topic.page_start === topic.page_end ? `p. ${topic.page_start}` : `pp. ${topic.page_start}–${topic.page_end}`;

  return (
    <StudySheetClient
      sessionId={id}
      sessionTitle={session.title}
      topicTitle={topic.title}
      pagesLabel={pagesLabel}
      objectives={sheet.objectives}
      concepts={sheet.concepts}
      excerpts={sheet.excerpts}
      highlights={highlights}
      savedAnswers={savedAnswers}
    />
  );
}
