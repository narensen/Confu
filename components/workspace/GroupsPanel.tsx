"use client";

import { type Dispatch, type FormEvent, type SetStateAction, useEffect, useMemo, useRef, useState } from "react";
import { buttonClass, ghostButtonClass, inputClass, Eyebrow } from "@/components/ui";
import { Modal } from "@/components/Modal";
import { ask, toast } from "@/components/dialogs";
import {
  createGroupForSession,
  deleteGroup,
  attachGroupToSession,
  detachGroupFromSession,
  addDocumentToGroup,
  removeDocumentFromGroup,
  listGroupDocuments,
  updateGroup,
} from "@/lib/groups";
import type { GroupSummary, SessionDoc } from "@/lib/types";

export const DOC_DRAG_MIME = "application/x-confu-doc";

export type DraggedDoc = {
  docId: string;
  title: string;
  fromGroupId: string | null;
};

export function parseDraggedDoc(dt: DataTransfer): DraggedDoc | null {
  try {
    const raw = dt.getData(DOC_DRAG_MIME);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DraggedDoc>;
    if (typeof parsed.docId !== "string" || typeof parsed.title !== "string") return null;
    return {
      docId: parsed.docId,
      title: parsed.title,
      fromGroupId: typeof parsed.fromGroupId === "string" ? parsed.fromGroupId : null,
    };
  } catch {
    return null;
  }
}

function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

function hasFileDrag(dt: DataTransfer): boolean {
  return Array.from(dt.types).includes("Files");
}

function hasDocDrag(dt: DataTransfer, draggingDoc: DraggedDoc | null): boolean {
  return Boolean(draggingDoc) || Array.from(dt.types).includes(DOC_DRAG_MIME);
}

// Smooth height transition using globals.css `.disclosure` (no mount flash, no hidden tab-stops).
function Disclosure({ open, children }: { open: boolean; children: React.ReactNode }) {
  return (
    <div className="disclosure" data-open={open ? "true" : "false"} aria-hidden={!open}>
      <div inert={!open}>{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// GroupsPanel
// ---------------------------------------------------------------------------
type Props = {
  sessionId: string;
  docs: SessionDoc[];
  activeId: string | null;
  open: Set<string>;
  paperIds?: Set<string>;
  groups: GroupSummary[];
  onGroupsChange: Dispatch<SetStateAction<GroupSummary[]>>;
  onGroupAttached?: (groupId: string) => Promise<void>;
  onReconcileGroupDocs?: (nextGroups: GroupSummary[]) => void;
  onBulkUploadToGroup?: (groupId: string, files: File[]) => Promise<void> | void;
  onStudyGroup?: (group: GroupSummary, mode: "quiz" | "synthesize") => void;
  onOpen: (docId: string) => void;
  onCloseTab: (doc: SessionDoc) => void;
  onDelete: (doc: SessionDoc) => void;
  draggingDoc?: DraggedDoc | null;
  onDragDocChange?: (doc: DraggedDoc | null) => void;
};

export function GroupsPanel({
  sessionId,
  docs,
  activeId,
  open,
  paperIds,
  groups,
  onGroupsChange,
  onGroupAttached,
  onReconcileGroupDocs,
  onBulkUploadToGroup,
  onStudyGroup,
  onOpen,
  onCloseTab,
  onDelete,
  draggingDoc = null,
  onDragDocChange,
}: Props) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [savingNew, setSavingNew] = useState(false);
  const creatingLock = useRef(false); // synchronous guard: makes double-create impossible
  const createInputRef = useRef<HTMLInputElement>(null);
  const busyGroupIds = useRef(new Set<string>());
  const [error, setError] = useState<string | null>(null);
  const [managingId, setManagingId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [overUnattachedId, setOverUnattachedId] = useState<string | null>(null);

  const groupsRef = useRef(groups);
  useEffect(() => {
    groupsRef.current = groups;
  }, [groups]);

  // Focus the create input only when the form opens (never while collapsed/inert).
  useEffect(() => {
    if (!creating) return;
    const raf = requestAnimationFrame(() => createInputRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [creating]);

  const attached = useMemo(() => groups.filter((g) => g.session_ids.includes(sessionId)), [groups, sessionId]);
  const unattached = useMemo(() => groups.filter((g) => !g.session_ids.includes(sessionId)), [groups, sessionId]);
  const docById = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  const attachedCountByDoc = useMemo(() => {
    const counts = new Map<string, number>();
    for (const g of attached) {
      for (const docId of g.document_ids) {
        counts.set(docId, (counts.get(docId) ?? 0) + 1);
      }
    }
    return counts;
  }, [attached]);

  const groupNamesByDoc = useMemo(() => {
    const map = new Map<string, { id: string; name: string }[]>();
    for (const g of attached) {
      for (const docId of g.document_ids) {
        const list = map.get(docId) ?? [];
        list.push({ id: g.id, name: g.name });
        map.set(docId, list);
      }
    }
    return map;
  }, [attached]);

  const managing = managingId ? (groups.find((g) => g.id === managingId) ?? null) : null;

  function setExpanded(groupId: string, value: boolean) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (value) next.add(groupId);
      else next.delete(groupId);
      return next;
    });
  }

  function toggleExpanded(groupId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  // ---- Create ----------------------------------------------------------------
  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (creatingLock.current) return;
    const name = newName.trim();
    if (!name) return;

    creatingLock.current = true;
    setSavingNew(true);
    setError(null);

    const tempId = `temp-${crypto.randomUUID()}`;
    const now = new Date().toISOString();
    const optimistic: GroupSummary = {
      id: tempId,
      user_id: "",
      name,
      description: null,
      created_at: now,
      updated_at: now,
      doc_count: 0,
      document_ids: [],
      session_ids: [sessionId],
    };

    onGroupsChange((prev) => [optimistic, ...prev]);
    setNewName("");
    setCreating(false);

    try {
      const { data, error: err } = await createGroupForSession(sessionId, name);
      if (err || !data) {
        onGroupsChange((prev) => prev.filter((g) => g.id !== tempId));
        setError(err ?? "Couldn't create group.");
        setCreating(true);
        setNewName(name);
        return;
      }
      onGroupsChange((prev) => {
        const withoutDup = prev.filter((g) => g.id !== data.id);
        const hasTemp = withoutDup.some((g) => g.id === tempId);
        return hasTemp ? withoutDup.map((g) => (g.id === tempId ? data : g)) : [data, ...withoutDup];
      });
      setExpanded(data.id, true);
    } catch {
      onGroupsChange((prev) => prev.filter((g) => g.id !== tempId));
      setError("Couldn't create group. Try again.");
      setCreating(true);
      setNewName(name);
    } finally {
      creatingLock.current = false;
      setSavingNew(false);
    }
  }

  // ---- Drop an existing PDF into a group (add or move between groups) --------
  async function handleDropDocIntoGroup(targetGroup: GroupSummary, payload: DraggedDoc, copy = false) {
    if (targetGroup.id.startsWith("temp-")) return;
    const alreadyInTarget = targetGroup.document_ids.includes(payload.docId);
    const sourceGroupId = payload.fromGroupId && payload.fromGroupId !== targetGroup.id ? payload.fromGroupId : null;
    const shouldMove = Boolean(sourceGroupId && !copy);

    if (alreadyInTarget && !shouldMove) return;

    const prevGroups = groupsRef.current;
    const nextGroups = prevGroups.map((g) => {
      if (g.id === targetGroup.id) {
        const document_ids = g.document_ids.includes(payload.docId)
          ? g.document_ids
          : [...g.document_ids, payload.docId];
        return { ...g, document_ids, doc_count: document_ids.length };
      }
      if (shouldMove && g.id === sourceGroupId) {
        const document_ids = g.document_ids.filter((id) => id !== payload.docId);
        return { ...g, document_ids, doc_count: document_ids.length };
      }
      return g;
    });

    onGroupsChange(nextGroups);
    if (targetGroup.session_ids.includes(sessionId)) {
      setExpanded(targetGroup.id, true);
    }

    const addRes = alreadyInTarget
      ? {}
      : await addDocumentToGroup(targetGroup.id, payload.docId, targetGroup.document_ids.length);
    if (addRes.error) {
      onGroupsChange(prevGroups);
      toast(addRes.error, "error");
      return;
    }

    if (shouldMove && sourceGroupId) {
      const remRes = await removeDocumentFromGroup(sourceGroupId, payload.docId);
      if (remRes.error) {
        // Restore membership in source group if remove failed.
        onGroupsChange((prev) =>
          prev.map((g) => {
            if (g.id !== sourceGroupId || g.document_ids.includes(payload.docId)) return g;
            const document_ids = [...g.document_ids, payload.docId];
            return { ...g, document_ids, doc_count: document_ids.length };
          }),
        );
        toast(remRes.error, "error");
        return;
      }
      onReconcileGroupDocs?.(nextGroups);
      toast(`Moved “${payload.title}” to “${targetGroup.name}”.`);
    } else {
      toast(`Added “${payload.title}” to “${targetGroup.name}”.`);
    }
  }

  // ---- Attach ----------------------------------------------------------------
  async function handleAttach(group: GroupSummary) {
    if (group.id.startsWith("temp-") || busyGroupIds.current.has(group.id)) return;
    busyGroupIds.current.add(group.id);
    setError(null);

    onGroupsChange((prev) =>
      prev.map((g) =>
        g.id === group.id
          ? { ...g, session_ids: g.session_ids.includes(sessionId) ? g.session_ids : [...g.session_ids, sessionId] }
          : g,
      ),
    );

    try {
      const { error: err } = await attachGroupToSession(sessionId, group.id);
      if (err) {
        onGroupsChange((prev) =>
          prev.map((g) =>
            g.id === group.id ? { ...g, session_ids: g.session_ids.filter((s) => s !== sessionId) } : g,
          ),
        );
        setError(err);
        return;
      }
      await onGroupAttached?.(group.id);
      setExpanded(group.id, true);
    } finally {
      busyGroupIds.current.delete(group.id);
    }
  }

  // ---- Detach ----------------------------------------------------------------
  async function handleDetach(group: GroupSummary) {
    if (group.id.startsWith("temp-") || busyGroupIds.current.has(group.id)) return;
    busyGroupIds.current.add(group.id);
    setError(null);

    const nextGroups = groupsRef.current.map((g) =>
      g.id === group.id ? { ...g, session_ids: g.session_ids.filter((s) => s !== sessionId) } : g,
    );
    onGroupsChange(nextGroups);
    onReconcileGroupDocs?.(nextGroups);
    setExpanded(group.id, false);
    if (managingId === group.id) setManagingId(null);

    try {
      const { error: err } = await detachGroupFromSession(sessionId, group.id);
      if (err) {
        const restored = groupsRef.current.map((g) =>
          g.id === group.id
            ? { ...g, session_ids: g.session_ids.includes(sessionId) ? g.session_ids : [...g.session_ids, sessionId] }
            : g,
        );
        onGroupsChange(restored);
        await onGroupAttached?.(group.id);
        setError(err);
      }
    } finally {
      busyGroupIds.current.delete(group.id);
    }
  }

  // ---- Delete ----------------------------------------------------------------
  async function handleDelete(group: GroupSummary) {
    if (group.id.startsWith("temp-") || busyGroupIds.current.has(group.id)) return;
    const ok = await ask({
      title: `Delete group “${group.name}”?`,
      body: "This removes the group from all sessions. Your uploaded PDFs stay in their original sessions.",
      confirm: "Delete group",
      danger: true,
    });
    if (!ok) return;

    busyGroupIds.current.add(group.id);
    setError(null);

    const snapshot = group;
    const nextGroups = groupsRef.current.filter((g) => g.id !== group.id);
    onGroupsChange(nextGroups);
    onReconcileGroupDocs?.(nextGroups);
    setExpanded(group.id, false);
    if (managingId === group.id) setManagingId(null);

    try {
      const { error: err } = await deleteGroup(group.id);
      if (err) {
        onGroupsChange((prev) => (prev.some((g) => g.id === snapshot.id) ? prev : [snapshot, ...prev]));
        await onGroupAttached?.(snapshot.id);
        toast(err, "error");
      }
    } finally {
      busyGroupIds.current.delete(group.id);
    }
  }

  // ---- Remove single chapter from group --------------------------------------
  async function handleRemoveDocFromGroup(group: GroupSummary, doc: SessionDoc) {
    if (group.id.startsWith("temp-")) return;
    setError(null);

    const nextGroups = groupsRef.current.map((g) => {
      if (g.id !== group.id) return g;
      const document_ids = g.document_ids.filter((id) => id !== doc.id);
      return { ...g, document_ids, doc_count: document_ids.length };
    });
    onGroupsChange(nextGroups);
    onReconcileGroupDocs?.(nextGroups);

    const { error: err } = await removeDocumentFromGroup(group.id, doc.id);
    if (err) {
      onGroupsChange((prev) =>
        prev.map((g) => {
          if (g.id !== group.id || g.document_ids.includes(doc.id)) return g;
          const document_ids = [...g.document_ids, doc.id];
          return { ...g, document_ids, doc_count: document_ids.length };
        }),
      );
      if (doc.fromGroup) await onGroupAttached?.(group.id);
      toast(err, "error");
    }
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
          disabled={savingNew}
          className={`${ghostButtonClass} py-0.5 text-xs`}
        >
          {creating ? "Cancel" : "+ New group"}
        </button>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        Groups let one chapter appear across multiple sessions — drag any PDF onto a group to place it inside.
      </p>

      {/* Create form */}
      <Disclosure open={creating}>
        <form onSubmit={handleCreate} className="mt-3 flex gap-2 pb-1">
          <input
            ref={createInputRef}
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setCreating(false);
                setNewName("");
              } else if (e.key === "Enter" && (e.repeat || e.nativeEvent.isComposing)) {
                e.preventDefault();
              }
            }}
            placeholder="e.g. Week 3 notes"
            disabled={savingNew}
            className={`${inputClass} flex-1 py-1.5 text-sm`}
          />
          <button
            type="submit"
            disabled={!newName.trim() || savingNew}
            className={`${buttonClass} min-w-[72px] py-1.5 text-sm`}
          >
            {savingNew ? "…" : "Create"}
          </button>
        </form>
      </Disclosure>

      {error && <p className="mt-2 animate-pop text-xs text-danger">{error}</p>}

      {/* Attached groups */}
      {attached.length > 0 && (
        <ul className="mt-3 divide-y divide-line overflow-hidden rounded-xl border border-line">
          {attached.map((g) => (
            <GroupRow
              key={g.id}
              group={g}
              expanded={expandedIds.has(g.id)}
              onToggleExpand={() => toggleExpanded(g.id)}
              docById={docById}
              attachedCountByDoc={attachedCountByDoc}
              activeId={activeId}
              open={open}
              paperIds={paperIds}
              draggingDoc={draggingDoc}
              onDragDocChange={onDragDocChange}
              onDropDoc={(payload, copy) => void handleDropDocIntoGroup(g, payload, copy)}
              onOpen={onOpen}
              onCloseTab={onCloseTab}
              onDeleteDoc={onDelete}
              onRemoveDoc={(doc) => handleRemoveDocFromGroup(g, doc)}
              onDetach={() => handleDetach(g)}
              onDelete={() => handleDelete(g)}
              onManage={() => setManagingId(g.id)}
              onStudyGroup={onStudyGroup ? (mode) => onStudyGroup(g, mode) : undefined}
              onBulkUpload={
                onBulkUploadToGroup && !g.id.startsWith("temp-")
                  ? async (files) => {
                      setExpanded(g.id, true);
                      await onBulkUploadToGroup(g.id, files);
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
          <ul className="mt-2 divide-y divide-line overflow-hidden rounded-xl border border-line">
            {unattached.map((g) => {
              const isOver = overUnattachedId === g.id;
              const alreadyIn = Boolean(draggingDoc && g.document_ids.includes(draggingDoc.docId));
              return (
                <li
                  key={g.id}
                  onDragEnter={(e) => {
                    if (!hasDocDrag(e.dataTransfer, draggingDoc)) return;
                    e.preventDefault();
                    setOverUnattachedId(g.id);
                  }}
                  onDragOver={(e) => {
                    if (!hasDocDrag(e.dataTransfer, draggingDoc)) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = alreadyIn ? "none" : e.altKey ? "copy" : "move";
                    if (overUnattachedId !== g.id) setOverUnattachedId(g.id);
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                    if (overUnattachedId === g.id) setOverUnattachedId(null);
                  }}
                  onDrop={(e) => {
                    if (!hasDocDrag(e.dataTransfer, draggingDoc)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setOverUnattachedId(null);
                    const payload = parseDraggedDoc(e.dataTransfer) ?? draggingDoc;
                    onDragDocChange?.(null);
                    if (payload) void handleDropDocIntoGroup(g, payload, e.altKey);
                  }}
                  className={`flex items-center gap-3 px-3 py-2.5 transition-colors ${
                    isOver ? "bg-brand-faint ring-1 ring-inset ring-ink" : ""
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{g.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {isOver && draggingDoc
                        ? alreadyIn
                          ? `Already in ${g.name}`
                          : `Drop to add “${draggingDoc.title}”`
                        : `${g.doc_count} ${g.doc_count === 1 ? "chapter" : "chapters"} · ${g.session_ids.length} ${g.session_ids.length === 1 ? "session" : "sessions"}`}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => handleAttach(g)}
                    className="shrink-0 rounded-md border border-ink px-2.5 py-0.5 text-xs font-medium transition-colors hover:bg-ink hover:text-on-ink"
                  >
                    Attach
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {attached.length === 0 && unattached.length === 0 && !creating && (
        <p className="mt-3 text-xs italic text-muted">
          No groups yet. Create one to share chapters across sessions.
        </p>
      )}

      {managing && (
        <ManageGroupDialog
          group={managing}
          docs={docs}
          groupNamesByDoc={groupNamesByDoc}
          onGroupsChange={onGroupsChange}
          onDetach={() => handleDetach(managing)}
          onDelete={() => handleDelete(managing)}
          onClose={() => {
            setManagingId(null);
            onReconcileGroupDocs?.(groupsRef.current);
          }}
          onBulkUpload={
            onBulkUploadToGroup
              ? async (files) => {
                  setExpanded(managing.id, true);
                  await onBulkUploadToGroup(managing.id, files);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Individual attached-group row (whole row accepts both PDF chapter & file drops)
// ---------------------------------------------------------------------------
function GroupRow({
  group,
  expanded,
  onToggleExpand,
  docById,
  attachedCountByDoc,
  activeId,
  open,
  paperIds,
  draggingDoc,
  onDragDocChange,
  onDropDoc,
  onOpen,
  onCloseTab,
  onDeleteDoc,
  onRemoveDoc,
  onDetach,
  onDelete,
  onManage,
  onStudyGroup,
  onBulkUpload,
}: {
  group: GroupSummary;
  expanded: boolean;
  onToggleExpand: () => void;
  docById: Map<string, SessionDoc>;
  attachedCountByDoc: Map<string, number>;
  activeId: string | null;
  open: Set<string>;
  paperIds?: Set<string>;
  draggingDoc: DraggedDoc | null;
  onDragDocChange?: (doc: DraggedDoc | null) => void;
  onDropDoc: (payload: DraggedDoc, copy: boolean) => void;
  onOpen: (docId: string) => void;
  onCloseTab: (doc: SessionDoc) => void;
  onDeleteDoc: (doc: SessionDoc) => void;
  onRemoveDoc: (doc: SessionDoc) => void;
  onDetach: () => void;
  onDelete: () => void;
  onManage: () => void;
  onStudyGroup?: (mode: "quiz" | "synthesize") => void;
  onBulkUpload?: (files: File[]) => Promise<void> | void;
}) {
  const [dragKind, setDragKind] = useState<"doc" | "files" | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const dragCount = useRef(0);

  const isPending = group.id.startsWith("temp-");
  const inGroup = group.document_ids
    .map((id) => docById.get(id))
    .filter((d): d is SessionDoc => Boolean(d));

  const alreadyHasDragged = Boolean(draggingDoc && group.document_ids.includes(draggingDoc.docId));
  const isValidDocTarget = Boolean(draggingDoc && !isPending && !alreadyHasDragged);
  const draggingOver = dragKind !== null;

  function onRowDragEnter(e: React.DragEvent) {
    if (isPending) return;
    const isDoc = hasDocDrag(e.dataTransfer, draggingDoc);
    const isFiles = !isDoc && hasFileDrag(e.dataTransfer);
    if (!isDoc && !isFiles) return;
    e.preventDefault();
    e.stopPropagation();
    dragCount.current++;
    setDragKind(isDoc ? "doc" : "files");
  }

  function onRowDragOver(e: React.DragEvent) {
    if (isPending) return;
    const isDoc = hasDocDrag(e.dataTransfer, draggingDoc);
    const isFiles = !isDoc && hasFileDrag(e.dataTransfer);
    if (!isDoc && !isFiles) return;
    e.preventDefault();
    e.stopPropagation();
    if (isDoc) {
      e.dataTransfer.dropEffect = alreadyHasDragged ? "none" : e.altKey ? "copy" : "move";
      if (dragKind !== "doc") setDragKind("doc");
    } else {
      e.dataTransfer.dropEffect = "copy";
      if (dragKind !== "files") setDragKind("files");
    }
  }

  function onRowDragLeave(e: React.DragEvent) {
    if (!draggingOver) return;
    e.stopPropagation();
    dragCount.current = Math.max(0, dragCount.current - 1);
    if (dragCount.current === 0 || !e.currentTarget.contains(e.relatedTarget as Node | null)) {
      dragCount.current = 0;
      setDragKind(null);
    }
  }

  function onRowDrop(e: React.DragEvent) {
    if (isPending) return;
    const isDoc = hasDocDrag(e.dataTransfer, draggingDoc);
    const isFiles = !isDoc && hasFileDrag(e.dataTransfer);
    if (!isDoc && !isFiles) return;

    e.preventDefault();
    e.stopPropagation();
    dragCount.current = 0;
    setDragKind(null);

    if (isDoc) {
      const payload = parseDraggedDoc(e.dataTransfer) ?? draggingDoc;
      onDragDocChange?.(null);
      if (payload) onDropDoc(payload, e.altKey);
      return;
    }

    const files = Array.from(e.dataTransfer.files).filter(isPdfFile);
    if (files.length && onBulkUpload) void onBulkUpload(files);
  }

  return (
    <li
      onDragEnter={onRowDragEnter}
      onDragOver={onRowDragOver}
      onDragLeave={onRowDragLeave}
      onDrop={onRowDrop}
      className={`transition-colors ${isPending ? "opacity-70" : ""} ${
        draggingOver
          ? "bg-brand-faint ring-1 ring-inset ring-ink"
          : isValidDocTarget
            ? "bg-paper/45"
            : ""
      }`}
    >
      {/* Row header: spacious title + 2 compact actions so names never get crushed */}
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          disabled={isPending}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <svg
            width="10"
            height="10"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            aria-hidden
            className="shrink-0 text-muted"
            style={{
              transform: expanded ? "rotate(90deg)" : "rotate(0deg)",
              transition: "transform 200ms ease",
            }}
          >
            <path d="m9 18 6-6-6-6" />
          </svg>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{group.name}</span>
            <span className="block truncate text-xs text-muted">
              {isPending
                ? "Creating…"
                : `${group.doc_count} ${group.doc_count === 1 ? "chapter" : "chapters"} · ${group.session_ids.length} ${group.session_ids.length === 1 ? "session" : "sessions"}`}
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {onBulkUpload && (
            <>
              <input
                ref={fileInput}
                type="file"
                multiple
                accept="application/pdf"
                className="sr-only"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []).filter(isPdfFile);
                  if (files.length) void onBulkUpload(files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                disabled={isPending}
                title="Upload PDFs into this group"
                onClick={() => fileInput.current?.click()}
                className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-muted transition-colors hover:bg-paper hover:text-ink disabled:pointer-events-none"
              >
                <UploadIcon size={13} />
                <span>Upload</span>
              </button>
            </>
          )}
          <button
            type="button"
            disabled={isPending}
            onClick={onManage}
            className="rounded px-2 py-1 text-xs text-muted transition-colors hover:bg-paper hover:text-ink disabled:pointer-events-none"
          >
            Manage
          </button>
        </div>
      </div>

      {/* Live drop indicator banner (visible even while group is collapsed) */}
      {draggingOver && (
        <div className="pointer-events-none mx-3 mb-2.5 flex items-center gap-2 rounded-lg border border-dashed border-ink bg-panel/80 px-3 py-2 text-xs font-medium text-ink">
          <UploadIcon size={14} className="shrink-0" />
          <span className="min-w-0 truncate">
            {dragKind === "files"
              ? `Drop PDFs to upload into “${group.name}”`
              : alreadyHasDragged
                ? `Already inside “${group.name}”`
                : draggingDoc?.fromGroupId
                  ? `Drop to move “${draggingDoc.title}” into “${group.name}”`
                  : `Drop to place “${draggingDoc?.title ?? "PDF"}” inside “${group.name}”`}
          </span>
        </div>
      )}

      {/* Collapsible body */}
      <Disclosure open={expanded}>
        <div className="px-3 pb-3">
          {inGroup.length === 0 ? (
            <button
              type="button"
              disabled={!onBulkUpload}
              className="flex w-full flex-col items-center gap-1 rounded-lg border border-dashed border-line px-4 py-4 text-center transition-colors hover:border-ink hover:bg-paper disabled:pointer-events-none"
              onClick={() => onBulkUpload && fileInput.current?.click()}
            >
              <UploadIcon size={20} className="text-muted" />
              <span className="text-xs text-muted">
                Drag a PDF here or{" "}
                <span className="underline underline-offset-2">click to upload</span>
              </span>
            </button>
          ) : (
            <ul className="divide-y divide-line/70 overflow-hidden rounded-lg border border-line/80 bg-panel">
              {inGroup.map((d) => {
                const isOpen = open.has(d.id);
                const viewing = isOpen && d.id === activeId;
                const isPaperDoc = paperIds?.has(d.id);
                const groupCount = attachedCountByDoc.get(d.id) ?? 1;
                const isDraggingThis = draggingDoc?.docId === d.id && draggingDoc.fromGroupId === group.id;
                return (
                  <li
                    key={d.id}
                    draggable={!isPending}
                    onDragStart={(e) => {
                      if (isPending) return;
                      e.stopPropagation();
                      const payload: DraggedDoc = { docId: d.id, title: d.title, fromGroupId: group.id };
                      e.dataTransfer.setData(DOC_DRAG_MIME, JSON.stringify(payload));
                      e.dataTransfer.setData("text/plain", d.title);
                      e.dataTransfer.effectAllowed = "move";
                      onDragDocChange?.(payload);
                    }}
                    onDragEnd={() => onDragDocChange?.(null)}
                    className={`group/item flex cursor-grab select-none items-start gap-2 px-2.5 py-2 transition-colors active:cursor-grabbing ${
                      viewing ? "bg-brand-faint" : "hover:bg-paper/60"
                    } ${isDraggingThis ? "opacity-45" : ""}`}
                  >
                    <span
                      aria-hidden
                      title="Drag to another group or to Ungrouped files"
                      className="mt-1 shrink-0 text-muted/45 transition-colors group-hover/item:text-muted"
                    >
                      <svg width="7" height="11" viewBox="0 0 8 14" fill="currentColor">
                        <circle cx="2" cy="2" r="1" />
                        <circle cx="6" cy="2" r="1" />
                        <circle cx="2" cy="7" r="1" />
                        <circle cx="6" cy="7" r="1" />
                        <circle cx="2" cy="12" r="1" />
                        <circle cx="6" cy="12" r="1" />
                      </svg>
                    </span>
                    <span
                      className={`mt-0.5 shrink-0 rounded px-1 font-mono text-[10px] ${
                        viewing ? "bg-ink text-on-ink" : "border border-ink/25 text-muted"
                      }`}
                    >
                      {d.label}
                    </span>
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onOpen(d.id)}
                        title={isOpen ? "Show it" : "Open it as a tab"}
                        className="block w-full truncate text-left text-xs font-medium hover:underline"
                      >
                        {d.title}
                      </button>
                      <div className="mt-0.5 flex flex-wrap items-center justify-between gap-x-2 text-[11px]">
                        <span className="text-muted">
                          {[
                            d.hasPdf ? `${d.pageCount}p` : "No PDF",
                            isPaperDoc ? "Paper" : "",
                            viewing ? "Viewing" : isOpen ? "Open" : "",
                            groupCount > 1 ? `In ${groupCount} groups` : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                        <span className="-mr-1 flex items-center">
                          {isOpen ? (
                            <button
                              type="button"
                              onClick={() => onCloseTab(d)}
                              className="rounded px-1.5 py-0.5 text-muted transition hover:bg-paper hover:text-ink"
                            >
                              Close tab
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => onOpen(d.id)}
                              className="rounded px-1.5 py-0.5 text-muted transition hover:bg-paper hover:text-ink"
                            >
                              Open
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemoveDoc(d)}
                            title="Remove from this group (keeps the file)"
                            className="rounded px-1.5 py-0.5 text-muted transition hover:bg-paper hover:text-ink"
                          >
                            Remove
                          </button>
                          {!d.fromGroup && (
                            <button
                              type="button"
                              onClick={() => onDeleteDoc(d)}
                              aria-label={`Delete ${d.title}`}
                              title="Delete this PDF permanently"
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

          {/* Group footer actions */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {onStudyGroup && inGroup.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => onStudyGroup("quiz")}
                    className="font-medium text-ink underline underline-offset-2 transition-opacity hover:opacity-70"
                  >
                    Quiz group
                  </button>
                  <button
                    type="button"
                    onClick={() => onStudyGroup("synthesize")}
                    className="text-muted underline underline-offset-2 transition-colors hover:text-ink"
                  >
                    Synthesize
                  </button>
                </>
              )}
              {onBulkUpload && inGroup.length > 0 && (
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  className="text-muted underline underline-offset-2 transition-colors hover:text-ink"
                >
                  + Add PDFs
                </button>
              )}
              <button
                type="button"
                onClick={onManage}
                className="text-muted underline underline-offset-2 transition-colors hover:text-ink"
              >
                Manage chapters
              </button>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onDetach}
                className="rounded px-1.5 py-0.5 text-muted transition-colors hover:bg-paper hover:text-ink"
              >
                Detach
              </button>
              <button
                type="button"
                onClick={onDelete}
                className="rounded px-1.5 py-0.5 text-danger transition-colors hover:bg-danger/10"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      </Disclosure>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Manage dialog (portaled via <Modal> so it is never trapped in the side sheet)
// ---------------------------------------------------------------------------
function ManageGroupDialog({
  group,
  docs,
  groupNamesByDoc,
  onGroupsChange,
  onDetach,
  onDelete,
  onClose,
  onBulkUpload,
}: {
  group: GroupSummary;
  docs: SessionDoc[];
  groupNamesByDoc: Map<string, { id: string; name: string }[]>;
  onGroupsChange: Dispatch<SetStateAction<GroupSummary[]>>;
  onDetach: () => void;
  onDelete: () => void;
  onClose: () => void;
  onBulkUpload?: (files: File[]) => Promise<void> | void;
}) {
  const [name, setName] = useState(group.name);
  const [inGroup, setInGroup] = useState<Set<string>>(() => new Set(group.document_ids));
  const [pendingToggles, setPendingToggles] = useState<Set<string>>(() => new Set());
  const pendingToggleRef = useRef(new Set<string>());
  const [error, setError] = useState<string | null>(null);
  const [draggingDialog, setDraggingDialog] = useState(false);
  const dragCountDlg = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const savedNameRef = useRef(group.name);

  // Sync authoritative membership from DB on open.
  useEffect(() => {
    let cancelled = false;
    listGroupDocuments(group.id).then((rows) => {
      if (cancelled) return;
      const ids = rows.map((r) => r.document_id);
      setInGroup(new Set(ids));
      onGroupsChange((prev) =>
        prev.map((g) => (g.id === group.id ? { ...g, document_ids: ids, doc_count: ids.length } : g)),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [group.id, onGroupsChange]);

  async function handleToggle(doc: SessionDoc) {
    if (pendingToggleRef.current.has(doc.id)) return;
    pendingToggleRef.current.add(doc.id);

    const wasIn = inGroup.has(doc.id);
    const nextSize = inGroup.size;

    setInGroup((prev) => {
      const next = new Set(prev);
      if (wasIn) next.delete(doc.id);
      else next.add(doc.id);
      return next;
    });
    onGroupsChange((prev) =>
      prev.map((g) => {
        if (g.id !== group.id) return g;
        const document_ids = wasIn
          ? g.document_ids.filter((id) => id !== doc.id)
          : g.document_ids.includes(doc.id)
            ? g.document_ids
            : [...g.document_ids, doc.id];
        return { ...g, document_ids, doc_count: document_ids.length };
      }),
    );
    setPendingToggles((prev) => new Set([...prev, doc.id]));
    setError(null);

    try {
      const { error: err } = wasIn
        ? await removeDocumentFromGroup(group.id, doc.id)
        : await addDocumentToGroup(group.id, doc.id, nextSize);

      if (err) {
        setInGroup((prev) => {
          const next = new Set(prev);
          if (wasIn) next.add(doc.id);
          else next.delete(doc.id);
          return next;
        });
        onGroupsChange((prev) =>
          prev.map((g) => {
            if (g.id !== group.id) return g;
            const document_ids = wasIn
              ? g.document_ids.includes(doc.id)
                ? g.document_ids
                : [...g.document_ids, doc.id]
              : g.document_ids.filter((id) => id !== doc.id);
            return { ...g, document_ids, doc_count: document_ids.length };
          }),
        );
        setError(err);
      }
    } finally {
      pendingToggleRef.current.delete(doc.id);
      setPendingToggles((prev) => {
        const next = new Set(prev);
        next.delete(doc.id);
        return next;
      });
    }
  }

  async function saveRename() {
    const trimmed = name.trim();
    if (!trimmed) {
      setName(savedNameRef.current);
      return;
    }
    if (trimmed === savedNameRef.current) return;

    const prevName = savedNameRef.current;
    savedNameRef.current = trimmed;
    onGroupsChange((prev) => prev.map((g) => (g.id === group.id ? { ...g, name: trimmed } : g)));

    const { error: err } = await updateGroup(group.id, { name: trimmed });
    if (err) {
      savedNameRef.current = prevName;
      setName(prevName);
      onGroupsChange((prev) => prev.map((g) => (g.id === group.id ? { ...g, name: prevName } : g)));
      setError(err);
    }
  }

  async function handleClose() {
    await saveRename();
    onClose();
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    dragCountDlg.current = 0;
    setDraggingDialog(false);
    const files = Array.from(e.dataTransfer.files).filter(isPdfFile);
    if (files.length && onBulkUpload) {
      void onBulkUpload(files);
      void handleClose();
    }
  }

  const displayName = name.trim() || group.name;

  return (
    <Modal open onClose={() => void handleClose()} labelledBy="mgd-title" className="flex max-h-[85vh] max-w-md flex-col overflow-hidden!">
      {/* Header */}
      <div className="flex items-start justify-between gap-4 border-b border-line px-6 pt-5 pb-4">
        <div className="min-w-0 flex-1">
          <Eyebrow>Manage group</Eyebrow>
          <input
            id="mgd-title"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => void saveRename()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            className="mt-1 w-full bg-transparent font-serif text-xl outline-none focus:underline focus:underline-offset-2"
          />
        </div>
        <button
          type="button"
          onClick={() => void handleClose()}
          aria-label="Close"
          className="flex size-8 items-center justify-center rounded-md text-muted transition-colors hover:bg-paper"
        >
          ✕
        </button>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-4">
        <p className="text-xs text-muted">
          Check which chapters belong to <strong>{displayName}</strong>. They&apos;ll appear in every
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
                const files = Array.from(e.target.files ?? []).filter(isPdfFile);
                if (files.length) {
                  void onBulkUpload(files);
                  void handleClose();
                }
                e.target.value = "";
              }}
            />
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-lg border-2 border-dashed border-line px-3 py-2.5 text-xs text-muted transition-colors hover:border-ink hover:bg-paper hover:text-ink"
              style={{
                borderColor: draggingDialog ? "var(--ink)" : undefined,
                background: draggingDialog ? "var(--brand-faint)" : undefined,
              }}
              onClick={() => fileInput.current?.click()}
              onDrop={handleDrop}
              onDragEnter={(e) => {
                e.preventDefault();
                e.stopPropagation();
                dragCountDlg.current++;
                setDraggingDialog(true);
              }}
              onDragLeave={(e) => {
                e.stopPropagation();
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
          <p className="py-4 text-center text-sm text-muted">No chapters in this session yet.</p>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line">
            {docs.map((d) => {
              const checked = inGroup.has(d.id);
              const pending = pendingToggles.has(d.id);
              const otherGroups = (groupNamesByDoc.get(d.id) ?? []).filter((g) => g.id !== group.id);
              return (
                <li key={d.id}>
                  <label
                    className={`flex cursor-pointer select-none items-center gap-3 px-3 py-2.5 transition-colors ${
                      pending ? "opacity-60" : "hover:bg-paper"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => void handleToggle(d)}
                      disabled={pending}
                      className="size-4 shrink-0 rounded accent-ink"
                    />
                    <span
                      className="shrink-0 rounded border border-ink/20 px-1 font-mono text-[10px] text-muted"
                      aria-hidden
                    >
                      {d.label}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm">{d.title}</span>
                    {otherGroups.length > 0 && (
                      <span className="shrink-0 rounded bg-paper px-1.5 py-0.5 text-[11px] text-muted">
                        in {otherGroups[0].name}
                        {otherGroups.length > 1 ? ` +${otherGroups.length - 1}` : ""}
                      </span>
                    )}
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        {error && <p className="animate-pop text-xs text-danger">{error}</p>}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-2 border-t border-line px-6 py-3">
        <div className="flex items-center gap-2 text-xs text-muted">
          <span>
            {inGroup.size} {inGroup.size === 1 ? "chapter" : "chapters"}
          </span>
          <span aria-hidden>·</span>
          <button type="button" onClick={onDetach} className="transition-colors hover:text-ink">
            Detach
          </button>
          <button type="button" onClick={onDelete} className="text-danger transition-colors hover:underline">
            Delete
          </button>
        </div>
        <button type="button" onClick={() => void handleClose()} className={`${ghostButtonClass} py-1.5 text-sm`}>
          Done
        </button>
      </div>
    </Modal>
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
      aria-hidden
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
