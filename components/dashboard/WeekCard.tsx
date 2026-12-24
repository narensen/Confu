"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "@/components/dialogs";
import { eyebrowClass } from "@/components/ui";
import { countdownLabel, daysUntil } from "@/lib/exam";
import { openNewSession } from "@/lib/new-session";
import { addDays } from "@/lib/schedule";
import { onSchool, updateSchool, type School, type SchoolItem } from "@/lib/school/store";
import { useReviewsDue } from "@/lib/use-reviews-due";
import type { LibrarySession } from "./Library";

const loadDialog = () => import("./SchoolDialog").then((m) => m.SchoolDialog);
const SchoolDialog = dynamic(loadDialog, { ssr: false });

export function dueLabel(due: string, today: string | null) {
  if (!today) return null;
  const days = daysUntil(due, today);
  if (days === null) return null;
  if (days < 0) return `${-days} day${days === -1 ? "" : "s"} overdue`;
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days} days`;
}

type Tone = "review" | "late" | "due" | "exam" | "later";
type Item = { key: string; title: string; meta: string; tone: Tone; day: string; href?: string; school?: SchoolItem };

const DOT: Record<Tone, string> = { review: "bg-brand", late: "bg-danger", exam: "bg-warn", due: "bg-ink", later: "border border-ink/50" };
const EXAM = /\b(exam|test|quiz|midterm|final)s?\b/i;
const SHOW = 4;

// What's on this week, in one list: reviews, plan topics, exams, and the work
// a school set (null when the database can't hold it yet, before migration
// 0043). School work can be ticked off, and started as a session.
export function WeekCard({ sessions, today, school: initial }: { sessions: LibrarySession[]; today: string | null; school: School | null }) {
  const reviews = useReviewsDue();
  const [school, setSchool] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);

  // Follow every change to it, and bring connected calendars up to date.
  useEffect(() => {
    if (!initial) return;
    const stop = onSchool(setSchool);
    if (initial.links.length) void import("@/lib/school/sync").then((m) => m.refreshLinks(initial));
    return stop;
  }, [initial]);

  if (!today) return <div className="skeleton h-40 rounded-2xl border border-line" />;

  const tick = (id: string, done: boolean) => {
    const set = (s: School): School => ({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, done } : i)) });
    setSchool((s) => s && set(s)); // now; saved behind it
    updateSchool(set).catch((err: unknown) => {
      setSchool((s) => s && { ...s, items: s.items.map((i) => (i.id === id ? { ...i, done: !done } : i)) });
      toast(err instanceof Error ? err.message : "Couldn't save that.", "error");
    });
  };

  const weekEnd = addDays(today, 7);
  const tone = (day: string): Tone => (day < today ? "late" : day === today ? "due" : "later");
  const dated: Item[] = [];
  for (const s of sessions) {
    for (const t of s.study?.open ?? []) {
      if (t.due > weekEnd) continue;
      dated.push({
        key: t.id,
        day: t.due,
        href: `/session/${s.id}${t.docId ? `?doc=${t.docId}` : ""}`,
        title: t.title,
        meta: `${s.title} · ${dueLabel(t.due, today)}${t.pages ? ` · ${t.pages}` : ""}`,
        tone: tone(t.due),
      });
    }
    const days = s.kind === "exam" ? daysUntil(s.exam?.examDate ?? null, today) : null;
    if (days !== null && days >= 0 && days <= 14) {
      const sheets = s.exam?.sheetsBuilt ?? 0;
      const formulas = s.exam?.formulaCount ?? 0;
      const sub = sheets > 0 ? `${sheets}/${s.docs.length} cram sheets${formulas ? ` · ${formulas} formulas` : ""}` : "cram sheet & recall mask";
      dated.push({ key: `exam-${s.id}`, day: s.exam!.examDate!, href: `/session/${s.id}`, title: countdownLabel(days), meta: `${s.title} · ${sub}`, tone: "exam" });
    }
  }
  const open = new Set(sessions.map((s) => s.id));
  for (const i of school?.items ?? []) {
    if (i.done || i.due > weekEnd) continue;
    dated.push({
      key: i.id,
      day: i.due,
      href: i.sessionId && open.has(i.sessionId) ? `/session/${i.sessionId}` : undefined, // its session may since have been deleted
      title: i.title,
      meta: [i.course, dueLabel(i.due, today)].filter(Boolean).join(" · "),
      tone: tone(i.due),
      school: i,
    });
  }

  // Due today before what's behind, so today's work isn't buried.
  const now: Item[] = dated.filter((i) => i.day <= today).sort((a, b) => b.day.localeCompare(a.day));
  if (reviews)
    now.unshift({
      key: "reviews",
      day: today,
      href: "/review",
      title: `${reviews} review${reviews === 1 ? "" : "s"} due`,
      meta: `About ${Math.max(1, Math.round(reviews * 0.75))} min, before you forget them`,
      tone: "review",
    });
  const later = dated.filter((i) => i.day > today).sort((a, b) => a.day.localeCompare(b.day));
  const total = now.length + later.length;
  const hidden = Math.max(0, now.length - SHOW) + Math.max(0, later.length - SHOW);

  const group = (label: string, items: Item[]) =>
    items.length > 0 && (
      <>
        <h3 className={`mt-4 ${eyebrowClass}`}>{label}</h3>
        <ul className="mt-1 space-y-1">
          {(all ? items : items.slice(0, SHOW)).map((it) => (
            <Row key={it.key} it={it} onDone={tick} />
          ))}
        </ul>
      </>
    );

  return (
    <section aria-labelledby="week-title" className="animate-enter rounded-2xl border border-ink bg-panel p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="week-title" className="font-serif text-xl">
          This week
        </h2>
        {total > 0 && <span className="font-mono text-xs text-muted">{total} to do</span>}
      </div>
      {total === 0 && (
        <p className="mt-2 text-sm leading-relaxed text-muted">
          {school && !school.items.length ? "Nothing due this week. Bring in your due dates from school and they'll show here." : "Nothing due this week. You're on track."}
        </p>
      )}
      {group("Today", now)}
      {group("Coming up", later)}
      {(hidden > 0 || all) && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-xs text-muted underline-offset-2 hover:text-ink hover:underline">
          {all ? "Show fewer" : `Show ${hidden} more`}
        </button>
      )}
      {school && (
        <button
          type="button"
          onClick={() => setAdding(true)}
          onPointerEnter={() => void loadDialog()}
          onFocus={() => void loadDialog()}
          className="mt-4 flex w-full items-center justify-between border-t border-line pt-3 text-left text-sm font-medium"
        >
          <span className="underline decoration-ink/30 underline-offset-4 hover:decoration-ink">{school.items.length ? "School due dates" : "Add school due dates"}</span>
          <span aria-hidden>+</span>
        </button>
      )}
      {adding && school && <SchoolDialog school={school} onDone={tick} onClose={() => setAdding(false)} />}
    </section>
  );
}

function Row({ it, onDone }: { it: Item; onDone: (id: string, done: boolean) => void }) {
  const s = it.school;
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{it.title}</span>
        <span className={`block truncate text-xs ${s && it.tone === "late" ? "text-danger" : "text-muted"}`}>{it.meta}</span>
      </span>
      <span className="mt-0.5 shrink-0 text-xs text-muted transition group-hover:text-ink">
        {s && !it.href ? "Start " : ""}
        <span aria-hidden>→</span>
      </span>
    </>
  );
  const row = "group flex min-w-0 flex-1 items-start gap-3 rounded-lg px-2 py-2 text-left transition hover:bg-paper";
  return (
    <li className="-mx-2 flex items-start">
      {s ? (
        <input
          type="checkbox"
          checked={false}
          onChange={() => onDone(s.id, true)}
          aria-label={`Mark “${it.title}” done`}
          title="Mark done"
          className="mt-2.5 ml-1.5 size-4 shrink-0 cursor-pointer accent-[var(--ink)]"
        />
      ) : (
        <span aria-hidden className={`mt-3.5 mr-1 ml-2.5 size-2 shrink-0 rounded-full ${DOT[it.tone]}`} />
      )}
      {it.href ? (
        <Link href={it.href} className={row}>
          {body}
        </Link>
      ) : (
        <button
          type="button"
          onClick={() => openNewSession(EXAM.test(it.title) ? "exam" : "study", { title: it.title, course: s!.course, due: s!.due, schoolId: s!.id })}
          title="Start a session for this"
          className={row}
        >
          {body}
        </button>
      )}
    </li>
  );
}
