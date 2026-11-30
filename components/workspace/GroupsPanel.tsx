"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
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
// Groups panel shown inside the Files tab
// ---------------------------------------------------------------------------

type Props = {
  sessionId: string;
  docs: SessionDoc[];
  initialGroups: GroupSummary[];
};

export function GroupsPanel({ sessionId, docs, initialGroups }: Props) {
  const [groups, setGroups] = useState<GroupSummary[]>(initialGroups);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [managing, setManaging] = useState<GroupSummary | null>(null);

  // Groups attached to this session
  const attached = groups.filter((g) => g.session_ids.includes(sessionId));

  async function handleCreate() {
    if (!newName.trim()) return;
    setError(null);
    const { data, error: err } = await createGroup(newName.trim());
    if (err || !data) return setError(err ?? "Couldn't create group.");
    // Attach it to this session automatically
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
    <div className="mt-6">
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
      <p className="mt-1 text-xs text-muted">
        Groups let one chapter appear across multiple sessions without re-uploading.
      </p>

      {creating && (
        <div className="mt-3 flex gap-2">
          <input
            autoFocus
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleCreate()}
            placeholder="Group name, e.g. Week 3"
            className={`${inputClass} flex-1 py-1.5 text-sm`}
          />
          <button type="button" onClick={handleCreate} disabled={!newName.trim()} className={`${buttonClass} py-1.5 text-sm`}>
            Create
          </button>
        </div>
      )}

      {error && <p className="mt-2 text-xs text-danger">{error}</p>}

      {/* Attached groups */}
      {attached.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
          {attached.map((g) => (
            <GroupRow
              key={g.id}
              group={g}
              sessionId={sessionId}
              docs={docs}
              onDetach={() => handleDetach(g)}
              onDelete={() => handleDelete(g)}
              onManage={() => setManaging(g)}
              onRefresh={refreshGroups}
            />
          ))}
        </ul>
      )}

      {/* Other groups (not attached) */}
      {groups.filter((g) => !g.session_ids.includes(sessionId)).length > 0 && (
        <div className="mt-4">
          <Eyebrow>Other groups</Eyebrow>
          <ul className="mt-2 divide-y divide-line rounded-xl border border-line opacity-70">
            {groups
              .filter((g) => !g.session_ids.includes(sessionId))
              .map((g) => (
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
// A single group row (attached to this session)
// ---------------------------------------------------------------------------

function GroupRow({
  group,
  sessionId,
  docs,
  onDetach,
  onDelete,
  onManage,
  onRefresh,
}: {
  group: GroupSummary;
  sessionId: string;
  docs: SessionDoc[];
  onDetach: () => void;
  onDelete: () => void;
  onManage: () => void;
  onRefresh: () => void;
}) {
  const [expanded, setExpanded] = useState(false);

  // Docs in this session already in the group
  const inGroup = docs.filter((d) => d.groupId === group.id);

  return (
    <li className="px-3 py-2.5">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex flex-1 min-w-0 items-center gap-2 text-left"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            className={`shrink-0 text-muted transition-transform ${expanded ? "rotate-90" : ""}`}
            aria-hidden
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
        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={onManage} className="rounded px-2 py-0.5 text-xs text-muted hover:bg-paper hover:text-ink">
            Edit
          </button>
          <button type="button" onClick={onDetach} className="rounded px-2 py-0.5 text-xs text-muted hover:bg-paper hover:text-ink">
            Detach
          </button>
          <button type="button" onClick={onDelete} className="rounded px-2 py-0.5 text-xs text-danger hover:bg-danger/10">
            Delete
          </button>
        </div>
      </div>

      {expanded && (
        <div className="mt-2 ml-5 space-y-1">
          {inGroup.length === 0 ? (
            <p className="text-xs text-muted">No chapters from this group are in this session yet.</p>
          ) : (
            inGroup.map((d) => (
              <div key={d.id} className="flex items-center gap-2 text-xs text-muted">
                <span className="rounded border border-ink/20 px-1 font-mono text-[10px]">{d.label}</span>
                <span className="truncate">{d.title}</span>
              </div>
            ))
          )}
          <button type="button" onClick={onManage} className="mt-1 text-xs text-muted underline underline-offset-2 hover:text-ink">
            Manage chapters in this group →
          </button>
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Dialog: add/remove chapters from a group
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
  const dialogRef = useModal(true, onClose, { closeOnEscape: !busy });

  async function handleToggle(doc: SessionDoc) {
    setBusy(true);
    setError(null);
    if (inGroup.has(doc.id)) {
      const { error: err } = await removeDocumentFromGroup(group.id, doc.id);
      if (err) {
        setError(err);
      } else {
        setInGroup((prev) => { const next = new Set(prev); next.delete(doc.id); return next; });
      }
    } else {
      const { error: err } = await addDocumentToGroup(group.id, doc.id, inGroup.size);
      if (err) {
        setError(err);
      } else {
        setInGroup((prev) => new Set([...prev, doc.id]));
      }
    }
    setBusy(false);
  }

  async function handleRename() {
    if (name.trim() === group.name) return;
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
        className="animate-pop flex max-h-[80vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-ink bg-panel shadow-hard"
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-4 border-b border-line">
          <div className="flex-1 min-w-0">
            <Eyebrow>Manage group</Eyebrow>
            <input
              id="manage-group-title"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={handleRename}
              onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur())}
              className="mt-1 w-full bg-transparent font-serif text-xl outline-none focus:underline"
            />
          </div>
          <button
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="flex size-8 items-center justify-center rounded-md text-muted hover:bg-paper disabled:opacity-30"
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4">
          <p className="text-xs text-muted mb-3">
            Toggle which chapters from this session belong to <strong>{group.name}</strong>. Chapters in the group appear in every session it's attached to.
          </p>

          {docs.length === 0 ? (
            <p className="text-sm text-muted">No chapters in this session yet.</p>
          ) : (
            <ul className="divide-y divide-line rounded-xl border border-line">
              {docs.map((d) => {
                const checked = inGroup.has(d.id);
                return (
                  <li key={d.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 hover:bg-paper transition">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggle(d)}
                        disabled={busy}
                        className="size-4 rounded accent-ink"
                      />
                      <span className="rounded border border-ink/20 px-1 font-mono text-[10px] shrink-0">{d.label}</span>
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

          {error && <p className="mt-3 text-xs text-danger">{error}</p>}
        </div>

        <div className="border-t border-line px-6 py-4">
          <p className="text-xs text-muted">
            {inGroup.size} {inGroup.size === 1 ? "chapter" : "chapters"} in this group
          </p>
        </div>
      </div>
    </div>
  );
}
