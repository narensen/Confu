"use client";

import { type Dispatch, type SetStateAction, useRef, useState } from "react";
import { ghostButtonClass, Eyebrow } from "@/components/ui";
import { toast } from "@/components/dialogs";
import { removeDocumentFromGroup } from "@/lib/groups";
import type { GroupSummary, SessionDoc } from "@/lib/types";
import { ToAddSection, type ToAddProps } from "./ToAddSection";
import { DOC_DRAG_MIME, GroupsPanel, parseDraggedDoc, type DraggedDoc } from "./GroupsPanel";

// A file on its way in: waiting its turn, being read and indexed, or failed
// (with Retry). Done ones simply appear in the list below.
export type UploadItem = { key: string; name: string; status: "waiting" | "working" | "failed"; note?: string };

export type FilesProps = {
  docs: SessionDoc[];
  activeId: string | null;
  open: Set<string>; // PDFs open as tabs above the viewer
  addLabel: string;
  onAdd: () => void;
  onAddPapers?: () => void; // study sessions: the paper search too
  uploads: UploadItem[];
  onRetry: (key: string) => void;
  onDismiss: (key: string) => void;
  later?: ToAddProps; // study sessions: what the goal names that isn't in yet
  onOpen: (docId: string) => void;
  onCloseTab: (doc: SessionDoc) => void;
  onDelete: (doc: SessionDoc) => void;
  paperIds?: Set<string>; // study sessions: which files are papers (shown, not switched)
  sessionId?: string;
  groups?: GroupSummary[];
  onGroupsChange?: Dispatch<SetStateAction<GroupSummary[]>>;
  onGroupAttached?: (groupId: string) => Promise<void>;
  onReconcileGroupDocs?: (nextGroups: GroupSummary[]) => void;
  onBulkUploadToGroup?: (groupId: string, files: File[]) => Promise<void> | void;
  onStudyGroup?: (group: GroupSummary, mode: "quiz" | "synthesize") => void;
};

// Every file in the session (PDFs, and slides or documents converted to
// PDF), open as a tab or not. The tabs above the viewer are only what's
// open; this is where files are opened, closed and deleted.
export function FilesPanel({
  docs,
  activeId,
  open,
  addLabel,
  onAdd,
  onAddPapers,
  uploads,
  onRetry,
  onDismiss,
  later,
  onOpen,
  onCloseTab,
  onDelete,
  paperIds,
  sessionId,
  groups = [],
  onGroupsChange,
  onGroupAttached,
  onReconcileGroupDocs,
  onBulkUploadToGroup,
  onStudyGroup,
}: FilesProps) {
  const [draggingDoc, setDraggingDoc] = useState<DraggedDoc | null>(null);
  const [overUngrouped, setOverUngrouped] = useState(false);
  const ungroupedDragCount = useRef(0);

  const openCount = docs.filter((d) => open.has(d.id)).length;
  const canGroup = Boolean(sessionId && onGroupsChange);
  const attachedGroups = sessionId ? groups.filter((g) => g.session_ids.includes(sessionId)) : [];
  const groupedDocIds = new Set(attachedGroups.flatMap((g) => g.document_ids));
  // Show ungrouped files here; chapters inside attached groups live cleanly inside their group rows (no duplicates).
  const ungroupedDocs = sessionId ? docs.filter((d) => !groupedDocIds.has(d.id)) : docs;
  const draggingFromGroup = Boolean(draggingDoc?.fromGroupId);

  async function handleDropToUngrouped(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    ungroupedDragCount.current = 0;
    setOverUngrouped(false);

    const payload = parseDraggedDoc(e.dataTransfer) ?? draggingDoc;
    setDraggingDoc(null);
    if (!payload?.fromGroupId || !onGroupsChange) return;

    const sourceGroupId = payload.fromGroupId;
    const sourceGroup = groups.find((g) => g.id === sourceGroupId);
    if (!sourceGroup || sourceGroupId.startsWith("temp-")) return;

    const nextGroups = groups.map((g) => {
      if (g.id !== sourceGroupId) return g;
      const document_ids = g.document_ids.filter((id) => id !== payload.docId);
      return { ...g, document_ids, doc_count: document_ids.length };
    });
    onGroupsChange(nextGroups);
    onReconcileGroupDocs?.(nextGroups);

    const { error } = await removeDocumentFromGroup(sourceGroupId, payload.docId);
    if (error) {
      onGroupsChange((prev) =>
        prev.map((g) => {
          if (g.id !== sourceGroupId || g.document_ids.includes(payload.docId)) return g;
          const document_ids = [...g.document_ids, payload.docId];
          return { ...g, document_ids, doc_count: document_ids.length };
        }),
      );
      toast(error, "error");
    } else {
      toast(`Removed “${payload.title}” from “${sourceGroup.name}”.`);
    }
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-6">
      <header className="flex flex-col gap-3 @md:flex-row @md:items-start @md:justify-between @md:gap-4">
        <div>
          <p className="text-sm leading-relaxed text-muted">
            {docs.length
              ? `${docs.length} ${docs.length === 1 ? "file" : "files"}, ${openCount} open as ${openCount === 1 ? "a tab" : "tabs"}. New files land here: open one to read it. Closing a tab keeps the file here.`
              : "Nothing yet."}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5 @md:flex-col @md:items-end">
          <button type="button" onClick={onAdd} className="rounded-md border border-ink bg-ink px-3 py-1.5 text-xs font-medium text-on-ink transition hover:-translate-y-px">
            {addLabel}
          </button>
          {onAddPapers && (
            <button type="button" onClick={onAddPapers} className={`${ghostButtonClass} py-1 text-xs`}>
              + Add papers
            </button>
          )}
        </div>
      </header>

      {uploads.length > 0 && (
        <section className="mt-5" aria-live="polite">
          <Eyebrow>Coming in</Eyebrow>
          <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
            {uploads.map((u) => (
              <li key={u.key} className="flex items-center gap-3 px-3 py-2.5">
                <span
                  aria-hidden
                  className={`size-2 shrink-0 rounded-full ${u.status === "failed" ? "bg-danger" : u.status === "working" ? "animate-pulse bg-ink" : "bg-line"}`}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{u.name}</span>
                  <span className={`block truncate text-xs ${u.status === "failed" ? "text-danger" : "text-muted"}`}>
                    {u.status === "waiting" ? "Waiting its turn" : (u.note ?? (u.status === "failed" ? "Couldn't add it" : "Working…"))}
                  </span>
                </span>
                {u.status === "failed" && (
                  <span className="flex shrink-0 items-center gap-1 text-xs">
                    <button type="button" onClick={() => onRetry(u.key)} className="rounded-md border border-ink px-2 py-0.5 font-medium transition hover:bg-ink hover:text-on-ink">
                      Retry
                    </button>
                    <button type="button" onClick={() => onDismiss(u.key)} className="rounded px-1.5 py-0.5 text-muted transition hover:text-ink">
                      Dismiss
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {later && (later.later.papers.length > 0 || later.later.links.length > 0) && (
        <div className="mt-5">
          <ToAddSection {...later} />
        </div>
      )}

      {(ungroupedDocs.length > 0 || draggingFromGroup) && (
        <section
          className="mt-5"
          onDragEnter={(e) => {
            if (!draggingFromGroup) return;
            e.preventDefault();
            ungroupedDragCount.current++;
            setOverUngrouped(true);
          }}
          onDragLeave={() => {
            if (!draggingFromGroup) return;
            ungroupedDragCount.current = Math.max(0, ungroupedDragCount.current - 1);
            if (ungroupedDragCount.current === 0) setOverUngrouped(false);
          }}
          onDragOver={(e) => {
            if (!draggingFromGroup) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }}
          onDrop={(e) => void handleDropToUngrouped(e)}
        >
          {(attachedGroups.length > 0 || draggingFromGroup) && (
            <div className="mb-2 flex items-center justify-between gap-2">
              <Eyebrow>Ungrouped files</Eyebrow>
              {canGroup && attachedGroups.length > 0 && ungroupedDocs.length > 0 && !draggingFromGroup && (
                <span className="text-[11px] text-muted">Drag onto a group below</span>
              )}
            </div>
          )}

          {draggingFromGroup && (
            <div
              className={`mb-2 rounded-xl border border-dashed px-3 py-2.5 text-center text-xs transition-colors ${
                overUngrouped ? "border-ink bg-brand-faint font-medium text-ink" : "border-ink/30 text-muted"
              }`}
            >
              {overUngrouped
                ? `Drop “${draggingDoc?.title}” to remove from group`
                : "Drop here to remove from group"}
            </div>
          )}

          {ungroupedDocs.length > 0 && (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {ungroupedDocs.map((d) => {
                const isOpen = open.has(d.id);
                const viewing = isOpen && d.id === activeId;
                const isPaperDoc = paperIds?.has(d.id);
                const isForeignGroupDoc = Boolean(d.fromGroup);
                const isDragging = draggingDoc?.docId === d.id;
                return (
                  <li
                    key={d.id}
                    draggable={canGroup}
                    onDragStart={(e) => {
                      if (!canGroup) return;
                      const payload: DraggedDoc = { docId: d.id, title: d.title, fromGroupId: null };
                      e.dataTransfer.setData(DOC_DRAG_MIME, JSON.stringify(payload));
                      e.dataTransfer.setData("text/plain", d.title);
                      e.dataTransfer.effectAllowed = "move";
                      setDraggingDoc(payload);
                    }}
                    onDragEnd={() => {
                      setDraggingDoc(null);
                      ungroupedDragCount.current = 0;
                      setOverUngrouped(false);
                    }}
                    className={`group flex items-start gap-2 px-3 py-2.5 transition-opacity ${
                      viewing ? "bg-brand-faint" : ""
                    } ${canGroup ? "cursor-grab select-none active:cursor-grabbing" : ""} ${
                      isDragging ? "opacity-45" : ""
                    }`}
                  >
                    {canGroup && (
                      <span
                        aria-hidden
                        title="Drag into a group"
                        className="mt-1 shrink-0 text-muted/50 transition-colors group-hover:text-muted"
                      >
                        <svg width="8" height="12" viewBox="0 0 8 14" fill="currentColor">
                          <circle cx="2" cy="2" r="1" />
                          <circle cx="6" cy="2" r="1" />
                          <circle cx="2" cy="7" r="1" />
                          <circle cx="6" cy="7" r="1" />
                          <circle cx="2" cy="12" r="1" />
                          <circle cx="6" cy="12" r="1" />
                        </svg>
                      </span>
                    )}
                    <span className={`mt-0.5 shrink-0 rounded px-1 font-mono text-xs ${viewing ? "bg-ink text-on-ink" : "border border-ink/30 text-muted"}`}>{d.label}</span>
                    <div className="min-w-0 flex-1">
                      <button type="button" onClick={() => onOpen(d.id)} title={isOpen ? "Show it" : "Open it as a tab"} className="block w-full truncate text-left text-sm font-medium hover:underline">
                        {d.title}
                      </button>
                      <div className="mt-0.5 flex flex-wrap items-center justify-between gap-x-3 text-xs">
                        <span className="text-muted">
                          {[d.hasPdf ? `${d.pageCount} ${d.pageCount === 1 ? "page" : "pages"}` : "No PDF yet", isPaperDoc ? "Paper" : "", viewing ? "Viewing" : isOpen ? "Open tab" : "Closed"]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        <span className="-mr-1.5 flex items-center">
                          {isOpen ? (
                            <button type="button" onClick={() => onCloseTab(d)} title="Close its tab (it stays here)" className="rounded px-1.5 py-0.5 text-muted transition hover:bg-paper hover:text-ink">
                              Close tab
                            </button>
                          ) : (
                            <button type="button" onClick={() => onOpen(d.id)} title="Open it as a tab" className="rounded px-1.5 py-0.5 text-muted transition hover:bg-paper hover:text-ink">
                              Open
                            </button>
                          )}
                          {!isForeignGroupDoc && (
                            <button
                              type="button"
                              onClick={() => onDelete(d)}
                              aria-label={`Delete ${d.title}`}
                              title="Delete it from the session"
                              className="rounded px-1.5 py-0.5 text-muted transition hover:bg-danger/10 hover:text-danger"
                            >
                              Delete
                            </button>
                          )}
                        </span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {sessionId && onGroupsChange && (
        <GroupsPanel
          sessionId={sessionId}
          docs={docs}
          activeId={activeId}
          open={open}
          paperIds={paperIds}
          groups={groups}
          onGroupsChange={onGroupsChange}
          onGroupAttached={onGroupAttached}
          onReconcileGroupDocs={onReconcileGroupDocs}
          onBulkUploadToGroup={onBulkUploadToGroup}
          onStudyGroup={onStudyGroup}
          onOpen={onOpen}
          onCloseTab={onCloseTab}
          onDelete={onDelete}
          draggingDoc={draggingDoc}
          onDragDocChange={setDraggingDoc}
        />
      )}
    </div>
  );
}
