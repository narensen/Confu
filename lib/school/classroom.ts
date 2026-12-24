"use client";

import { script } from "@/lib/import/drive";
import { toISODate } from "@/lib/schedule";
import type { Due } from "./ics";
import { CLASSROOM, mergeSource, updateSchool } from "./store";

// Google Classroom: a student's classes, their work and what's handed in.
// Read-only, and only in the browser: the access token never reaches Confu.
// Off until NEXT_PUBLIC_GOOGLE_CLASSROOM=on, because Google has to approve
// these permissions before students outside the test list can grant them.

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
export const classroomConfigured = Boolean(CLIENT_ID) && process.env.NEXT_PUBLIC_GOOGLE_CLASSROOM === "on";

const SCOPES = ["https://www.googleapis.com/auth/classroom.courses.readonly", "https://www.googleapis.com/auth/classroom.coursework.me.readonly"];

type TokenReply = { access_token?: string; scope?: string; error?: string };
let client: { requestAccessToken(o?: Record<string, unknown>): void } | null = null;
let pending: { resolve: (t: string) => void; reject: (e: Error) => void } | null = null;

// Loaded before the click: browsers only allow the sign-in window straight from one.
export async function prepareClassroom() {
  await script("https://accounts.google.com/gsi/client");
  client ??= window.google!.accounts.oauth2.initTokenClient({
    client_id: CLIENT_ID,
    scope: SCOPES.join(" "),
    callback: (r: TokenReply) => {
      const granted = new Set((r.scope ?? "").split(" "));
      if (!r.access_token) pending?.reject(new Error("Google didn't allow it. Your school may block apps it hasn't approved: use a calendar link instead."));
      else if (!SCOPES.every((s) => granted.has(s))) pending?.reject(new Error("Confu needs both boxes ticked: your classes, and your work in them."));
      else pending?.resolve(r.access_token);
      pending = null;
    },
    error_callback: (e: { type?: string }) => {
      pending?.reject(new Error(e.type === "popup_failed_to_open" ? "Your browser blocked Google's window. Allow pop-ups for this site, then try again." : "CANCELLED"));
      pending = null;
    },
  });
}

type Course = { id: string; name?: string };
type Work = {
  id: string;
  title?: string;
  alternateLink?: string;
  dueDate?: { year?: number; month?: number; day?: number };
  dueTime?: { hours?: number; minutes?: number };
};
type Submission = { courseWorkId?: string; state?: string };

async function all<T>(token: string, path: string, key: string, params: Record<string, string>): Promise<T[]> {
  const out: T[] = [];
  let page = "";
  for (let i = 0; i < 5; i++) {
    const q = new URLSearchParams({ ...params, pageSize: "100", ...(page ? { pageToken: page } : {}) });
    const res = await fetch(`https://classroom.googleapis.com/v1/${path}?${q}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(res.status === 403 ? "Google Classroom refused. This account may not have Classroom, or your school blocks it." : `Google Classroom error (${res.status}). Try again.`);
    const body = (await res.json()) as Record<string, unknown>;
    out.push(...((body[key] as T[] | undefined) ?? []));
    page = (body.nextPageToken as string | undefined) ?? "";
    if (!page) break;
  }
  return out;
}

// Google gives the due date and time in UTC; without a time it's the end of that day.
export function classroomDue(w: Work): string | null {
  const d = w.dueDate;
  if (!d?.year || !d.month || !d.day) return null;
  if (!w.dueTime) return `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;
  return toISODate(new Date(Date.UTC(d.year, d.month - 1, d.day, w.dueTime.hours ?? 0, w.dueTime.minutes ?? 0)));
}

// Call straight from a click, after prepareClassroom() has finished.
export async function syncClassroom(): Promise<{ count: number; classes: number }> {
  if (!client) throw new Error("Google is still loading. Try again in a moment.");
  pending?.reject(new Error("CANCELLED"));
  const signIn = new Promise<string>((resolve, reject) => (pending = { resolve, reject }));
  client.requestAccessToken({ prompt: "" });
  const token = await signIn;

  const courses = await all<Course>(token, "courses", "courses", { studentId: "me", courseStates: "ACTIVE" });
  const now = new Date();
  const from = toISODate(new Date(now.getTime() - 14 * 86_400_000));
  const lists = await Promise.all(
    courses.slice(0, 30).map(async (c) => {
      const id = encodeURIComponent(c.id);
      const [work, subs] = await Promise.all([
        all<Work>(token, `courses/${id}/courseWork`, "courseWork", { orderBy: "dueDate desc" }),
        all<Submission>(token, `courses/${id}/courseWork/-/studentSubmissions`, "studentSubmissions", { userId: "me" }),
      ]);
      const handedIn = new Set(subs.filter((s) => s.state === "TURNED_IN" || s.state === "RETURNED").map((s) => s.courseWorkId));
      return work.flatMap((w): (Due & { done: boolean })[] => {
        const due = classroomDue(w);
        if (!due || due < from) return [];
        return [{ uid: `${c.id}-${w.id}`, title: (w.title ?? "Untitled work").slice(0, 200), course: (c.name ?? "").slice(0, 120), due, url: w.alternateLink ?? null, done: handedIn.has(w.id) }];
      });
    }),
  );
  const items = lists.flat();
  await updateSchool((s) => ({ ...mergeSource(s, CLASSROOM, items, toISODate(now)), classroomAt: now.toISOString() }));
  return { count: items.length, classes: courses.length };
}
