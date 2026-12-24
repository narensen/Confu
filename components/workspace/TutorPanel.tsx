"use client";

import { PaperPanel, type PaperTool } from "@/components/paper/PaperPanel";
import type { StickyPin } from "@/components/pdf/StickyPins";
import { ExamPanel } from "@/components/exam/ExamPanel";
import { docLens, type Lens } from "@/lib/discipline";
import type { ExamSheet } from "@/lib/exam";
import { paperStatus, type PaperReview, type PaperXRay } from "@/lib/paper";
import type { PaperMeta } from "@/lib/pdf/add-paper";
import type { PaperIndex } from "@/lib/pdf/paper-index";
import type { ChatMessage, Highlight, LearnerMemory, PlanTopic, Rect, SavedAnswer, SessionDoc, SessionKind, StudyPlan, TopicStatus } from "@/lib/types";
import { ChatPanel } from "./ChatPanel";
import { CiteResolver, type CiteTarget } from "./CitePreview";
import type { HighlightColor } from "@/lib/highlights";
import { HighlightsPanel } from "./HighlightsPanel";
import { MemoryPanel } from "./MemoryPanel";
import { PlanPanel, type PlanSetup } from "./PlanPanel";
import { FilesPanel, type FilesProps } from "./FilesPanel";
import type { CiteFiles, SendRequest } from "./Workspace";

// What can be on screen beside the PDF: the tutor's chat, or one of the
// session's tools (the plan, paper X-Ray, practice, highlights, progress,
// files). The workspace decides where each is shown; this only draws it.
export type Tab = "chat" | "plan" | "papers" | "practice" | "highlights" | "memory" | "files";
export type ToolTab = Exclude<Tab, "chat">;

// A tool as it's listed in the rail: its name, what it's for, a short count
// and whether it's waiting on the student (a dot).
export type Section = { id: ToolTab; label: string; hint: string; badge?: string; dot?: boolean; shortcut?: string };

export type ExamProps = {
  examDate: string | null;
  onExamDate: (date: string | null) => void;
  activeDocId: string | null;
  onSelectDoc: (docId: string) => void;
  onExamSheetSaved: (docId: string, sheet: ExamSheet) => void;
  onAddMaterial: () => void;
};

export type PaperProps = {
  reviews: Record<string, PaperReview>;
  researchGoal: string;
  activeDocId: string | null;
  onSelectDoc: (docId: string) => void;
  onUpdate: (docId: string, patch: Partial<PaperReview>, persist?: boolean) => void;
  onXRaySaved: (docId: string, xray: PaperXRay) => void;
  onLens: (docId: string, lens: Lens) => void;
  onResearchGoal: (goal: string) => void;
  fetching: string | null; // papers still being fetched and added ("Adding … 2/4")
  // Study sessions: which materials are research papers.
  paperIds: Set<string>;
  onMarkPaper: (docId: string) => void;
  onAddPapers: () => void;
  onAddPaperMeta: (paper: PaperMeta) => Promise<void>;
  studyGoal: string;
  onOpenMap: () => void;
  onTool: (tool: PaperTool) => void;
  paperOpen: boolean; // single paper X-Ray view vs all-papers reading deck
  onPaperOpen: (open: boolean) => void;
  paperIndex: PaperIndex | null;
  renderCrop: ((page: number, rect: Rect) => Promise<string | null>) | null;
  onPinToViewer: (pin: StickyPin) => void;
};

export type PanelProps = {
  sessionId: string;
  docs: SessionDoc[];
  plan: StudyPlan | null;
  topics: PlanTopic[];
  activeTopic: PlanTopic | null;
  memory: LearnerMemory;
  highlights: Highlight[];
  messages: ChatMessage[];
  // Tutor answers the student kept: under Highlights, and in the tutor's context all session.
  saved: SavedAnswer[];
  onSaveAnswer: (message: ChatMessage) => void;
  onUnsaveAnswer: (id: string) => void;
  busy: string | null;
  onSend: (req: SendRequest) => void;
  onRetry?: () => void;
  onStop?: () => void; // only while an answer is being written
  reading: string | null; // "D1 · p. 2": the page the tutor reads along with
  onJump: (page: number, docId?: string | null) => void;
  onCite: (page: number, docLabel?: string) => void;
  onFocusTopic: (topic: PlanTopic) => void;
  onTopicStatus: (topic: PlanTopic, status: TopicStatus) => void;
  onRecall: (topic: PlanTopic) => void;
  onListen: (topic: PlanTopic) => void;
  onExplain: (topic: PlanTopic) => void;
  onDeleteHighlight: (h: Highlight) => void;
  onUpdateHighlight: (h: Highlight, patch: { color?: HighlightColor; note?: string | null }) => void;
  onPlanCreated: () => void;
  onRepace: (minutesPerDay: number, deadline: string) => Promise<void>;
  draftGoal: string; // a template's or pack's goal, to start the plan from
  setup: PlanSetup;
  files: FilesProps; // every PDF: open, close its tab, delete
  kind: SessionKind;
  paper: PaperProps;
  exam: ExamProps;
  citeMode: boolean;
  onCiteMode: (on: boolean) => void;
  citeFiles: CiteFiles | null;
  // Moving to another view from inside one ("Open the plan", "Practise these").
  onView: (view: Tab) => void;
};

// The tools of a session, in the order they're listed. Exam sessions keep it
// simple: practise, see progress, files.
export function toolSections(p: Pick<PanelProps, "kind" | "docs" | "plan" | "topics" | "highlights" | "saved" | "files" | "paper" | "exam">): Section[] {
  const done = p.topics.filter((t) => t.status === "completed").length;
  const studyPapers = p.kind === "study" ? p.docs.filter((d) => p.paper.paperIds.has(d.id)) : [];
  const paperDocs = p.kind === "paper" ? p.docs : studyPapers;
  const readCount = paperDocs.filter((d) => paperStatus(p.paper.reviews[d.id]) === "read").length;
  const papersBadge = paperDocs.length ? (readCount ? `${readCount}/${paperDocs.length}` : String(paperDocs.length)) : undefined;
  // Files: how many, and a dot for what's still coming in or waiting to be added from the goal.
  const waiting = p.files.uploads.length + (p.files.later ? p.files.later.later.papers.length + p.files.later.later.links.length : 0);
  const files: Section = {
    id: "files",
    label: "Files",
    hint: waiting ? `Everything in this session, ${waiting} still to come in` : "Everything in this session",
    badge: p.files.docs.length ? String(p.files.docs.length) : undefined,
    dot: waiting > 0,
    shortcut: "F",
  };
  const marked = p.highlights.length + p.saved.length;
  const highlightsSection: Section = {
    id: "highlights",
    label: "Highlights",
    hint: p.saved.length ? "Everything you've marked, and the answers you saved" : "Everything you've marked",
    badge: marked ? String(marked) : undefined,
    shortcut: "H",
  };

  if (p.kind === "exam") {
    const sheetsReady = p.docs.filter((d) => Boolean(d.meta.exam_sheet?.summary)).length;
    return [
      {
        id: "practice",
        label: "Cram",
        hint: "Cram sheet, recall cards, blur and checklist",
        badge: sheetsReady ? `${sheetsReady}/${p.docs.length}` : undefined,
        shortcut: "P",
      },
      highlightsSection,
      files,
    ];
  }

  return [
    p.kind === "paper"
      ? { id: "papers", label: "X-Ray", hint: "Paper brief, figures, footnotes, glossary & notes", badge: papersBadge, shortcut: "P" }
      : p.plan
        ? { id: "plan", label: "Plan", hint: "Your goal, broken into topics", badge: `${done}/${p.topics.length}`, shortcut: "P" }
        : { id: "plan", label: "Plan", hint: "Set your goal to get a plan", dot: true, shortcut: "P" },
    ...(studyPapers.length ? [{ id: "papers" as const, label: "Papers", hint: "Paper X-Ray, glossary & notes", badge: papersBadge }] : []),
    highlightsSection,
    { id: "memory", label: "Progress", hint: "What the tutor knows about you" },
    files,
  ];
}

export function TutorPanel({ view, ...props }: PanelProps & { view: Tab }) {
  const { onView, plan, topics, highlights } = props;
  const activePaper = props.docs.find((d) => d.id === props.paper.activeDocId && (props.kind === "paper" || props.paper.paperIds.has(d.id)));
  // Which file a citation in an answer means (for its hover preview): its
  // label, or the open file. The same rule as jumping to it.
  const resolveCite = (_page: number, label?: string): CiteTarget | null => {
    const d = label ? props.docs.find((x) => x.label === label) : props.docs.find((x) => x.id === props.paper.activeDocId);
    return d?.hasPdf ? { documentId: d.id, label: d.label, title: d.title } : null;
  };

  return (
    <CiteResolver value={resolveCite}>
      <div key={view} className="animate-fade h-full min-h-0 min-w-0">
        {view === "chat" && (
          <ChatPanel
            sessionId={props.sessionId}
            messages={props.messages}
            busy={props.busy}
            plan={plan}
            docs={props.docs}
            activeTopic={props.activeTopic}
            topics={topics}
            onSend={props.onSend}
            onRetry={props.onRetry}
            onStop={props.onStop}
            reading={props.reading}
            onJump={props.onJump}
            onCite={props.onCite}
            onOpenPlan={() => onView(props.kind === "paper" ? "papers" : props.kind === "exam" ? "practice" : "plan")}
            onOpenPaper={() => {
              props.paper.onPaperOpen(true);
              onView("papers");
            }}
            kind={props.kind}
            citeMode={props.citeMode}
            onCiteMode={props.onCiteMode}
            citeFiles={props.citeFiles}
            activeDocId={props.paper.activeDocId}
            paperFocus={
              activePaper
                ? {
                    label: activePaper.label,
                    title: activePaper.title,
                    status: paperStatus(props.paper.reviews[activePaper.id]),
                    hasXray: Boolean(activePaper.meta.xray?.tldr),
                    lens: docLens(activePaper),
                  }
                : null
            }
            saved={props.saved}
            onSaveAnswer={props.onSaveAnswer}
            onUnsaveAnswer={props.onUnsaveAnswer}
          />
        )}
        {view === "practice" && (
          <ExamPanel
            sessionId={props.sessionId}
            docs={props.docs}
            activeDocId={props.exam.activeDocId}
            examDate={props.exam.examDate}
            onExamDate={props.exam.onExamDate}
            onExamSheetSaved={props.exam.onExamSheetSaved}
            onLens={props.paper.onLens}
            onSelectDoc={props.exam.onSelectDoc}
            onJump={props.onJump}
            onSend={props.onSend}
            onAddMaterial={props.exam.onAddMaterial}
            busy={Boolean(props.busy)}
          />
        )}
        {view === "papers" && (
          <PaperPanel
            sessionId={props.sessionId}
            inStudy={props.kind === "study"}
            docs={props.kind === "paper" ? props.docs : props.docs.filter((d) => props.paper.paperIds.has(d.id))}
            onAddPapers={props.paper.onAddPapers}
            onAddPaperMeta={props.paper.onAddPaperMeta}
            studyGoal={props.paper.studyGoal}
            onOpenMap={props.paper.onOpenMap}
            onTool={props.paper.onTool}
            activeDocId={props.paper.activeDocId}
            reviews={props.paper.reviews}
            researchGoal={props.paper.researchGoal}
            busy={Boolean(props.busy)}
            onSelectDoc={props.paper.onSelectDoc}
            onJump={props.onJump}
            onUpdate={props.paper.onUpdate}
            onXRaySaved={props.paper.onXRaySaved}
            onLens={props.paper.onLens}
            onResearchGoal={props.paper.onResearchGoal}
            fetching={props.paper.fetching}
            onSend={props.onSend}
            paperOpen={props.paper.paperOpen}
            onPaperOpen={props.paper.onPaperOpen}
            paperIndex={props.paper.paperIndex}
            renderCrop={props.paper.renderCrop}
            onPinToViewer={props.paper.onPinToViewer}
          />
        )}
        {view === "plan" && (
          <PlanPanel
            sessionId={props.sessionId}
            docs={props.docs}
            plan={plan}
            topics={topics}
            activeTopic={props.activeTopic}
            busy={Boolean(props.busy)}
            onJump={props.onJump}
            onFocusTopic={props.onFocusTopic}
            onTopicStatus={props.onTopicStatus}
            onRecall={props.onRecall}
            onListen={props.onListen}
            onExplain={props.onExplain}
            papers={props.paper.paperIds}
            reviews={props.paper.reviews}
            onOpenPaper={(docId) => {
              props.paper.onSelectDoc(docId);
              props.paper.onPaperOpen(true);
              onView("papers");
            }}
            onMarkPaper={(docId) => {
              props.paper.onMarkPaper(docId);
              props.paper.onSelectDoc(docId);
              props.paper.onPaperOpen(true);
              onView("papers");
            }}
            onTeach={(t) => {
              props.onFocusTopic(t);
              if (t.source === "pdf" && t.page_start && t.document_id) props.onJump(t.page_start, t.document_id);
              props.onSend({ action: "teach", topicId: t.id });
            }}
            onPlanCreated={props.onPlanCreated}
            onRepace={props.onRepace}
            draftGoal={props.draftGoal}
            setup={props.setup}
          />
        )}
        {view === "files" && <FilesPanel {...props.files} />}
        {view === "highlights" && (
          <HighlightsPanel
            sessionId={props.sessionId}
            highlights={highlights}
            saved={props.saved}
            onUnsaveAnswer={props.onUnsaveAnswer}
            onCite={props.onCite}
            docs={props.docs}
            busy={Boolean(props.busy)}
            onJump={props.onJump}
            onDelete={props.onDeleteHighlight}
            onUpdate={props.onUpdateHighlight}
            onSend={props.onSend}
          />
        )}
        {view === "memory" && <MemoryPanel memory={props.memory} plan={plan} topics={topics} />}
      </div>
    </CiteResolver>
  );
}
