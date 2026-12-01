import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AppHeader } from "@/components/AppHeader";
import { SharePack } from "@/components/packs/SharePack";
import { SessionTitle } from "@/components/workspace/SessionTitle";
import { Workspace } from "@/components/workspace/Workspace";
import { getCurrentRole, requireUser } from "@/lib/dal";
import { getKeyInfo } from "@/lib/groq-keys";
import { isOwner } from "@/lib/plans";
import type { Attempt } from "@/lib/exam";
import type { PaperReview } from "@/lib/paper";
import { createClient } from "@/lib/supabase/server";
import {
  docLabel,
  EMPTY_MEMORY,
  type ChatMessage,
  type Highlight,
  type LearnerMemory,
  type PaperDocMeta,
  type PlanTopic,
  type SavedAnswer,
  type SessionDoc,
  type StudyPlan,
} from "@/lib/types";
import { listGroups } from "@/lib/groups";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const URL_TTL = 60 * 60 * 6;

export default function SessionPage({ params, searchParams }: PageProps<"/session/[id]">) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <Suspense fallback={<WorkspaceSkeleton />}>
        <SessionWorkspace params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function WorkspaceSkeleton() {
  return (
    <>
      <div className="h-14 shrink-0 border-b border-ink bg-panel" />
      <div className="flex min-h-0 flex-1">
        <div className="w-[40%] space-y-3 border-r border-ink bg-panel p-6">
          <div className="skeleton h-4 w-24 rounded" />
          <div className="skeleton h-8 w-64 rounded" />
          <div className="skeleton h-4 w-full rounded" />
        </div>
        <div className="flex flex-1 justify-center bg-viewer p-6">
          <div className="skeleton h-full w-full max-w-2xl border border-ink/20" />
        </div>
      </div>
    </>
  );
}

async function SessionWorkspace({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: PageProps<"/session/[id]">["searchParams"] }) {
  const { id } = await params;
  // ?doc=…: open that PDF (links from the literature map).
  const wanted = (await searchParams).doc;
  if (!UUID.test(id)) notFound();
  const user = await requireUser();
  const supabase = await createClient();

  const [role, keyInfo, session, docs, plan, memory, messages, saved, allGroups] = await Promise.all([
    getCurrentRole(),
    getKeyInfo(supabase, user.id, id),
    // "*": draft_goal only exists once migration 0024 has run.
    supabase.from("study_sessions").select("*").eq("id", id).maybeSingle(),
    supabase
      .from("documents")
      .select("id, title, storage_path, page_count, last_page, position, status, updated_at, source_url, meta")
      .eq("session_id", id)
      .order("position")
      .order("created_at"),
    supabase.from("study_plans").select("*").eq("session_id", id).maybeSingle(),
    supabase.from("learner_memory").select("*").eq("session_id", id).maybeSingle(),
    supabase
      .from("messages")
      .select("id, role, action, content, page_number, document_id, highlight_id, created_at")
      .eq("session_id", id)
      .neq("content", "") // a cleared chat keeps its rows, not its words
      .order("created_at", { ascending: false })
      .limit(60),
    // Answers kept from the tutor (migration 0041; none before it).
    supabase
      .from("saved_answers")
      .select("id, question, answer, page_number, document_id, created_at")
      .eq("session_id", id)
      .order("created_at", { ascending: false })
      .limit(100),
    listGroups(),
  ]);
  if (!session.data) notFound();

  const docRows = (docs.data ?? []) as {
    id: string;
    title: string;
    storage_path: string | null;
    source_url: string | null;
    meta: PaperDocMeta | null;
    page_count: number;
    last_page: number;
    position: number;
    status: string;
    updated_at: string;
  }[];
  // Docs pulled in via attached groups (single batched query, deduplicated against direct docs and other groups)
  const sessionGroups = allGroups.filter((g) => g.session_ids.includes(id));
  const seenDocIds = new Set(docRows.map((d) => d.id));
  type GroupDocRow = {
    id: string;
    title: string;
    storage_path: string | null;
    source_url: string | null;
    meta: PaperDocMeta | null;
    page_count: number;
    last_page: number;
    position: number;
    status: string;
    updated_at: string;
    from_group: boolean;
    group_id: string | null;
    group_name: string | null;
  };
  const groupDocRows: GroupDocRow[] = [];
  if (sessionGroups.length > 0) {
    const groupOrder = new Map(sessionGroups.map((g, idx) => [g.id, { idx, name: g.name }]));
    const { data: gDocs } = await supabase
      .from("document_group_docs")
      .select("group_id, position, documents(id, title, storage_path, page_count, last_page, status, updated_at, source_url, meta)")
      .in(
        "group_id",
        sessionGroups.map((g) => g.id),
      )
      .order("position")
      .order("added_at");

    const sorted = (gDocs ?? []).slice().sort((a, b) => {
      const ga = groupOrder.get(a.group_id)?.idx ?? 0;
      const gb = groupOrder.get(b.group_id)?.idx ?? 0;
      return ga - gb || a.position - b.position;
    });

    for (const gd of sorted) {
      const d = (gd as unknown as { group_id: string; position: number; documents: Omit<GroupDocRow, "from_group" | "group_id" | "group_name" | "position"> | null }).documents;
      if (!d || seenDocIds.has(d.id)) continue;
      seenDocIds.add(d.id);
      groupDocRows.push({
        ...d,
        position: gd.position,
        from_group: true,
        group_id: gd.group_id,
        group_name: groupOrder.get(gd.group_id)?.name ?? null,
      });
    }
  }

  const allDocRows: GroupDocRow[] = [
    ...docRows.map((d) => ({ ...d, from_group: false, group_id: null, group_name: null })),
    ...groupDocRows,
  ];
  const docIds = allDocRows.map((d) => d.id);

  const isExam = session.data.kind === "exam";
  const [topics, signed, highlights, reviews, attempts] = await Promise.all([
    plan.data
      ? supabase.from("plan_topics").select("*").eq("plan_id", plan.data.id).order("position")
      : Promise.resolve({ data: [] }),
    allDocRows.some((d) => d.storage_path)
      ? supabase.storage.from("documents").createSignedUrls(
          allDocRows.flatMap((d) => (d.storage_path ? [d.storage_path] : [])),
          URL_TTL,
        )
      : Promise.resolve({ data: [] }),
    docIds.length
      ? supabase.from("highlights").select("*").in("document_id", docIds).order("page_number").order("created_at")
      : Promise.resolve({ data: [] }),
    // Study sessions can hold papers too.
    !isExam ? supabase.from("paper_reviews").select("*").eq("session_id", id) : Promise.resolve({ data: [] }),
    isExam
      ? supabase.from("exam_attempts").select("topic, score, created_at").eq("session_id", id).order("created_at", { ascending: false }).limit(500)
      : Promise.resolve({ data: [] }),
  ]);

  const urls = new Map((signed.data ?? []).map((s) => [s.path, s.signedUrl]));
  const sessionDocs: SessionDoc[] = allDocRows
    // Keep papers without a PDF (added by arXiv ID / DOI); drop PDFs whose file is missing.
    .filter((d) => !d.storage_path || urls.get(d.storage_path))
    .map((d, i) => ({
      id: d.id,
      label: docLabel(i),
      title: d.title,
      pageCount: d.page_count,
      lastPage: d.last_page,
      position: d.position,
      url: d.storage_path ? (urls.get(d.storage_path) ?? "") : "",
      hasPdf: Boolean(d.storage_path),
      sourceUrl: d.source_url,
      meta: d.meta ?? {},
      fromGroup: d.from_group,
      groupId: d.group_id,
      groupName: d.group_name,
    }));

  // Reopen the PDF the student was reading most recently.
  const recent = [...allDocRows].sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
  const m = memory.data as LearnerMemory | null;

  return (
    <>
      <AppHeader>
        <SessionTitle sessionId={session.data.id} initialTitle={session.data.title} />
        <SharePack sessionId={session.data.id} title={session.data.title} />
      </AppHeader>
      <Workspace
        session={{
          id: session.data.id,
          title: session.data.title,
          kind: session.data.kind,
          researchGoal: session.data.research_goal ?? "",
          examDate: session.data.exam_date ?? null,
          draftGoal: (session.data as { draft_goal?: string }).draft_goal ?? "",
          citeMode: (session.data as { cite_mode?: boolean }).cite_mode === true,
        }}
        initialDocs={sessionDocs}
        initialDocId={sessionDocs.find((d) => d.id === wanted)?.id ?? sessionDocs.find((d) => d.id === recent?.id)?.id ?? sessionDocs[0]?.id ?? null}
        initialPlan={plan.data as StudyPlan | null}
        initialTopics={(topics.data ?? []) as PlanTopic[]}
        initialMemory={m ? { ...EMPTY_MEMORY, ...m } : EMPTY_MEMORY}
        initialHighlights={(highlights.data ?? []) as Highlight[]}
        initialMessages={((messages.data ?? []) as ChatMessage[]).reverse()}
        initialSaved={(saved.data ?? []) as SavedAnswer[]}
        needsKey={!isOwner(role)}
        initialKey={keyInfo}
        initialReviews={(reviews.data ?? []) as PaperReview[]}
        initialAttempts={(attempts.data ?? []) as Attempt[]}
        initialGroups={allGroups}
      />
    </>
  );
}
