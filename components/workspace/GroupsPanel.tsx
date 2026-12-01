"use client";

import { useEffect, useRef, useState } from "react";
import { buttonClass, ghostButtonClass, inputClass, Eyebrow } from "@/components/ui";
import {
  createGroup,
  deleteGroup,
  attachGroupToSession,
  detachGroupFromSession,
  addDocumentToGroup,
  removeDocumentFromGroup,
  listGroupDocuments,
  listGroups,
  updateGroup,
} from "@/lib/groups";
import type { GroupSummary, SessionDoc } from "@/lib/types";
import { useModal } from "@/components/Modal";

// ---------------------------------------------------------------------------
// Collapsible: animates open/close by measuring real scrollHeight.
// Key fix: we always render children so height is measurable, and we
// set overflow:hidden only while transitioning (not when fully open).
// ---------------------------------------------------------------------------
function Collapsible({ open, children }: { open: boolean; children: React.ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const outer = useRef<HTMLDivElement>(null);
  const raf = useRef<number | null>(null);
  const [transitioning, setTransitioning] = useState(false);

  useEffect(() => {
    if (!outer.current || !inner.current) return;
    const el = outer.current;
    const h = inner.current.scrollHeight;

    // Cancel any in-flight animation frame
    if (raf.current !== null) cancelAnimationFrame(raf.current);

    setTransitioning(true);

    if (open) {
      // Start from 0 → target height
      el.style.maxHeight = "0px";
      el.style.opacity = "0";
      raf.current = requestAnimationFrame(() => {
        el.style.transition = "max-height 260ms cubic-bezier(0.4,0,0.2,1), opacity 200ms ease";
        el.style.maxHeight = `${h}px`;
        el.style.opacity = "1";
        const done = () => {
          el.style.maxHeight = "none"; // let content grow freely after open
          el.style.overflow = "visible";
          setTransitioning(false);
          el.removeEventListener("transitionend", done);
        };
        el.addEventListener("transitionend", done);
      });
    } else {
      // Snap to measured height first, then animate to 0
      el.style.maxHeight = `${h}px`;
      el.style.overflow = "hidden";
      raf.current = requestAnimationFrame(() => {
        el.style.transition = "max-height 220ms cubic-bezier(0.4,0,0.2,1), opacity 180ms ease";
        el.style.maxHeight = "0px";
        el.style.opacity = "0";
        const done = () => {
          setTransitioning(false);
          el.removeEventListener("transitionend", done);
        };
        el.addEventListener("transitionend", done);
      });
    }

    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div
      ref={outer}
      style={{
        maxHeight: open ? "none" : "0px",
        overflow: open && !transitioning ? "visible" : "hidden",
        opacity: open ? 1 : 0,
      }}
    >
      <div ref={inner}>{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// GroupsPanel
// ---------------------------------------------------------------------------
type Props = {
  sessionId: string;
  docs: SessionDoc[];
  initialGroups: GroupSummary[];
  onBulkUploadToGroup?: (groupId: string, files: File[]) => Promise<void> | void;
};

export function GroupsPanel({ sessionId, docs, initialGroups, onBulkUploadToGroup }: Props) {
  const [groups, setGroups] = useState<GroupSummary[]>(initialGroups);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [savingNew, setSavingNew] = useState(false); // prevents double-create
  const [error, setError] = useState<string | null>(null);
  const [managing, setManaging] = useState<GroupSummary | null>(null);

  const attached = groups.filter((g) => g.session_ids.includes(sessionId));
  const unattached = groups.filter((g) => !g.session_ids.includes(sessionId));

  // ---- Create ----------------------------------------------------------------
  async function handleCreate() {
    const name = newName.trim();
    if (!name || savingNew) return;
    setSavingNew(true);
    setError(null);

    // Optimistic: show placeholder immediately
    const tempId = `temp-${Date.now()}`;
    const optimistic: GroupSummary = {
      id: tempId,
      user_id: "",
      name,
      description: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      doc_count: 0,
      session_ids: [sessionId],
    };
    setGroups((prev) => [optimistic, ...prev]);
    setNewName("");
    setCreating(false);

    try {
      const { data, error: err } = await createGroup(name);
      if (err || !data) {
        // Roll back
        setGroups((prev) => prev.filter((g) => g.id !== tempId));
        setError(err ?? "Couldn't create group.");
        setCreating(true);
        setNewName(name);
        return;
      }
      await attachGroupToSession(sessionId, data.id);
      // Replace placeholder with real row
      setGroups((prev) =>
        prev.map((g) =>
          g.id === tempId ? { ...data, doc_count: 0, session_ids: [sessionId] } : g,
        ),
      );
    } finally {
      setSavingNew(false);
    }
  }

  // ---- Attach ----------------------------------------------------------------
  async function handleAttach(group: GroupSummary) {
    // Optimistic
    setGroups((prev) =>
      prev.map((g) =>
        g.id === group.id ? { ...g, session_ids: [...g.session_ids, sessionId] } : g,
      ),
    );
    const { error: err } = await attachGroupToSession(sessionId, group.id);
    if (err) {
      // Roll back
      setGroups((prev) =>
        prev.map((g) =>
          g.id === group.id
            ? { ...g, session_ids: g.session_ids.filter((s) => s !== sessionId) }
            : g,
        ),
      );
      setError(err);
    }
  }

  // ---- Detach ----------------------------------------------------------------
  async function handleDetach(group: GroupSummary) {
    // Optimistic
    setGroups((prev) =>
      prev.map((g) =>
        g.id === group.id
          ? { ...g, session_ids: g.session_ids.filter((s) => s !== sessionId) }
          : g,
      ),
    );
    const { error: err } = await detachGroupFromSession(sessionId, group.id);
    if (err) {
      // Roll back
      setGroups((prev) =>
        prev.map((g) =>
          g.id === group.id ? { ...g, session_ids: [...g.session_ids, sessionId] } : g,
        ),
      );
      setError(err);
    }
  }

  // ---- Delete ----------------------------------------------------------------
  async function handleDelete(group: GroupSummary) {
    if (!confirm(`Delete group "${group.name}"? This removes it from all sessions.`)) return;
    // Optimistic
    setGroups((prev) => prev.filter((g) => g.id !== group.id));
    const { error: err } = await deleteGroup(group.id);
    if (err) {
      setGroups((prev) => [group, ...prev]); // restore
      setError(err);
    }
  }

  async function refreshGroups() {
    const updated = await listGroups();
    setGroups(updated);
  }

  return (
    <div className="mt-7 border-t border-line pt-5">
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
        <div className="mt-3 flex gap-2 pb-1">
          <input
            autoFocus
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handleCreate();
              if (e.key === "Escape") {
                setCreating(false);
                setNewName("");
              }
            }}
            placeholder="e.g. Week 3 notes"
            disabled={savingNew}
            className={`${inputClass} flex-1 py-1.5 text-sm`}
          />
          <button
            type="button"
            onClick={handleCreate}
            disabled={!newName.trim() || savingNew}
            className={`${buttonClass} py-1.5 text-sm min-w-[72px]`}
          >
            {savingNew ? "…" : "Create"}
          </button>
        </div>
      </Collapsible>

      {error && (
        <p className="mt-2 text-xs text-danger animate-pop">{error}</p>
      )}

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
              onBulkUpload={
                onBulkUploadToGroup
                  ? async (files) => {
                      await onBulkUploadToGroup(g.id, files);
                      await refreshGroups();
                    }
                  : undefined
              }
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
                    {g.doc_count} {g.doc_count === 1 ? "chapter" : "chapters"} ·{" "}
                    {g.session_ids.length}{" "}
                    {g.session_ids.length === 1 ? "session" : "sessions"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => handleAttach(g)}
                  className="shrink-0 rounded-md border border-ink px-2 py-0.5 text-xs font-medium transition-colors hover:bg-ink hover:text-on-ink"
                >
                  Attach
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {attached.length === 0 && unattached.length === 0 && !creating && (
        <p className="mt-3 text-xs text-muted italic">
          No groups yet. Create one to share chapters across sessions.
        </p>
      )}

      {managing && (
        <ManageGroupDialog
          group={managing}
          docs={docs}
          onClose={() => {
            setManaging(null);
            refreshGroups();
          }}
          onBulkUpload={
            onBulkUploadToGroup
              ? async (files) => {
                  await onBulkUploadToGroup(managing.id, files);
                  await refreshGroups();
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Individual attached-group row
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
  onBulkUpload?: (files: File[]) => Promise<void> | void;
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
    const files = Array.from(e.dataTransfer.files).filter(
      (f) => f.type === "application/pdf",
    );
    if (files.length && onBulkUpload) onBulkUpload(files);
  }

  function onDragEnter(e: React.DragEvent) {
    e.preventDefault();
    dragCount.current++;
    setDragging(true);
  }

  function onDragLeave() {
    dragCount.current = Math.max(0, dragCount.current - 1);
    if (dragCount.current === 0) setDragging(false);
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
            className="text-muted shrink-0"
            style={{
              transform: expanded ? "rotate(90deg)" : "rotate(0deg)",
              transition: "transform 200ms ease",
            }}
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{group.name}</span>
            <span className="text-xs text-muted">
              {group.doc_count} {group.doc_count === 1 ? "chapter" : "chapters"} ·{" "}
              {group.session_ids.length}{" "}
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
                className="rounded px-2 py-0.5 text-xs text-muted transition-colors hover:bg-paper hover:text-ink"
              >
                Upload
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onManage}
            className="rounded px-2 py-0.5 text-xs text-muted transition-colors hover:bg-paper hover:text-ink"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={onDetach}
            className="rounded px-2 py-0.5 text-xs text-muted transition-colors hover:bg-paper hover:text-ink"
          >
            Detach
          </button>
          <button
            type="button"
            onClick={onDelete}
            className="rounded px-2 py-0.5 text-xs text-danger transition-colors hover:bg-danger/10"
          >
            Delete
          </button>
        </div>
      </div>

      {/* Collapsible body */}
      <Collapsible open={expanded}>
        <div
          className="mx-3 mb-3 rounded-lg border-2 border-dashed transition-colors duration-150"
          style={{
            borderColor: dragging ? "var(--ink)" : "transparent",
            background: dragging ? "var(--brand-faint)" : undefined,
          }}
          onDrop={onDrop}
          onDragEnter={onDragEnter}
          onDragLeave={onDragLeave}
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }}
        >
          {dragging ? (
            <div className="flex flex-col items-center justify-center gap-1 px-4 py-6 text-center pointer-events-none">
              <UploadIcon size={28} className="text-ink" />
              <span className="text-sm font-medium">
                Drop PDFs into <strong>{group.name}</strong>
              </span>
            </div>
          ) : inGroup.length === 0 ? (
            <button
              type="button"
              className="flex w-full flex-col items-center gap-1 px-4 py-5 text-center rounded-lg border border-dashed border-line hover:border-ink hover:bg-paper transition-colors"
              onClick={() => onBulkUpload && fileInput.current?.click()}
            >
              <UploadIcon size={22} className="text-muted" />
              <span className="text-xs text-muted">
                Drop PDFs here or{" "}
                <span className="underline underline-offset-2">click to upload</span>
              </span>
            </button>
          ) : (
            <ul className="space-y-0.5 px-1 py-1">
              {inGroup.map((d) => (
                <li
                  key={d.id}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-paper transition-colors"
                >
                  <span className="rounded border border-ink/20 px-1 font-mono text-[10px] shrink-0 text-muted">
                    {d.label}
                  </span>
                  <span className="flex-1 min-w-0 truncate text-xs">{d.title}</span>
                  <span className="shrink-0 text-xs text-muted">{d.pageCount}p</span>
                </li>
              ))}
              {onBulkUpload && (
                <li>
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    className="w-full text-left px-2 py-1.5 text-xs text-muted hover:text-ink transition-colors rounded-md hover:bg-paper"
                  >
                    + Add more PDFs
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>

        <button
          type="button"
          onClick={onManage}
          className="mx-3 mb-3 text-xs text-muted underline underline-offset-2 hover:text-ink transition-colors"
        >
          Manage chapters in this group →
        </button>
      </Collapsible>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Manage dialog
// ---------------------------------------------------------------------------
function ManageGroupDialog({
  group,
  docs,
  onClose,
  onBulkUpload,
}: {
  group: GroupSummary;
  docs: SessionDoc[];
  onClose: () => void;
  onBulkUpload?: (files: File[]) => Promise<void> | void;
}) {
  const [name, setName] = useState(group.name);
  // Optimistic checkbox state: locally toggled immediately, synced with DB on open
  const [inGroup, setInGroup] = useState<Set<string>>(
    new Set(docs.filter((d) => d.groupId === group.id).map((d) => d.id)),
  );
  useEffect(() => {
    let cancelled = false;
    listGroupDocuments(group.id).then((rows) => {
      if (!cancelled) setInGroup(new Set(rows.map((r) => r.document_id)));
    });
    return () => {
      cancelled = true;
    };
  }, [group.id]);
  const [pendingToggles, setPendingToggles] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [draggingDialog, setDraggingDialog] = useState(false);
  const dragCountDlg = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const dialogRef = useModal(true, onClose, { closeOnEscape: true });

  // Toggle is instant (optimistic); server call runs in background
  async function handleToggle(doc: SessionDoc) {
    // Prevent concurrent toggle of the same doc
    if (pendingToggles.has(doc.id)) return;

    const wasIn = inGroup.has(doc.id);
    // Apply optimistically
    setInGroup((prev) => {
      const next = new Set(prev);
      if (wasIn) next.delete(doc.id);
      else next.add(doc.id);
      return next;
    });
    setPendingToggles((prev) => new Set([...prev, doc.id]));

    const { error: err } = wasIn
      ? await removeDocumentFromGroup(group.id, doc.id)
      : await addDocumentToGroup(group.id, doc.id, inGroup.size);

    if (err) {
      // Roll back
      setInGroup((prev) => {
        const next = new Set(prev);
        if (wasIn) next.add(doc.id);
        else next.delete(doc.id);
        return next;
      });
      setError(err);
    }

    setPendingToggles((prev) => {
      const next = new Set(prev);
      next.delete(doc.id);
      return next;
    });
  }

  async function handleRename() {
    const trimmed = name.trim();
    if (!trimmed || trimmed === group.name) return;
    const { error: err } = await updateGroup(group.id, { name: trimmed });
    if (err) setError(err);
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    dragCountDlg.current = 0;
    setDraggingDialog(false);
    const files = Array.from(e.dataTransfer.files).filter(
      (f) => f.type === "application/pdf",
    );
    if (files.length && onBulkUpload) {
      onBulkUpload(files);
      onClose(); // close dialog so user sees upload progress in Files
    }
  }

  return (
    <div
      className="animate-fade fixed inset-0 z-60 flex items-center justify-center bg-scrim p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mgd-title"
        className="animate-pop flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-ink bg-panel shadow-hard"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4 border-b border-line">
          <div className="flex-1 min-w-0">
            <Eyebrow>Manage group</Eyebrow>
            <input
              id="mgd-title"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={handleRename}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
              className="mt-1 w-full bg-transparent font-serif text-xl outline-none focus:underline focus:underline-offset-2"
            />
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-paper transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          <p className="text-xs text-muted">
            Check which chapters belong to <strong>{group.name}</strong>. They'll appear in every
            session this group is attached to.
          </p>

          {/* Drag-drop / upload strip */}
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
                  if (files.length) {
                    onBulkUpload(files);
                    onClose();
                  }
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                className="flex w-full items-center gap-2 rounded-lg border-2 border-dashed px-3 py-2.5 text-xs text-muted transition-colors hover:border-ink hover:bg-paper hover:text-ink"
                style={{
                  borderColor: draggingDialog ? "var(--ink)" : undefined,
                  background: draggingDialog ? "var(--brand-faint)" : undefined,
                }}
                onClick={() => fileInput.current?.click()}
                onDrop={handleDrop}
                onDragEnter={(e) => {
                  e.preventDefault();
                  dragCountDlg.current++;
                  setDraggingDialog(true);
                }}
                onDragLeave={() => {
                  dragCountDlg.current = Math.max(0, dragCountDlg.current - 1);
                  if (dragCountDlg.current === 0) setDraggingDialog(false);
                }}
                onDragOver={(e) => e.preventDefault()}
              >
                <UploadIcon size={16} className="shrink-0" />
                <span>
                  {draggingDialog
                    ? "Drop to upload into this group"
                    : "Drag PDFs here or click to bulk upload"}
                </span>
              </button>
            </>
          )}

          {/* Chapter list */}
          {docs.length === 0 ? (
            <p className="text-sm text-muted py-4 text-center">No chapters in this session yet.</p>
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line overflow-hidden">
              {docs.map((d) => {
                const checked = inGroup.has(d.id);
                const pending = pendingToggles.has(d.id);
                return (
                  <li key={d.id}>
                    <label
                      className={`flex cursor-pointer items-center gap-3 px-3 py-2.5 select-none transition-colors ${
                        pending ? "opacity-60" : "hover:bg-paper"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggle(d)}
                        disabled={pending}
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

// ---------------------------------------------------------------------------
// Shared icon
// ---------------------------------------------------------------------------
function UploadIcon({ size, className }: { size: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className={className}
    >
      <path
        d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8-4-4m0 0L8 8m4-4v12"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
