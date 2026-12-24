import { toISODate } from "@/lib/schedule";

// Reads due dates out of a school calendar (.ics): the link Canvas, Moodle,
// Blackboard, Brightspace or Outlook gives a student, or a file saved from one.
// Runs in the browser, so times land on the student's own day.

export type Due = { uid: string; title: string; course: string; due: string; url: string | null };

// Dates kept: a little behind (late work) to about a school year ahead.
const DAYS_BACK = 14;
const DAYS_AHEAD = 300;
const MAX_ITEMS = 300;

const WORK = /\b(due|assignments?|homework|essay|quiz(zes)?|exams?|tests?|midterms?|finals?|submission|submit|deadline|coursework|projects?|papers?|reports?|problem sets?|labs?|worksheets?|presentations?)\b/i;

const unescape = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").replace(/\s+/g, " ").trim();
export const safeUrl = (s: unknown): string | null => (typeof s === "string" && /^https?:\/\/\S+$/i.test(s) && s.length <= 1000 ? s : null);

// "20261224", "20261224T093000", "20261224T093000Z" → the student's local day, and the time in ms.
function when(value: string | undefined): { day: string; at: number; allDay: boolean } | null {
  const m = value?.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [y, mo, d, h, mi] = [1, 2, 3, 4, 5].map((i) => Number(m[i] ?? 0));
  const date = m[7] ? new Date(Date.UTC(y, mo - 1, d, h, mi)) : new Date(y, mo - 1, d, h, mi);
  return { day: toISODate(date), at: date.getTime(), allDay: !m[4] };
}

export function parseCalendar(text: string, now = new Date()): { items: Due[]; skipped: number } {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/); // long lines are folded
  const from = toISODate(new Date(now.getTime() - DAYS_BACK * 86_400_000));
  const to = toISODate(new Date(now.getTime() + DAYS_AHEAD * 86_400_000));
  const items = new Map<string, Due>();
  let skipped = 0;
  let ev: Record<string, string> | null = null;
  let nested = 0; // an alarm inside an event has properties of its own

  for (const line of lines) {
    if (/^BEGIN:VEVENT$/i.test(line)) {
      ev = {};
      nested = 0;
    } else if (ev && /^BEGIN:/i.test(line)) nested++;
    else if (ev && nested && /^END:/i.test(line)) nested--;
    else if (ev && /^END:VEVENT$/i.test(line)) {
      const start = when(ev.DTSTART);
      const raw = unescape(ev.SUMMARY ?? "");
      if (start && raw && start.day >= from && start.day <= to && !/^CANCELLED$/i.test(ev.STATUS ?? "")) {
        if (!isWork(ev, raw, start)) skipped++;
        else {
          const { title, course } = names(raw, unescape(ev.CATEGORIES ?? ""));
          const uid = (ev.UID || `${raw}|${start.day}`).slice(0, 200);
          items.set(uid, { uid, title, course, due: start.day, url: safeUrl(ev.URL) });
        }
      }
      ev = null;
    } else if (ev && !nested) {
      const m = line.match(/^([A-Za-z-]+)(?:;[^:;=]+=(?:"[^"]*"|[^:;"]*))*:(.*)$/);
      if (m) ev[m[1].toUpperCase()] ??= m[2].trim();
    }
  }
  const sorted = [...items.values()].sort((a, b) => a.due.localeCompare(b.due));
  return { items: sorted.slice(0, MAX_ITEMS), skipped };
}

// A due date is a moment or one whole day. A lesson has a length or repeats,
// and a holiday runs for days: those are timetable, unless the name says work.
function isWork(ev: Record<string, string>, title: string, start: { at: number; allDay: boolean }): boolean {
  if (/[-–]\s*(available|availability (starts|ends))$/i.test(title)) return false;
  if (ev.RRULE || ev["RECURRENCE-ID"]) return false;
  if (WORK.test(title)) return true;
  const end = when(ev.DTEND);
  if (!end) return true;
  const length = end.at - start.at;
  return start.allDay ? length <= 90_000_000 : length <= 60_000;
}

// "Essay 1 [BIO 101]" (Canvas) → title and course. Moodle puts the course in CATEGORIES.
function names(raw: string, categories: string) {
  const tail = raw.match(/^(.+?)\s*\[([^\]]+)\]$/);
  const title = (tail ? tail[1] : raw)
    .replace(/^(assignment|due)\s*:\s*/i, "")
    .replace(/\s+(is due|[-–]\s*due)$/i, "")
    .trim();
  return { title: (title || raw).slice(0, 200), course: (tail ? tail[2] : categories).slice(0, 120) };
}
