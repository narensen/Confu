import { Suspense } from "react";
import { Library, type LibrarySession, type NextStep } from "@/components/dashboard/Library";
import { getCurrentRole, requireUser } from "@/lib/dal";
import type { ExamSheet } from "@/lib/exam";
import { getKeyInfo } from "@/lib/groq-keys";
import { isHosted } from "@/lib/plans";
import { paperStatus, type PaperStatus, type PaperXRay } from "@/lib/paper";
import { createClient } from "@/lib/supabase/server";
import { docLabel, type SessionKind } from "@/lib/types";
import { logError } from "@/lib/log";
import { readSchool } from "@/lib/school/read";

export default function DashboardPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-10 sm:px-6">
      <Suspense fallback={<LibrarySkeleton />}>
        <LibraryLoader />
      </Suspense>
    </main>
  );
}

function LibrarySkeleton() {
  return (
    <div className="space-y-6">
      <div className="skeleton h-12 w-80 rounded" />
      <div className="skeleton h-36 rounded-2xl border border-ink/20" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton h-48 rounded-2xl border border-ink/20" />
        ))}
      </div>
    </div>
  );
}

type TopicRow = {
  id: string;
  title: string;
  status: string;
  position: number;
  source: "pdf" | "external";
  document_id: string | null;
  page_start: number | null;
  page_end: number | null;
  est_minutes: number;
  due_date: string;
};

type Row = {
  id: string;
  title: string;
  kind: SessionKind;
  exam_date: string | null;
  updated_at: string;
  archived_at?: string | null;
  documents: {
    id: string;
    title: string;
    page_count: number;
    status: string;
    last_page: number | null;
    updated_at: string;
    meta?: { exam_sheet?: ExamSheet | null; xray?: PaperXRay | null } | null;
  }[];
  study_plans: { goal: string; goal_title: string; deadline: string; plan_topics: TopicRow[] } | null;
  paper_reviews: { document_id: string; target_pass: number; passes_done: number }[];
};

async function LibraryLoader() {
  const user = await requireUser();
  const supabase = await createClient();
  const load = (archive: boolean) =>
    supabase
      .from("study_sessions")
      .select(
        `id, title, kind, exam_date, updated_at,${archive ? " archived_at," : ""} documents(id, title, page_count, status, last_page, updated_at, meta), study_plans(goal, goal_title, deadline, plan_topics(id, title, status, position, source, document_id, page_start, page_end, est_minutes, due_date)), paper_reviews(document_id, target_pass, passes_done)`,
      )
      .order("updated_at", { ascending: false })
      .order("position", { referencedTable: "documents" });
  let { data, error } = await load(true);
  // Before migration 0021 there's no archive column: show the library without it.
  if (error?.code === "42703" && error.message.includes("archived_at")) ({ data, error } = await load(false));

  // Never let a failed query masquerade as an empty library.
  if (error) {
    logError("dashboard query failed", error);
    const schemaOutdated = ["42703", "42P01", "PGRST200", "PGRST205"].includes(error.code ?? "");
    return (
      <div className="animate-enter rounded-xl border border-danger/50 bg-panel px-6 py-8">
        <p className="font-serif text-2xl">Couldn&apos;t load your library</p>
        <p className="mt-2 font-mono text-xs text-danger">{error.message}</p>
        {schemaOutdated && (
          <p className="mt-3 text-sm text-muted">
            The database schema is out of date. Run the newest files in <code className="font-mono">supabase/migrations/</code> in
            the Supabase SQL editor, then refresh.
          </p>
        )}
      </div>
    );
  }

  const sessions: LibrarySession[] = ((data ?? []) as unknown as Row[]).map((r) => {
    const docs = r.documents.map((d, i) => ({
      id: d.id,
      title: d.title,
      label: docLabel(i),
      pages: d.page_count,
      ready: d.status === "ready",
      lastPage: Math.max(1, d.last_page ?? 1),
      updatedAt: d.updated_at,
    }));
    // Where you left off: the file you read last, at its page.
    const lastRead = [...docs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    const topics = [...(r.study_plans?.plan_topics ?? [])].sort((a, b) => a.position - b.position);
    const step = (t: TopicRow): NextStep => {
      const d = docs.find((x) => x.id === t.document_id);
      const inPdf = t.source === "pdf" && t.page_start !== null && d;
      return {
        id: t.id,
        title: t.title,
        due: t.due_date,
        minutes: t.est_minutes,
        docId: inPdf ? d.id : null,
        docLabel: inPdf && docs.length > 1 ? d.label : null,
        pages: inPdf ? (t.page_start === t.page_end ? `p. ${t.page_start}` : `pp. ${t.page_start}–${t.page_end}`) : null,
      };
    };
    const reviews = r.paper_reviews ?? [];
    // Every paper with its reading status (unread / reading / read) and X-Ray count.
    const papers = docs.map((d) => {
      const review = reviews.find((x) => x.document_id === d.id);
      const status: PaperStatus = review ? paperStatus({ passes_done: review.passes_done as 0 | 1 | 2 | 3, target_pass: review.target_pass as 1 | 2 | 3 }) : "unread";
      return { title: d.title, status };
    });
    const xraysBuilt = r.documents.filter((d) => Boolean(d.meta?.xray?.tldr)).length;
    const examSheets = r.documents.map((d) => d.meta?.exam_sheet).filter((s): s is ExamSheet => Boolean(s?.summary));
    const formulaCount = examSheets.reduce((n, s) => n + (s.formulas?.length ?? 0), 0);
    const topicCount = examSheets.reduce((n, s) => n + (s.topics?.length ?? 0), 0);
    return {
      id: r.id,
      title: r.title,
      kind: r.kind,
      updatedAt: r.updated_at,
      archived: Boolean(r.archived_at),
      docs,
      resume: lastRead ? { docId: lastRead.id, label: lastRead.label, page: lastRead.lastPage } : null,
      study: r.study_plans
        ? {
            goal: r.study_plans.goal_title || r.study_plans.goal,
            done: topics.filter((t) => t.status === "completed").length,
            total: topics.length,
            deadline: r.study_plans.deadline,
            // The next few topics still to do, in plan order (the first is "next").
            open: topics.filter((t) => t.status !== "completed").slice(0, 8).map(step),
          }
        : null,
      exam:
        r.kind === "exam"
          ? {
              examDate: r.exam_date,
              sheetsBuilt: examSheets.length,
              totalDocs: docs.length,
              formulaCount,
              topicCount,
            }
          : null,
      paper: r.kind === "paper" ? { total: papers.length, done: papers.filter((x) => x.status === "read").length, xraysBuilt, papers } : null,
    };
  });

  const [key, role, work] = await Promise.all([
    getKeyInfo(supabase, user.id, null),
    getCurrentRole(),
    supabase.from("profiles").select("school").eq("id", user.id).maybeSingle(), // empty before migration 0043
  ]);
  const school = work.data ? readSchool((work.data as { school: unknown }).school) : null;
  return <Library name={user.name} sessions={sessions} school={school} needsKey={!key && !isHosted(role)} />;
}
