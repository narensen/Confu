"use client";

import { useState } from "react";
import { OnceTip } from "@/components/onboarding/Tips";
import { Eyebrow } from "@/components/ui";
import { formatMinutes, scheduleStatus, toISODate } from "@/lib/schedule";
import { paperStatus, STATUS_LABEL, type PaperReview } from "@/lib/paper";
import type { PlanTopic, Resource, SessionDoc, StudyPlan, TopicStatus } from "@/lib/types";
import { GoalSetup } from "./GoalSetup";
import { CustomPace } from "./PaceDial";
import { Markdown } from "./Markdown";
import { docForResource, findPaper, isPaperResource } from "@/lib/find-paper";
import { resourceHref } from "./StartHere";

type Props = {
  sessionId: string;
  docs: SessionDoc[];
  plan: StudyPlan | null;
  topics: PlanTopic[];
  activeTopic: PlanTopic | null;
  busy: boolean;
  onJump: (page: number, docId?: string | null) => void;
  onFocusTopic: (t: PlanTopic) => void;
  onTopicStatus: (t: PlanTopic, s: TopicStatus) => void;
  onRecall: (t: PlanTopic) => void; // a quick recall check on a finished topic
  onListen: (t: PlanTopic) => void; // a two-minute audio overview, read aloud
  onExplain: (t: PlanTopic) => void; // 45 seconds out loud, scored against the page
  onTeach: (t: PlanTopic) => void;
  onPlanCreated: () => void;
  onRepace: (minutesPerDay: number, deadline: string) => Promise<void>;
  draftGoal?: string;
  setup: PlanSetup;
  // Topics on a research paper link to its Paper X-Ray.
  papers: Set<string>;
  reviews: Record<string, PaperReview>;
  onOpenPaper: (docId: string) => void;
  onMarkPaper: (docId: string) => void;
};

// What the goal form needs from the workspace: PDFs on their way in (what's
// happening now, the titles still to come, a promise for when they're all in)
// and the plan being queued or built, which outlives the form.
// While building, the phases and topics written so far (streamed from /api/plan).
export type PlanFound = { phase: string } | { topic: string };
export type PlanJob = { state: "queued" } | { state: "building"; found?: PlanFound[] } | { state: "failed"; error: string };
export type PlanSetup = {
  upload: string | null;
  incoming: string[];
  settled: () => Promise<void>;
  job: PlanJob | null;
  setJob: (job: PlanJob | null) => void;
};

function formatDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const RESOURCE_LABEL: Record<Resource["type"], string> = {
  lecture: "Lecture",
  video: "Video",
  reading: "Reading",
  course: "Course",
  practice: "Practice",
  paper: "Paper",
};

export function PlanPanel(props: Props) {
  const { sessionId, docs, plan, topics, activeTopic, onPlanCreated } = props;
  const [editing, setEditing] = useState(false);
  const [showGoal, setShowGoal] = useState(false);
  const [pacing, setPacing] = useState(false);
  // Phases the student opened or closed; the others follow the topic in focus.
  const [phaseOpen, setPhaseOpen] = useState<Record<number, boolean>>({});

  if (!plan || editing) {
    return (
      <div className="h-full overflow-y-auto px-6 py-6">
        <GoalSetup
          sessionId={sessionId}
          docTitles={[...new Set([...docs.map((d) => d.title), ...props.setup.incoming])]}
          existing={plan}
          draftGoal={props.draftGoal}
          setup={props.setup}
          onCreated={() => {
            setEditing(false);
            onPlanCreated();
          }}
          onCancel={plan ? () => setEditing(false) : undefined}
        />
      </div>
    );
  }

  const today = toISODate(new Date());
  const status = scheduleStatus(plan, topics, today);
  const pct = status.total ? Math.round((status.completed / status.total) * 100) : 0;
  const phases = plan.phases?.length ? plan.phases : [{ title: "Plan", description: "" }];
  const external = topics.filter((t) => t.source === "external" || !t.document_id).length;
  const inPhase = (pi: number) => topics.filter((t) => (plan.phases?.length ? t.phase === pi : true));
  const focusPhase = Math.max(0, phases.findIndex((_, pi) => inPhase(pi).some((t) => t.id === activeTopic?.id)));
  const behind = !status.onTrack && status.completed < status.total;

  return (
    <div className="h-full overflow-y-auto">
      <OnceTip id="plan" className="border-b border-ink/20">
        Open a topic for the pages and what you should be able to explain. Mark it done when you can.
      </OnceTip>
      {/* Goal */}
      <section className="animate-enter border-b border-line px-6 pt-6 pb-5">
        <div className="flex items-start justify-between gap-4">
          <h2 className="font-serif text-[1.65rem] leading-tight tracking-tight">{plan.goal_title || "Study plan"}</h2>
          <button type="button" onClick={() => setEditing(true)} className="mt-1.5 shrink-0 text-xs text-muted underline-offset-4 transition hover:text-ink hover:underline">
            Edit goal
          </button>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line" role="progressbar" aria-label="Topics done" aria-valuemin={0} aria-valuemax={status.total} aria-valuenow={status.completed}>
            <div className="h-full rounded-full bg-ink transition-[width] duration-700 ease-fluid" style={{ width: `${pct}%` }} />
          </div>
          <span className="font-mono text-xs tabular-nums">
            {status.completed}/{status.total}
          </span>
        </div>

        {/* One line for the pace; when it has slipped, the notice below says so instead. */}
        <p className="mt-2.5 flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted">
          {!behind && <span className="font-medium text-ok">{status.label}</span>}
          {!behind && <span aria-hidden>·</span>}
          <span title={status.daysLeft >= 0 ? `${status.daysLeft} days left` : undefined}>due {formatDate(plan.deadline)}</span>
          <span aria-hidden>·</span>
          <span>{formatMinutes(plan.minutes_per_day)} a day</span>
          <button type="button" onClick={() => setPacing(true)} className="ml-auto underline-offset-4 transition hover:text-ink hover:underline">
            Change pace
          </button>
        </p>
        {pacing && <CustomPace plan={plan} topics={topics} onApply={props.onRepace} onClose={() => setPacing(false)} />}
        {/* Behind: offer a new pace from today instead of just a red badge. */}
        {behind && (
          <div className="animate-enter mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn/40 bg-warn/5 px-4 py-3">
            <p className="min-w-0 flex-1 basis-48 text-sm">
              <span className="font-medium">
                {status.daysLeft < 0 ? "Your deadline has passed." : `You're ${status.overdue} ${status.overdue === 1 ? "topic" : "topics"} behind.`}
              </span>{" "}
              <span className="text-muted">Re-pace from today and the plan fits again. Nothing you&apos;ve done is lost.</span>
            </p>
            <button
              type="button"
              onClick={() => setPacing(true)}
              className="shrink-0 rounded-md border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-on-ink transition hover:-translate-y-px"
            >
              Re-pace
            </button>
          </div>
        )}

        {/* Everything about the goal that isn't needed to pick the next topic. */}
        <button
          type="button"
          onClick={() => setShowGoal((v) => !v)}
          aria-expanded={showGoal}
          aria-controls="plan-about"
          className="mt-4 flex items-center gap-1.5 text-xs font-medium transition hover:opacity-70"
        >
          <Chevron open={showGoal} />
          About this plan
        </button>
        <div id="plan-about" className="disclosure" data-open={showGoal} inert={!showGoal}>
          <div>
            <div className="space-y-4 pt-3 text-sm leading-relaxed">
              {plan.goal_summary && <p>{plan.goal_summary}</p>}
              {plan.overview && <p className="text-muted">{plan.overview}</p>}
              <div className="rounded-lg border border-line bg-paper p-4">
                <Eyebrow>Your goal, in full</Eyebrow>
                <Markdown content={plan.goal} className="prose-tutor prose-compact mt-2" />
                {plan.materials && (
                  <div className="mt-4 border-t border-line pt-3">
                    <Eyebrow>Other materials</Eyebrow>
                    <p className="mt-1 whitespace-pre-line">{plan.materials}</p>
                  </div>
                )}
              </div>
              <p className="text-xs text-muted">
                Level: <span className="lowercase">{plan.level}</span>.
                {external > 0 && ` ${topics.length - external} topics use your files; ${external} go beyond them with outside resources.`} Plans and resources are
                AI-generated and may contain mistakes. Resource links open a search, so check you have the right one.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Phases: the one in focus is open, the rest are a line each. */}
      {phases.map((phase, pi) => {
        const phaseTopics = inPhase(pi);
        if (!phaseTopics.length) return null;
        const done = phaseTopics.filter((t) => t.status === "completed").length;
        const only = phases.length === 1;
        const open = only || (phaseOpen[pi] ?? pi === focusPhase);
        return (
          <section key={pi} className="animate-enter border-b border-line" style={{ animationDelay: `${60 + pi * 40}ms` }}>
            {!only && (
              <h3>
                <button
                  type="button"
                  onClick={() => setPhaseOpen((cur) => ({ ...cur, [pi]: !open }))}
                  aria-expanded={open}
                  aria-controls={`phase-${pi}`}
                  className="flex w-full items-center gap-3 px-6 py-4 text-left transition-colors hover:bg-paper"
                >
                  <span className="w-4 shrink-0 font-mono text-xs text-muted">{pi + 1}</span>
                  <span className={`min-w-0 flex-1 font-serif text-lg leading-snug ${done === phaseTopics.length ? "text-muted" : ""}`}>{phase.title}</span>
                  <span className="shrink-0 font-mono text-xs text-muted">{done === phaseTopics.length ? "Done" : `${done}/${phaseTopics.length}`}</span>
                  <Chevron open={open} />
                </button>
              </h3>
            )}
            <div id={`phase-${pi}`} className="disclosure" data-open={open} inert={!open}>
              <div>
                {phase.description && <p className={`pr-6 pb-3 pl-[3.25rem] text-sm leading-relaxed text-muted ${only ? "pt-4" : ""}`}>{phase.description}</p>}
                <ol className={`px-3 pb-3 ${only && !phase.description ? "pt-3" : ""}`}>
                  {phaseTopics.map((t) => (
                    <TopicRow key={t.id} topic={t} active={activeTopic?.id === t.id} today={today} {...props} />
                  ))}
                </ol>
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}

function TopicRow({
  topic: t,
  active,
  today,
  sessionId,
  docs,
  busy,
  onJump,
  onFocusTopic,
  onTopicStatus,
  onRecall,
  onListen,
  onExplain,
  onTeach,
  papers,
  reviews,
  onOpenPaper,
}: Props & { topic: PlanTopic; active: boolean; today: string }) {
  const [open, setOpen] = useState(active);
  const [more, setMore] = useState(false);
  const overdue = t.status !== "completed" && t.due_date < today;
  const completed = t.status === "completed";
  const doc = docs.find((d) => d.id === t.document_id);
  const inPdf = t.source === "pdf" && t.page_start !== null && Boolean(doc);
  const paper = doc && papers.has(doc.id) ? reviews[doc.id] : undefined;
  const pages = inPdf ? (t.page_start === t.page_end ? `p. ${t.page_start}` : `pp. ${t.page_start}–${t.page_end}`) : null;
  const file = docs.length > 1 ? `${doc?.label} ` : "";

  return (
    <li
      className={`group rounded-lg border transition-all duration-300 ease-fluid ${
        active ? "my-1 border-ink bg-panel shadow-hard-sm" : open ? "my-1 border-line" : "border-transparent hover:bg-paper"
      }`}
    >
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-start gap-3 px-3 py-3 text-left">
        <span
          className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border font-mono text-xs transition-colors duration-300 ${
            completed ? "border-ink bg-ink text-on-ink" : active ? "border-ink text-ink" : "border-ink/30 text-muted"
          }`}
        >
          {completed ? "✓" : t.position + 1}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block text-sm leading-snug ${completed ? "text-muted line-through" : "font-medium"}`}>{t.title}</span>
          <span className="mt-1 block text-xs leading-relaxed text-muted">
            {pages ? `${file}${pages}` : t.source === "pdf" ? "PDF removed" : "Beyond your files"}
            {paper && ` · ${STATUS_LABEL[paperStatus(paper)]}`}
            {` · ${formatMinutes(t.est_minutes)}`}
            {!completed && (
              <>
                {" · "}
                <span className={overdue ? "font-medium text-warn" : ""}>
                  {overdue ? "was due" : "due"} {formatDate(t.due_date)}
                </span>
              </>
            )}
          </span>
        </span>
        <span className="mt-1 flex shrink-0 items-center gap-2">
          {t.mastery > 0 && (
            <span className="font-mono text-xs tabular-nums text-muted" title="How well you know it, from your answers">
              <span className="sr-only">Mastery </span>
              {Math.round(t.mastery * 100)}%
            </span>
          )}
          <Chevron open={open} />
        </span>
      </button>

      <div className="disclosure" data-open={open} inert={!open}>
        <div>
          <div className="space-y-4 px-3 pb-4 pl-12 text-sm">
            <div>
              <p className="text-xs text-muted">You should be able to</p>
              <ul className="mt-1.5 space-y-1.5">
                {t.objectives.map((o) => (
                  <li key={o} className="flex gap-2 leading-snug">
                    <span className="mt-[0.5em] size-1 shrink-0 bg-ink" />
                    {o}
                  </li>
                ))}
              </ul>
            </div>

            {t.key_concepts.length > 0 && (
              <p className="leading-snug">
                <span className="text-xs text-muted">Key ideas: </span>
                {t.key_concepts.join(", ")}
              </p>
            )}

            {t.resources?.length > 0 && (
              <div>
                <p className="text-xs text-muted">Go deeper</p>
                <ul className="mt-1.5 divide-y divide-line rounded-lg border border-line">
                  {t.resources.map((r) => {
                    // Already in the session (added from the goal or the plan): open it.
                    const have = isPaperResource(r) ? docForResource(r, docs) : null;
                    return (
                    <li key={r.title}>
                      {have ? (
                        <button
                          type="button"
                          onClick={() => (papers.has(have.id) ? onOpenPaper(have.id) : onJump(have.lastPage || 1, have.id))}
                          className="flex w-full items-center gap-3 px-3 py-2 text-left transition hover:bg-paper"
                        >
                          <span className="w-14 shrink-0 text-xs text-muted">{RESOURCE_LABEL.paper}</span>
                          <span className="min-w-0 flex-1 text-sm leading-snug">
                            {r.title}
                            <span className="text-xs text-ok"> · in your files</span>
                          </span>
                          <span className="shrink-0 text-xs font-medium">Open</span>
                        </button>
                      ) : isPaperResource(r) ? (
                        // Papers open Confu's paper search (Google is a fallback inside it).
                        <button
                          type="button"
                          onClick={() => findPaper(r.search || r.title)}
                          className="flex w-full items-center gap-3 px-3 py-2 text-left transition hover:bg-paper"
                        >
                          <span className="w-14 shrink-0 text-xs text-muted">{RESOURCE_LABEL.paper}</span>
                          <span className="min-w-0 flex-1 text-sm leading-snug">{r.title}</span>
                          <span className="shrink-0 text-xs font-medium">Find &amp; add</span>
                        </button>
                      ) : (
                        <a
                          href={resourceHref(r)}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center gap-3 px-3 py-2 transition hover:bg-paper"
                        >
                          <span className="w-14 shrink-0 text-xs text-muted">{RESOURCE_LABEL[r.type]}</span>
                          <span className="min-w-0 flex-1 text-sm leading-snug">{r.title}</span>
                          <span className="text-muted" aria-hidden>
                            ↗
                          </span>
                        </a>
                      )}
                    </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {/* Read it, be taught it, tick it off; everything else is a click further. */}
            <div className="flex flex-wrap gap-1.5">
              {completed ? (
                <SmallButton primary onClick={() => onRecall(t)}>
                  Check myself
                </SmallButton>
              ) : (
                <SmallButton primary disabled={busy} onClick={() => onTeach(t)}>
                  Teach me
                </SmallButton>
              )}
              {inPdf && (
                <SmallButton onClick={() => onJump(t.page_start!, doc!.id)}>
                  Open {file}p. {t.page_start}
                </SmallButton>
              )}
              {!completed && <SmallButton onClick={() => onTopicStatus(t, "completed")}>{t.mastery >= 0.75 ? "✓ Mark understood" : "Mark done"}</SmallButton>}
              <button
                type="button"
                onClick={() => setMore((v) => !v)}
                aria-expanded={more}
                aria-controls={`more-${t.id}`}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted transition hover:text-ink"
              >
                More
                <Chevron open={more} />
              </button>
            </div>
            <div id={`more-${t.id}`} className="disclosure !mt-0" data-open={more} inert={!more}>
              <div>
                <div className="flex flex-wrap gap-1.5 pt-2 pb-1">
                  {completed && (
                    <SmallButton disabled={busy} onClick={() => onTeach(t)}>
                      Teach me
                    </SmallButton>
                  )}
                  {!active && !completed && <SmallButton onClick={() => onFocusTopic(t)}>Focus on this</SmallButton>}
                  <SmallButton onClick={() => onListen(t)}>Listen (2 min)</SmallButton>
                  <SmallButton onClick={() => onExplain(t)}>Explain it (45 s)</SmallButton>
                  <SmallButton title="One page from this topic. No AI." onClick={() => window.open(`/session/${sessionId}/sheet?topic=${t.id}`, "_blank", "noopener")}>
                    Sheet
                  </SmallButton>
                  {paper && <SmallButton onClick={() => onOpenPaper(doc!.id)}>Paper X-Ray</SmallButton>}
                  {completed && <SmallButton onClick={() => onTopicStatus(t, "in_progress")}>Reopen</SmallButton>}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </li>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      aria-hidden
      className={`text-muted transition-transform duration-300 ease-fluid ${open ? "rotate-180" : ""}`}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function SmallButton({ primary, children, ...rest }: { primary?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`whitespace-nowrap rounded-md border border-ink px-2.5 py-1 text-xs font-medium transition duration-200 ease-fluid hover:-translate-y-px hover:shadow-hard-sm active:translate-y-0 active:shadow-none disabled:pointer-events-none disabled:opacity-40 ${
        primary ? "bg-ink text-on-ink" : "bg-panel"
      }`}
      {...rest}
    >
      {children}
    </button>
  );
}
