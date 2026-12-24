"use client";

import { JSON_HEADERS } from "@/lib/ai-errors";
import { toISODate } from "@/lib/schedule";
import { parseCalendar } from "./ics";
import { MAX_LINKS, mergeSource, updateSchool, type School, type SchoolLink } from "./store";

const today = () => toISODate(new Date());
const STALE_MS = 3 * 3_600_000;

async function fetchCalendar(url: string) {
  const res = await fetch("/api/school/calendar", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ url }) });
  if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't open that calendar.");
  return parseCalendar(await res.text());
}

export type Added = { count: number; skipped: number };

export async function addCalendarLink(raw: string): Promise<Added> {
  const url = raw.trim().replace(/^webcals?:/i, "https:");
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    throw new Error("Paste the whole link, starting with https:// or webcal://");
  }
  const { items, skipped } = await fetchCalendar(url);
  await updateSchool((s) => {
    const known = s.links.find((l) => l.url === url);
    if (!known && s.links.length >= MAX_LINKS) throw new Error(`You can connect ${MAX_LINKS} calendars. Remove one first.`);
    const link: SchoolLink = { id: known?.id ?? crypto.randomUUID(), url, label: host.slice(0, 80), syncedAt: new Date().toISOString() };
    return mergeSource({ ...s, links: [...s.links.filter((l) => l.id !== link.id), link] }, link.id, items, today());
  });
  return { count: items.length, skipped };
}

export async function addCalendarFile(file: File): Promise<Added> {
  if (file.size > 3_000_000) throw new Error("That file is over 3 MB.");
  const body = await file.text();
  if (!/^\s*BEGIN:VCALENDAR/i.test(body)) throw new Error("That isn't a calendar file (.ics).");
  const { items, skipped } = parseCalendar(body);
  // Named after the file, so importing a newer copy updates it.
  await updateSchool((s) => mergeSource(s, `file-${file.name.slice(0, 50)}`, items, today()));
  return { count: items.length, skipped };
}

export const removeLink = (id: string) =>
  updateSchool((s) => ({ ...s, links: s.links.filter((l) => l.id !== id), items: s.items.filter((i) => i.source !== id) }));

// Quietly bring calendars up to date when the library opens. One that fails
// (a school's site is down) keeps its last list and is tried again next time.
export async function refreshLinks(school: School) {
  const stale = school.links.filter((l) => !l.syncedAt || Date.now() - Date.parse(l.syncedAt) > STALE_MS);
  await Promise.allSettled(
    stale.map(async (l) => {
      const { items } = await fetchCalendar(l.url);
      await updateSchool((s) =>
        s.links.some((x) => x.id === l.id)
          ? mergeSource({ ...s, links: s.links.map((x) => (x.id === l.id ? { ...x, syncedAt: new Date().toISOString() } : x)) }, l.id, items, today())
          : s,
      );
    }),
  );
}
