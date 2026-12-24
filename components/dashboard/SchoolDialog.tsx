"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ask, toast } from "@/components/dialogs";
import { Modal } from "@/components/Modal";
import { Button, Eyebrow, Input, labelClass } from "@/components/ui";
import { ago } from "@/lib/format-usage";
import { classroomConfigured, prepareClassroom, syncClassroom } from "@/lib/school/classroom";
import { MANUAL, updateSchool, type School } from "@/lib/school/store";
import { addCalendarFile, addCalendarLink, removeLink, type Added } from "@/lib/school/sync";
import { track } from "@/lib/telemetry";
import { useToday } from "@/lib/use-today";

const WHERE: [string, string][] = [
  ["Canvas", "Calendar → Calendar Feed, on the right"],
  ["Moodle", "Calendar → Import or export calendars → Export calendar → Get calendar URL"],
  ["Blackboard", "Calendar → Calendar Settings → the ⋯ menu → share the calendar"],
  ["Brightspace", "Calendar → Subscribe (your school may have it off)"],
  ["Microsoft Teams", "Only if your teacher adds assignments to calendars: Outlook on the web → Settings → Calendar → Shared calendars → Publish a calendar → ICS link. Your school may have it off"],
  ["Google Calendar", "On a computer: the calendar's settings → Integrate calendar → Secret address in iCal format. Class calendars may not offer it"],
];

const message = (a: Added) =>
  `${a.count ? `Added ${a.count} due date${a.count === 1 ? "" : "s"}.` : "Connected. It has no due dates yet."}${a.skipped ? ` Left out ${a.skipped} lesson${a.skipped === 1 ? "" : "s"} and other events.` : ""}`;

// Where a student's due dates come from: a calendar link that stays up to
// date, a calendar file, Google Classroom, or typed in.
export function SchoolDialog({ school, onDone, onClose }: { school: School; onDone: (id: string, done: boolean) => void; onClose: () => void }) {
  const today = useToday() ?? "";
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [course, setCourse] = useState("");
  const [due, setDue] = useState("");
  const [ready, setReady] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!classroomConfigured) return;
    let live = true;
    prepareClassroom().then(
      () => live && setReady(true),
      () => live && setError("Couldn't load Google. Check your connection or ad blocker."),
    );
    return () => {
      live = false;
    };
  }, []);

  async function run(label: string, source: string, work: () => Promise<string | null>) {
    setBusy(label);
    setError(null);
    try {
      const said = await work();
      if (said) toast(said);
      track("school.add", { source });
      return true;
    } catch (err) {
      const m = err instanceof Error ? err.message : "That didn't work. Try again.";
      if (m !== "CANCELLED") setError(m);
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function addLink(e: FormEvent) {
    e.preventDefault();
    if (await run("Reading your calendar…", "link", async () => message(await addCalendarLink(url)))) setUrl("");
  }
  async function addOne(e: FormEvent) {
    e.preventDefault();
    const uid = crypto.randomUUID();
    const item = { id: `${MANUAL}:${uid}`, uid, title: title.trim().slice(0, 200), course: course.trim().slice(0, 120), due, url: null, source: MANUAL, done: false };
    if (!item.title || !due) return;
    if (await run("Saving…", MANUAL, async () => (await updateSchool((s) => ({ ...s, items: [...s.items, item] })), null))) {
      setTitle("");
      setDue("");
    }
  }

  const upcoming = school.items.filter((i) => !i.done || i.due >= today).sort((a, b) => a.due.localeCompare(b.due));
  const heading = "font-medium";
  return (
    <Modal open onClose={onClose} labelledBy="school-title" className="max-w-xl" dismissable={!busy} closeOnEscape={!busy}>
      <div className="flex items-start justify-between gap-4 px-6 pt-5">
        <div>
          <Eyebrow>School</Eyebrow>
          <h2 id="school-title" className="mt-1 font-serif text-2xl">
            Your due dates
          </h2>
          <p className="mt-1 text-sm text-muted">See everything your school set beside your study plan, and start on it from there.</p>
        </div>
        <button type="button" onClick={onClose} disabled={Boolean(busy)} aria-label="Close" className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-paper disabled:opacity-30">
          ✕
        </button>
      </div>

      <div className="space-y-6 px-6 py-5">
        {classroomConfigured && (
          <section>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className={heading}>Google Classroom</h3>
                <p className="mt-0.5 text-xs text-muted">
                  {school.classroomAt ? `Updated ${ago(school.classroomAt)}. Google asks you to press this each time.` : "Your classes, their work, and what you've handed in. Read-only."}
                </p>
              </div>
              <Button
                variant="ghost"
                disabled={!ready || Boolean(busy)}
                onClick={() =>
                  void run("Reading Google Classroom…", "classroom", async () => {
                    const r = await syncClassroom();
                    return `${r.count} due date${r.count === 1 ? "" : "s"} from ${r.classes} class${r.classes === 1 ? "" : "es"}.`;
                  })
                }
              >
                {school.classroomAt ? "Update" : "Connect"}
              </Button>
            </div>
          </section>
        )}

        <form onSubmit={addLink}>
          <label htmlFor="school-url" className={labelClass}>
            Calendar link
          </label>
          <div className="flex gap-2">
            <Input id="school-url" value={url} onChange={(e) => setUrl(e.target.value)} disabled={Boolean(busy)} autoComplete="off" spellCheck={false} placeholder="https://… or webcal://…" className="min-w-0" />
            <Button type="submit" disabled={!url.trim() || Boolean(busy)}>
              Connect
            </Button>
          </div>
          <p className="mt-1.5 text-xs text-muted">
            Stays up to date by itself. Or{" "}
            <button type="button" disabled={Boolean(busy)} onClick={() => file.current?.click()} className="underline underline-offset-2 hover:text-ink">
              add a calendar file (.ics)
            </button>{" "}
            once.
          </p>
          <input
            ref={file}
            type="file"
            accept=".ics,text/calendar"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void run("Reading the file…", "file", async () => message(await addCalendarFile(f)));
            }}
          />
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-muted hover:text-ink">Where do I find my link?</summary>
            <dl className="mt-2 space-y-2 text-xs leading-relaxed">
              {WHERE.map(([name, how]) => (
                <div key={name}>
                  <dt className="font-medium">{name}</dt>
                  <dd className="text-muted">{how}.</dd>
                </div>
              ))}
            </dl>
          </details>
          {school.links.length > 0 && (
            <ul className="mt-3 divide-y divide-line rounded-xl border border-line">
              {school.links.map((l) => (
                <li key={l.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate">{l.label}</span>
                  <span className="shrink-0 font-mono text-xs text-muted">{l.syncedAt ? ago(l.syncedAt) : "not read yet"}</span>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={async () => {
                      if (!(await ask({ title: "Remove this calendar?", body: "Its due dates go too. Sessions you started from them stay.", confirm: "Remove", danger: true }))) return;
                      void run("Removing…", "remove", async () => (await removeLink(l.id), null));
                    }}
                    className="shrink-0 text-xs text-muted hover:text-danger"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </form>

        <form onSubmit={addOne}>
          <h3 className={heading}>Add one yourself</h3>
          <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_9rem]">
            <Input value={title} maxLength={200} required aria-label="What's due" placeholder="e.g. Lab report 3" onChange={(e) => setTitle(e.target.value)} disabled={Boolean(busy)} />
            <Input value={course} maxLength={120} aria-label="Class" placeholder="Class (optional)" onChange={(e) => setCourse(e.target.value)} disabled={Boolean(busy)} />
            <Input type="date" value={due} required min={today || undefined} aria-label="Due date" onChange={(e) => setDue(e.target.value)} disabled={Boolean(busy)} />
            <Button type="submit" variant="ghost" disabled={!title.trim() || !due || Boolean(busy)}>
              Add
            </Button>
          </div>
        </form>

        {error && (
          <p role="alert" className="animate-pop rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        {upcoming.length > 0 && (
          <section>
            <h3 className={heading}>All due dates</h3>
            <ul className="mt-2 max-h-72 divide-y divide-line overflow-y-auto rounded-xl border border-line">
              {upcoming.map((i) => (
                <li key={i.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <input type="checkbox" checked={i.done} onChange={(e) => onDone(i.id, e.target.checked)} aria-label={`“${i.title}” is done`} className="size-4 shrink-0 cursor-pointer accent-[var(--ink)]" />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate ${i.done ? "text-muted line-through" : ""}`}>{i.title}</span>
                    {i.course && <span className="block truncate text-xs text-muted">{i.course}</span>}
                  </span>
                  {i.url && (
                    <a href={i.url} target="_blank" rel="noopener noreferrer" aria-label={`Open “${i.title}” at school`} className="shrink-0 text-xs text-muted hover:text-ink">
                      Open ↗
                    </a>
                  )}
                  <span className="shrink-0 font-mono text-xs text-muted">{new Date(`${i.due}T12:00`).toLocaleDateString([], { day: "numeric", month: "short" })}</span>
                  {i.source === MANUAL && (
                    <button type="button" aria-label={`Delete “${i.title}”`} onClick={() => void run("Deleting…", "delete", async () => (await updateSchool((s) => ({ ...s, items: s.items.filter((x) => x.id !== i.id) })), null))} className="shrink-0 text-xs text-muted hover:text-danger">
                      ✕
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      {busy && (
        <p role="status" className="border-t border-ink bg-paper px-6 py-3 text-sm">
          {busy}
        </p>
      )}
    </Modal>
  );
}
