import { type Due, safeUrl } from "./ics";

// A student's school work: due dates, what's done, and the calendar links
// they come from. One JSON value on their own profile (migration 0043).

export type SchoolItem = Due & { id: string; source: string; done: boolean; sessionId?: string };
export type SchoolLink = { id: string; url: string; label: string; syncedAt: string | null };
export type School = { items: SchoolItem[]; links: SchoolLink[]; classroomAt?: string };

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

// What's stored is JSON from an older version, or nothing at all: keep what fits.
export function readSchool(raw: unknown): School {
  const r = (raw ?? {}) as { items?: unknown; links?: unknown; classroomAt?: unknown };
  const items = (Array.isArray(r.items) ? r.items : []) as Partial<SchoolItem>[];
  const links = (Array.isArray(r.links) ? r.links : []) as Partial<SchoolLink>[];
  return {
    items: items
      .filter((i) => i && i.id && i.title && /^\d{4}-\d{2}-\d{2}$/.test(i.due ?? ""))
      .map((i) => ({
        id: text(i.id, 260),
        uid: text(i.uid, 200),
        title: text(i.title, 200),
        course: text(i.course, 120),
        due: i.due!,
        url: safeUrl(i.url),
        source: text(i.source, 60),
        done: i.done === true,
        ...(i.sessionId ? { sessionId: text(i.sessionId, 40) } : {}),
      })),
    links: links
      .filter((l) => l && l.id && safeUrl(l.url))
      .map((l) => ({ id: text(l.id, 40), url: l.url!, label: text(l.label, 80), syncedAt: l.syncedAt ?? null })),
    ...(typeof r.classroomAt === "string" ? { classroomAt: r.classroomAt } : {}),
  };
}
