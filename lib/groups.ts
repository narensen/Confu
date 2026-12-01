"use server";

// Document group CRUD — groups let a single chapter/document appear in
// multiple study sessions without duplicating the uploaded file.

import { requireUser } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import type { DocumentGroup, DocumentGroupDoc, GroupSummary, PaperDocMeta, SessionDoc } from "@/lib/types";

const URL_TTL = 60 * 60 * 6;

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

export async function createGroup(name: string, description?: string): Promise<{ data: DocumentGroup | null; error?: string }> {
  await requireUser();
  const trimmed = name.trim().slice(0, 200);
  if (!trimmed) return { data: null, error: "Group name can't be empty." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("document_groups")
    .insert({ name: trimmed, description: description?.trim() || null })
    .select()
    .single();
  return error ? { data: null, error: error.message } : { data };
}

/** Create a group and attach it to a session in a single server round trip. */
export async function createGroupForSession(
  sessionId: string,
  name: string,
  description?: string,
): Promise<{ data: GroupSummary | null; error?: string }> {
  await requireUser();
  const trimmed = name.trim().slice(0, 200);
  if (!trimmed) return { data: null, error: "Group name can't be empty." };
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("document_groups")
    .insert({ name: trimmed, description: description?.trim() || null })
    .select()
    .single();
  if (error || !data) return { data: null, error: error?.message ?? "Couldn't create group." };

  const { error: attachError } = await supabase
    .from("session_groups")
    .upsert({ session_id: sessionId, group_id: data.id });
  if (attachError) {
    // Clean up the newly created group so we don't leave an orphaned duplicate behind.
    await supabase.from("document_groups").delete().eq("id", data.id);
    return { data: null, error: attachError.message };
  }

  return {
    data: {
      ...(data as DocumentGroup),
      doc_count: 0,
      document_ids: [],
      session_ids: [sessionId],
    },
  };
}

export async function updateGroup(groupId: string, patch: { name?: string; description?: string | null }): Promise<{ error?: string }> {
  await requireUser();
  const payload: { name?: string; description?: string | null } = {};
  if (patch.name !== undefined) {
    const trimmed = patch.name.trim().slice(0, 200);
    if (!trimmed) return { error: "Group name can't be empty." };
    payload.name = trimmed;
  }
  if (patch.description !== undefined) {
    payload.description = patch.description?.trim() || null;
  }
  if (!Object.keys(payload).length) return {};

  const supabase = await createClient();
  const { error } = await supabase.from("document_groups").update(payload).eq("id", groupId);
  return error ? { error: error.message } : {};
}

export async function deleteGroup(groupId: string): Promise<{ error?: string }> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.from("document_groups").delete().eq("id", groupId);
  return error ? { error: error.message } : {};
}

function buildSummaries(
  groups: DocumentGroup[],
  groupDocs: { group_id: string; document_id: string }[],
  sessionGroups: { session_id: string; group_id: string }[],
): GroupSummary[] {
  const docIdsByGroup = new Map<string, string[]>();
  for (const gd of groupDocs) {
    let list = docIdsByGroup.get(gd.group_id);
    if (!list) {
      list = [];
      docIdsByGroup.set(gd.group_id, list);
    }
    if (!list.includes(gd.document_id)) list.push(gd.document_id);
  }

  const sessionIdsByGroup = new Map<string, string[]>();
  for (const sg of sessionGroups) {
    let list = sessionIdsByGroup.get(sg.group_id);
    if (!list) {
      list = [];
      sessionIdsByGroup.set(sg.group_id, list);
    }
    if (!list.includes(sg.session_id)) list.push(sg.session_id);
  }

  return groups.map((g) => {
    const document_ids = docIdsByGroup.get(g.id) ?? [];
    return {
      ...g,
      doc_count: document_ids.length,
      document_ids,
      session_ids: sessionIdsByGroup.get(g.id) ?? [],
    };
  });
}

/** List all groups the current user owns, with ordered doc ids, doc count, and attached session ids. */
export async function listGroups(): Promise<GroupSummary[]> {
  await requireUser();
  const supabase = await createClient();

  const [{ data: groups }, { data: groupDocs }, { data: sessionGroups }] = await Promise.all([
    supabase.from("document_groups").select("*").order("updated_at", { ascending: false }),
    supabase.from("document_group_docs").select("group_id, document_id").order("position").order("added_at"),
    supabase.from("session_groups").select("session_id, group_id"),
  ]);

  return buildSummaries(
    (groups ?? []) as DocumentGroup[],
    (groupDocs ?? []) as { group_id: string; document_id: string }[],
    (sessionGroups ?? []) as { session_id: string; group_id: string }[],
  );
}

/** List groups attached to a specific session. */
export async function listSessionGroups(sessionId: string): Promise<GroupSummary[]> {
  await requireUser();
  const supabase = await createClient();

  const { data: sg } = await supabase.from("session_groups").select("group_id").eq("session_id", sessionId);
  if (!sg?.length) return [];

  const groupIds = sg.map((r) => r.group_id);
  const [{ data: groups }, { data: groupDocs }, { data: sessionGroups }] = await Promise.all([
    supabase.from("document_groups").select("*").in("id", groupIds),
    supabase.from("document_group_docs").select("group_id, document_id").in("group_id", groupIds).order("position").order("added_at"),
    supabase.from("session_groups").select("session_id, group_id").in("group_id", groupIds),
  ]);

  return buildSummaries(
    (groups ?? []) as DocumentGroup[],
    (groupDocs ?? []) as { group_id: string; document_id: string }[],
    (sessionGroups ?? []) as { session_id: string; group_id: string }[],
  );
}

// ---------------------------------------------------------------------------
// Documents inside a group
// ---------------------------------------------------------------------------

export async function addDocumentToGroup(groupId: string, documentId: string, position?: number): Promise<{ error?: string }> {
  await requireUser();
  const supabase = await createClient();

  // Auto-position at the end if not given.
  if (position === undefined) {
    const { count } = await supabase.from("document_group_docs").select("*", { count: "exact", head: true }).eq("group_id", groupId);
    position = count ?? 0;
  }

  const { error } = await supabase.from("document_group_docs").upsert({ group_id: groupId, document_id: documentId, position });
  return error ? { error: error.message } : {};
}

export async function removeDocumentFromGroup(groupId: string, documentId: string): Promise<{ error?: string }> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase
    .from("document_group_docs")
    .delete()
    .eq("group_id", groupId)
    .eq("document_id", documentId);
  return error ? { error: error.message } : {};
}

/** List all documents in a group. */
export async function listGroupDocuments(groupId: string): Promise<DocumentGroupDoc[]> {
  await requireUser();
  const supabase = await createClient();
  const { data } = await supabase
    .from("document_group_docs")
    .select("*")
    .eq("group_id", groupId)
    .order("position");
  return (data ?? []) as DocumentGroupDoc[];
}

/** Load hydrated SessionDocs for a group (with signed URLs), excluding already-loaded doc ids. */
export async function loadGroupDocs(groupId: string, excludeIds: string[] = []): Promise<SessionDoc[]> {
  await requireUser();
  const supabase = await createClient();

  const [{ data: group }, { data: rows }] = await Promise.all([
    supabase.from("document_groups").select("id, name").eq("id", groupId).maybeSingle(),
    supabase
      .from("document_group_docs")
      .select("position, documents(id, title, storage_path, page_count, last_page, status, updated_at, source_url, meta)")
      .eq("group_id", groupId)
      .order("position")
      .order("added_at"),
  ]);
  if (!group || !rows?.length) return [];

  type DocJoin = {
    id: string;
    title: string;
    storage_path: string | null;
    source_url: string | null;
    meta: PaperDocMeta | null;
    page_count: number;
    last_page: number;
    status: string;
    updated_at: string;
  };

  const skip = new Set(excludeIds);
  const picked: (DocJoin & { position: number })[] = [];
  for (const row of rows) {
    const d = (row as unknown as { position: number; documents: DocJoin | null }).documents;
    if (!d || skip.has(d.id)) continue;
    skip.add(d.id);
    picked.push({ ...d, position: (row as { position: number }).position });
  }
  if (!picked.length) return [];

  const paths = picked.flatMap((d) => (d.storage_path ? [d.storage_path] : []));
  const signed = paths.length ? await supabase.storage.from("documents").createSignedUrls(paths, URL_TTL) : { data: [] };
  const urls = new Map((signed.data ?? []).map((s) => [s.path, s.signedUrl]));

  return picked
    .filter((d) => !d.storage_path || urls.get(d.storage_path))
    .map((d) => ({
      id: d.id,
      label: "",
      title: d.title,
      pageCount: d.page_count,
      lastPage: d.last_page,
      position: d.position,
      url: d.storage_path ? (urls.get(d.storage_path) ?? "") : "",
      hasPdf: Boolean(d.storage_path),
      sourceUrl: d.source_url,
      meta: d.meta ?? {},
      fromGroup: true,
      groupId: group.id,
      groupName: group.name,
    }));
}

// ---------------------------------------------------------------------------
// Attaching / detaching groups from sessions
// ---------------------------------------------------------------------------

export async function attachGroupToSession(sessionId: string, groupId: string): Promise<{ error?: string }> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.from("session_groups").upsert({ session_id: sessionId, group_id: groupId });
  return error ? { error: error.message } : {};
}

export async function detachGroupFromSession(sessionId: string, groupId: string): Promise<{ error?: string }> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase
    .from("session_groups")
    .delete()
    .eq("session_id", sessionId)
    .eq("group_id", groupId);
  return error ? { error: error.message } : {};
}
