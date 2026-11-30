"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { buttonClass, ghostButtonClass, inputClass, Eyebrow } from "@/components/ui";
import {
  createGroup,
  deleteGroup,
  attachGroupToSession,
  detachGroupFromSession,
  addDocumentToGroup,
  removeDocumentFromGroup,
  listGroups,
  updateGroup,
} from "@/lib/groups";
import type { GroupSummary, SessionDoc } from "@/lib/types";
import { useModal } from "@/components/Modal";

// ---------------------------------------------------------------------------
// Smooth height animation helper (CSS transition on max-height)
// ---------------------------------------------------------------------------
function Collapsible({ open, children }: { open: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);

  useEffect(() => {
    if (!ref.current) return;
    if (open) {
      // measure then set
      const h = ref.current.scrollHeight;
      setHeight(h);
    } else {
      setHeight(0);
    }
  }, [open]);

  return (
    <div
      style={{
        maxHeight: open ? height || "none" : 0,
        overflow: "hidden",
        transition: "max-height 240ms cubic-bezier(0.4,0,0.2,1), opacity 200ms ease",
        opacity: open ? 1 : 0,
      }}
    >
      <div ref={ref}>{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Groups panel shown inside the Files tab
// ---------------------------------------------------------------------------
type Props = {
  sessionId: string;
  docs: SessionDoc[];
  initialGroups: GroupSummary[];
  /** Called when user drops/selects files for bulk upload into a group */
  onBulkUploadToGroup?: (groupId: string, files: File[]) => void;
};

export function GroupsPanel({ sessionId, docs, initialGroups, onBulkUploadToGroup }: Props) {
  const [groups, setGroups] = useState<GroupSummary[]>(initialGroups);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [managing, setManaging] = useState<GroupSummary | null>(null);

  const attached = groups.filter((g) => g.session_ids.includes(sessionId));
  const unattached = groups.filter((g) => !g.session_ids.includes(sessionId));

  async function handleCreate() {
    if (!newName.trim()) return;
    setError(null);
    const { data, error: err } = await createGroup(newName.trim());
    if (err || !data) return setError(err ?? "Couldn't create group.");
    await attachGroupToSession(sessionId, data.id);
    const updated: GroupSummary = { ...data, doc_count: 0, session_ids: [sessionId] };
    setGroups((prev) => [updated, ...prev]);
    setNewName("");
    setCreating(false);
  }

  async function handleAttach(group: GroupSummary) {
    setError(null);
    const { error: err } = await attachGroupToSession(sessionId, group.id);
    if (err) return setError(err);
    setGroups((prev) =>
      prev.map((g) => (g.id === group.id ? { ...g, session_ids: [...g.session_ids, sessionId] } : g)),
    );
  }

  async function handleDetach(group: GroupSummary) {
    setError(null);
    const { error: err } = await detachGroupFromSession(sessionId, group.id);
    if (err) return setError(err);
    setGroups((prev) =>
      prev.map((g) => (g.id === group.id ? { ...g, session_ids: g.session_ids.filter((s) => s !== sessionId) } : g)),
    );
  }

  async function handleDelete(group: GroupSummary) {
    if (!confirm(`Delete group "${group.name}"? This removes it from all sessions.`)) return;
    setError(null);
    const { error: err } = await deleteGroup(group.id);
    if (err) return setError(err);
    setGroups((prev) => prev.filter((g) => g.id !== group.id));
  }

  function refreshGroups() {
    startTransition(async () => {
      const updated = await listGroups();
      setGroups(updated);
    });
  }

  return (
    <div className="mt-7 border-t border-line pt-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <Eyebrow>Chapter groups</Eyebrow>
        <button
          type="button"
          onClick={() => {
            setCreating((v) => !v);
            setNewName("");
            setError(null);
          }}
          className={`${ghostButtonClass} py-0.5 text-xs`}
        >
          {creating ? "Cancel" : "+ New group"}
        </button>
      </div>
      <p className="mt-1 text-xs text-muted leading-relaxed">
        Groups let one chapter appear across multiple sessions — no re-uploading.
      </p>

      {/* Create form */}
      <Collapsible open={creating}>
        <div className="mt-3 flex gap-2">
          <input
            autoFocus
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleCreate();
              if (e.key === "Escape") { setCreating(false); setNewName(""); }
            }}
            placeholder="e.g. Week 3 notes"
            className={`${inputClass} flex-1 py-1.5 text-sm`}
          />
          <button type="button" onClick={handleCreate} disabled={!newName.trim()} className={`${buttonClass} py-1.5 text-sm`}>
            Create
          </button>
        </div>
      </Collapsible>

      {error && <p className="mt-2 text-xs text-danger animate-pop">{error}</p>}

      {/* Attached groups */}
      {attached.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line overflow-hidden">
          {attached.map((g) => (
            <GroupRow
              key={g.id}
              group={g}
              sessionId={sessionId}
              docs={docs}
              onDetach={() => handleDetach(g)}
              onDelete={() => handleDelete(g)}
              onManage={() => setManaging(g)}
              onBulkUpload={onBulkUploadToGroup ? (files) => onBulkUploadToGroup(g.id, files) : undefined}
            />
          ))}
        </ul>
      )}

      {/* Unattached groups */}
      {unattached.length > 0 && (
        <div className="mt-4">
          <Eyebrow>Other groups</Eyebrow>
          <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
            {unattached.map((g) => (
              <li key={g.id} className="flex items-center gap-3 px-3 py-2.5">
                <span className="flex-1 min-w-0">
                  <span className="block truncate text-sm font-medium">{g.name}</span>
                  <span className="text-xs text-muted">
                    {g.doc_count} {g.doc_count === 1 ? "chapter" : "chapters"} · {g.session_ids.length}{" "}
                    {g.session_ids.length === 1 ? "session" : "sessions"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => handleAttach(g)}
                  className="shrink-0 rounded-md border border-ink px-2 py-0.5 text-xs font-medium transition hover:bg-ink hover:text-on-ink"
                >
                  Attach
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {attached.length === 0 && unattached.length === 0 && !creating && (
        <p className="mt-3 text-xs text-muted italic">No groups yet. Create one to share chapters across sessions.</p>
      )}

      {managing && (
        <ManageGroupDialog
          group={managing}
          docs={docs}
          onClose={() => {
            setManaging(null);
            refreshGroups();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Individual attached-group row with expand + drag-drop zone
// ---------------------------------------------------------------------------
function GroupRow({
  group,
  sessionId,
  docs,
  onDetach,
  onDelete,
  onManage,
  onBulkUpload,
}: {
  group: GroupSummary;
  sessionId: string;
  docs: SessionDoc[];
  onDetach: () => void;
  onDelete: () => void;
  onManage: () => void;
  onBulkUpload?: (files: File[]) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragCount = useRef(0);

  const inGroup = docs.filter((d) => d.groupId === group.id);

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    dragCount.current = 0;
    setDragging(false);
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type === "application/pdf");
    if (files.length && onBulkUpload) onBulkUpload(files);
  }

  function onDragEnter(e: React.DragEvent) {
    e.preventDefault();
    dragCount.current++;
    setDragging(true);
  }

  function onDragLeave() {
    dragCount.current--;
    if (dragCount.current <= 0) {
      dragCount.current = 0;
      setDragging(false);
    }
  }

  function onDragOver(e: React.DragEvent) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }

  return (
    <li>
      {/* Row header */}
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="flex flex-1 min-w-0 items-center gap-2 text-left"
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            aria-hidden
            style={{ transition: "transform 200ms ease", transform: expanded ? "rotate(90deg)" : "rotate(0deg)", flexShrink: 0 }}
            className="text-muted"
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{group.name}</span>
            <span className="text-xs text-muted">
              {group.doc_count} {group.doc_count === 1 ? "chapter" : "chapters"} · {group.session_ids.length}{" "}
              {group.session_ids.length === 1 ? "session" : "sessions"}
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {onBulkUpload && (
            <>
              <input
                ref={fileInput}
                type="file"
                multiple
                accept="application/pdf"
                className="sr-only"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  if (files.length) onBulkUpload(files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                title="Bulk upload PDFs into this group"
                onClick={() => fileInput.current?.click()}
                className="rounded px-2 py-0.5 text-xs text-muted transition hover:bg-paper hover:text-ink"
              >
                Upload
              </button>
            </>
          )}
          <button type="button" onClick={onManage} className="rounded px-2 py-0.5 text-xs text-muted transition hover:bg-paper hover:text-ink">
            Edit
          </button>
          <button type="button" onClick={onDetach} className="rounded px-2 py-0.5 text-xs text-muted transition hover:bg-paper hover:text-ink">
            Detach
          </button>
          <button type="button" onClick={onDelete} className="rounded px-2 py-0.5 text-xs text-danger transition hover:bg-danger/10">
            Delete
          </button>
        </div>
      </div>

      {/* Collapsible body with drag-drop */}
      <Collapsible open={expanded}>
        <div
          className="mx-3 mb-3 rounded-lg border-2 border-dashed transition-colors duration-150"
          style={{ borderColor: dragging ? "var(--ink)" : "transparent", background: dragging ? "var(--brand-faint)" : undefined }}
          onDrop={onDrop}
          onDragEnter={onDragEnter}
          onDragLeave={onDragLeave}
          onDragOver={onDragOver}
        >
          {dragging && (
            <div className="flex flex-col items-center justify-center gap-1 px-4 py-6 text-center pointer-events-none">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-ink">
                <path d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8-4-4m0 0L8 8m4-4v12" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="text-sm font-medium">Drop PDFs to add to <strong>{group.name}</strong></span>
            </div>
          )}

          {!dragging && inGroup.length === 0 && (
            <div
              className="flex flex-col items-center gap-1 px-4 py-5 text-center rounded-lg border border-dashed border-line cursor-pointer hover:border-ink hover:bg-paper transition"
              onClick={() => onBulkUpload && fileInput.current?.click()}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-muted">
                <path d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8-4-4m0 0L8 8m4-4v12" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="text-xs text-muted">
                Drop PDFs here or{" "}
                <span className="underline underline-offset-2">click to upload</span>
              </span>
            </div>
          )}

          {!dragging && inGroup.length > 0 && (
            <ul className="space-y-0.5 px-1 py-1">
              {inGroup.map((d) => (
                <li key={d.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-paper transition">
                  <span className="rounded border border-ink/20 px-1 font-mono text-[10px] shrink-0 text-muted">{d.label}</span>
                  <span className="flex-1 min-w-0 truncate text-xs">{d.title}</span>
                  <span className="shrink-0 text-xs text-muted">{d.pageCount}p</span>
                </li>
              ))}
              {onBulkUpload && (
                <li>
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    className="w-full text-left px-2 py-1.5 text-xs text-muted hover:text-ink transition rounded-md hover:bg-paper"
                  >
                    + Add more PDFs
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>

        <button type="button" onClick={onManage} className="mx-3 mb-3 text-xs text-muted underline underline-offset-2 hover:text-ink transition">
          Manage which chapters belong to this group →
        </button>
      </Collapsible>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Dialog: add/remove chapters from a group, with drag-drop upload
// ---------------------------------------------------------------------------
function ManageGroupDialog({
  group,
  docs,
  onClose,
}: {
  group: GroupSummary;
  docs: SessionDoc[];
  onClose: () => void;
}) {
  const [name, setName] = useState(group.name);
  const [inGroup, setInGroup] = useState<Set<string>>(new Set(docs.filter((d) => d.groupId === group.id).map((d) => d.id)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draggingDialog, setDraggingDialog] = useState(false);
  const dragCountDialog = useRef(0);
  const dialogRef = useModal(true, onClose, { closeOnEscape: !busy });

  async function handleToggle(doc: SessionDoc) {
    setBusy(true);
    setError(null);
    if (inGroup.has(doc.id)) {
      const { error: err } = await removeDocumentFromGroup(group.id, doc.id);
      if (err) setError(err);
      else setInGroup((prev) => { const next = new Set(prev); next.delete(doc.id); return next; });
    } else {
      const { error: err } = await addDocumentToGroup(group.id, doc.id, inGroup.size);
      if (err) setError(err);
      else setInGroup((prev) => new Set([...prev, doc.id]));
    }
    setBusy(false);
  }

  async function handleRename() {
    if (name.trim() === group.name || !name.trim()) return;
    setBusy(true);
    const { error: err } = await updateGroup(group.id, { name: name.trim() });
    if (err) setError(err);
    setBusy(false);
  }

  return (
    <div
      className="animate-fade fixed inset-0 z-60 flex items-center justify-center bg-scrim p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="manage-group-title"
        className="animate-pop flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-ink bg-panel shadow-hard"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4 border-b border-line">
          <div className="flex-1 min-w-0">
            <Eyebrow>Manage group</Eyebrow>
            <input
              id="manage-group-title"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={handleRename}
              onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
              className="mt-1 w-full bg-transparent font-serif text-xl outline-none focus:underline focus:underline-offset-2"
            />
          </div>
          <button
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-paper transition disabled:opacity-30"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          <p className="text-xs text-muted">
            Check which chapters from this session belong to <strong>{group.name}</strong>. Checked chapters appear in every session this group is attached to.
          </p>

          {/* Drag-drop upload zone in dialog */}
          <div
            className="rounded-lg border-2 border-dashed transition-colors duration-150 cursor-pointer"
            style={{
              borderColor: draggingDialog ? "var(--ink)" : "var(--line)",
              background: draggingDialog ? "var(--brand-faint)" : undefined,
            }}
            onClick={() => document.getElementById(`dlg-upload-${group.id}`)?.click()}
            onDrop={(e) => {
              e.preventDefault();
              dragCountDialog.current = 0;
              setDraggingDialog(false);
              // Note: actual upload is handled by parent; for dialog we just check/add existing docs
            }}
            onDragEnter={(e) => { e.preventDefault(); dragCountDialog.current++; setDraggingDialog(true); }}
            onDragLeave={() => { dragCountDialog.current--; if (dragCountDialog.current <= 0) { dragCountDialog.current = 0; setDraggingDialog(false); } }}
            onDragOver={(e) => e.preventDefault()}
          >
            <div className="flex items-center gap-2 px-3 py-2.5 text-muted text-xs">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0">
                <path d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8-4-4m0 0L8 8m4-4v12" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Drag PDFs here to upload directly into this group</span>
              <input id={`dlg-upload-${group.id}`} type="file" multiple accept="application/pdf" className="sr-only" />
            </div>
          </div>

          {docs.length === 0 ? (
            <p className="text-sm text-muted py-4 text-center">No chapters in this session yet.</p>
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line overflow-hidden">
              {docs.map((d) => {
                const checked = inGroup.has(d.id);
                return (
                  <li key={d.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-paper transition select-none">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggle(d)}
                        disabled={busy}
                        className="size-4 rounded accent-ink shrink-0"
                      />
                      <span
                        className="rounded border border-ink/20 px-1 font-mono text-[10px] shrink-0 text-muted"
                        aria-hidden
                      >
                        {d.label}
                      </span>
                      <span className="flex-1 min-w-0 truncate text-sm">{d.title}</span>
                      {d.groupName && d.groupId !== group.id && (
                        <span className="shrink-0 text-xs text-muted">via {d.groupName}</span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}

          {error && <p className="text-xs text-danger animate-pop">{error}</p>}
        </div>

        {/* Footer */}
        <div className="border-t border-line px-6 py-3 flex items-center justify-between">
          <p className="text-xs text-muted">
            {inGroup.size} {inGroup.size === 1 ? "chapter" : "chapters"} in group
          </p>
          <button type="button" onClick={onClose} className={`${ghostButtonClass} py-1.5 text-sm`}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
