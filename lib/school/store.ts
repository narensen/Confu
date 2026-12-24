"use client";

import { createClient } from "@/lib/supabase/client";
import type { Due } from "./ics";
import { readSchool, type School, type SchoolItem } from "./read";

export type { School, SchoolItem, SchoolLink } from "./read";

// Changes to a student's school work, saved on their own profile.

export const CLASSROOM = "classroom";
export const MANUAL = "manual";
export const MAX_LINKS = 5;
const MAX_ITEMS = 600;
const KEEP_DONE_DAYS = 45;

// The latest list from one place replaces its old one. What the student did
// with each item (done, its session) stays. Work the school says is handed in is done.
export function mergeSource(s: School, source: string, fresh: (Due & { done?: boolean })[], today: string): School {
  const before = new Map(s.items.filter((i) => i.source === source).map((i) => [i.uid, i]));
  const next = fresh.map(({ done, ...d }): SchoolItem => {
    const old = before.get(d.uid);
    before.delete(d.uid);
    return { ...d, id: `${source}:${d.uid}`, source, done: Boolean(done || old?.done), ...(old?.sessionId ? { sessionId: old.sessionId } : {}) };
  });
  // Calendars drop what's past. Late work isn't finished just because of that.
  const late = [...before.values()].filter((i) => i.due < today);
  return { ...s, items: tidy([...s.items.filter((i) => i.source !== source), ...next, ...late], today) };
}

function tidy(items: SchoolItem[], today: string): SchoolItem[] {
  const cutoff = Date.parse(today) - KEEP_DONE_DAYS * 86_400_000;
  return items
    .filter((i) => Date.parse(i.due) >= cutoff)
    .sort((a, b) => a.due.localeCompare(b.due))
    .slice(-MAX_ITEMS);
}

const EVENT = "confu:school";
export function onSchool(fn: (s: School) => void) {
  const listen = (e: Event) => fn((e as CustomEvent<School>).detail);
  window.addEventListener(EVENT, listen);
  return () => window.removeEventListener(EVENT, listen);
}

// Changes run one at a time, each on what's stored now, so a sync finishing
// late can't undo a tick made meanwhile.
let queue: Promise<unknown> = Promise.resolve();
export function updateSchool(change: (s: School) => School): Promise<School> {
  const run = queue.then(async () => {
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) throw new Error("Your session expired. Sign in again.");
    const { data, error } = await supabase.from("profiles").select("school").eq("id", auth.user.id).single();
    if (error) throw new Error("Couldn't read your school work. Try again.");
    const next = change(readSchool((data as { school: unknown }).school));
    const saved = await supabase.from("profiles").update({ school: next }).eq("id", auth.user.id);
    if (saved.error) throw new Error("Couldn't save your school work. Try again.");
    window.dispatchEvent(new CustomEvent(EVENT, { detail: next }));
    return next;
  });
  queue = run.catch(() => {});
  return run;
}
