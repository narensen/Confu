"use server";

// Document group CRUD — groups let a single chapter/document appear in
// multiple study sessions without duplicating the uploaded file.

import { requireUser } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import type { DocumentGroup, DocumentGroupDoc, GroupSummary, SessionGroup } from "@/lib/types";

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

export async function createGroup(name: string, description?: string): Promise<{ data: DocumentGroup | null; error?: string }> {
  await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("document_groups")
    .insert({ name: name.trim().slice(0, 200), description: description?.trim() || null })
    .select()
    .single();
  return error ? { data: null, error: error.message } : { data };
}

export async function updateGroup(groupId: string, patch: { name?: string; description?: string | null }): Promise<{ error?: string }> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase
    .from("document_groups")
    .update({ ...(patch.name ? { name: patch.name.trim().slice(0, 200) } : {}), description: patch.description ?? null })
    .eq("id", groupId);
  return error ? { error: error.message } : {};
}

export async function deleteGroup(groupId: string): Promise<{ error?: string }> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.from("document_groups").delete().eq("id", groupId);
  return error ? { error: error.message } : {};
}

/** List all groups the current user owns, with doc count and attached session ids. */
export async function listGroups(): Promise<GroupSummary[]> {
  await requireUser();
  const supabase = await createClient();

  const [{ data: groups }, { data: groupDocs }, { data: sessionGroups }] = await Promise.all([
    supabase.from("document_groups").select("*").order("updated_at", { ascending: false }),
    supabase.from("document_group_docs").select("group_id, document_id"),
    supabase.from("session_groups").select("session_id, group_id"),
  ]);

  const docCount = new Map<string, number>();
  for (const gd of groupDocs ?? []) {
    docCount.set(gd.group_id, (docCount.get(gd.group_id) ?? 0) + 1);
  }

  const sessionIds = new Map<string, string[]>();
  for (const sg of sessionGroups ?? []) {
    if (!sessionIds.has(sg.group_id)) sessionIds.set(sg.group_id, []);
    sessionIds.get(sg.group_id)!.push(sg.session_id);
  }

  return (groups ?? []).map((g) => ({
    ...g,
    doc_count: docCount.get(g.id) ?? 0,
    session_ids: sessionIds.get(g.id) ?? [],
  }));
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
    supabase.from("document_group_docs").select("group_id, document_id").in("group_id", groupIds),
    supabase.from("session_groups").select("session_id, group_id").in("group_id", groupIds),
  ]);

  const docCount = new Map<string, number>();
  for (const gd of groupDocs ?? []) {
    docCount.set(gd.group_id, (docCount.get(gd.group_id) ?? 0) + 1);
  }
  const sessionIdMap = new Map<string, string[]>();
  for (const r of sessionGroups ?? []) {
    if (!sessionIdMap.has(r.group_id)) sessionIdMap.set(r.group_id, []);
    sessionIdMap.get(r.group_id)!.push(r.session_id);
  }

  return (groups ?? []).map((g) => ({
    ...g,
    doc_count: docCount.get(g.id) ?? 0,
    session_ids: sessionIdMap.get(g.id) ?? [],
  }));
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
