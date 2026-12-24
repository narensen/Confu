import { connection } from "next/server";
import { clozeField, splitCloze } from "@/lib/cloze";
import { LENS } from "@/lib/discipline";
import type { ExamSheet } from "@/lib/exam";
import { colorOf, HIGHLIGHT_COLORS } from "@/lib/highlights";
import { paperNoteText, type PaperReview, type PaperXRay } from "@/lib/paper";
import { cueFor, revealFor, type ReviewItem } from "@/lib/review";
import { createClient } from "@/lib/supabase/server";

// A session to take elsewhere. format=md: one Markdown file (opens in
// Obsidian, Notion, any editor): the goal, the plan with what's done, every
// highlight and note by file, and paper X-Ray briefs & notes. format=anki: the
// session's review cards as an Anki import file (File → Import).
export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const id = url.searchParams.get("id") ?? "";
  const format = url.searchParams.get("format") === "anki" ? "anki" : "md";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Invalid session" }, { status: 400 });

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) return Response.json({ error: "Unauthorized" }, { status: 401 });

  // Row-level security: only the student's own session and its rows.
  const { data: session } = await supabase.from("study_sessions").select("id, title, kind").eq("id", id).maybeSingle();
  if (!session) return Response.json({ error: "Session not found" }, { status: 404 });
  const slug = session.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "confu-session";

  if (format === "anki") {
    const [{ data }, { data: docRows }] = await Promise.all([
      supabase.from("review_items").select("source, prompt, question, answer, page_number").eq("session_id", id).eq("suspended", false),
      supabase.from("documents").select("id, title, position, meta").eq("session_id", id).order("position").order("created_at"),
    ]);
    const cell = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\t/g, " ").replace(/\r?\n/g, "<br>");
    const tag = `confu::${slug}`;
    const rows = ((data ?? []) as Pick<ReviewItem, "source" | "prompt" | "question" | "answer" | "page_number">[]).flatMap((item) => {
      const cue = cueFor(item);
      const back = revealFor(item);
      if (!back) return [];
      const front = [cue.quote ? `“${cue.quote}”` : "", cue.question].filter(Boolean).join("<br><br>");
      return [`Basic\t${cell(front)}\t${cell(`${back.label}: ${back.body}`)}\t${tag} confu::${item.source}`];
    });
    // Also export Exam Cram Sheet formulas & pitfalls and Paper X-Ray notation
    // using Anki's native MathJax \(...\) syntax so equations render cleanly.
    const ankiDocs = (docRows ?? []) as { id: string; title: string; meta: { exam_sheet?: ExamSheet | null; xray?: PaperXRay | null } | null }[];
    for (const d of ankiDocs) {
      const sheet = d.meta?.exam_sheet;
      if (sheet) {
        for (const f of sheet.formulas ?? []) {
          const where = f.page ? ` (${d.title} · p. ${f.page})` : ` (${d.title})`;
          const front = `<b>${cell(f.term)}</b><br><small>${cell(where.trim())}</small>`;
          const parts = [f.latex ? `\\(${cell(f.latex)}\\)` : "", f.answer ? cell(f.answer) : ""].filter(Boolean);
          if (parts.length) rows.push(`Basic\t${front}\t${parts.join("<br><br>")}\t${tag} confu::exam-formula`);
        }
        for (const tr of sheet.traps ?? []) {
          const where = tr.page ? ` (${d.title} · p. ${tr.page})` : ` (${d.title})`;
          const front = `<b>Pitfall: ${cell(tr.title)}</b><br><small>${cell(where.trim())}</small>`;
          const back = [cell(tr.detail), tr.fix ? `<b>Check:</b> ${cell(tr.fix)}` : ""].filter(Boolean).join("<br><br>");
          if (back) rows.push(`Basic\t${front}\t${back}\t${tag} confu::exam-pitfall`);
        }
      }
      const xray = d.meta?.xray;
      if (xray?.notation?.length) {
        const math = LENS[xray.lens ?? "stem"].glossary.math; // terms and authorities are words, not symbols
        for (const sym of xray.notation) {
          const where = sym.page ? `${d.title} · p. ${sym.page}` : d.title;
          const front = `${math ? `\\(${cell(sym.symbol)}\\)` : `<b>${cell(sym.symbol)}</b>`}<br><small>${cell(where)}</small>`;
          rows.push(`Basic\t${front}\t${cell(sym.meaning)}\t${tag} confu::paper-notation`);
        }
      }
    }
    // Each highlight as a fill-in-the-blank, in the sentence it came from.
    const titles = new Map(ankiDocs.map((d) => [d.id, d.title]));
    const { data: marked } = ankiDocs.length
      ? await supabase.from("highlights").select("document_id, page_number, selected_text, note").in("document_id", [...titles.keys()]).eq("kind", "text").order("page_number").limit(300)
      : { data: [] };
    const marks = (marked ?? []) as { document_id: string; page_number: number; selected_text: string | null; note: string | null }[];
    if (marks.length) {
      const { data: pageRows } = await supabase
        .from("document_pages")
        .select("document_id, page_number, content")
        .in("document_id", [...new Set(marks.map((h) => h.document_id))])
        .in("page_number", [...new Set(marks.map((h) => h.page_number))]);
      const pages = new Map((pageRows ?? []).map((p) => [`${p.document_id}:${p.page_number}`, String(p.content ?? "")]));
      for (const h of marks) {
        const cloze = splitCloze(pages.get(`${h.document_id}:${h.page_number}`) ?? "", h.selected_text ?? "");
        if (!cloze) continue;
        const extra = [h.note ? cell(h.note) : "", `<small>${cell(titles.get(h.document_id) ?? "PDF")} · p. ${h.page_number}</small>`].filter(Boolean).join("<br>");
        rows.push(`Cloze\t${clozeField(cloze, cell)}\t${extra}\t${tag} confu::cloze`);
      }
    }
    const body = ["#separator:tab", "#html:true", "#notetype column:1", "#tags column:4", ...rows].join("\n");
    return new Response(body, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Content-Disposition": `attachment; filename="${slug}-anki.txt"`, "Cache-Control": "no-store" },
    });
  }

  const [{ data: plan }, { data: docRows }] = await Promise.all([
    supabase.from("study_plans").select("id, goal, goal_title, goal_summary, deadline, minutes_per_day, phases").eq("session_id", id).maybeSingle(),
    supabase.from("documents").select("id, title, position, source_url, meta").eq("session_id", id).order("position").order("created_at"),
  ]);
  const docs = (docRows ?? []) as { id: string; title: string; source_url: string | null; meta: Record<string, unknown> | null }[];
  const docIds = docs.map((d) => d.id);
  const label = new Map(docs.map((d, i) => [d.id, `D${i + 1}`]));
  const [{ data: topicRows }, { data: highlightRows }, { data: reviewRows }, { data: savedRows }] = await Promise.all([
    plan ? supabase.from("plan_topics").select("title, phase, status, source, document_id, page_start, page_end, objectives").eq("plan_id", plan.id).order("position") : Promise.resolve({ data: [] }),
    docIds.length ? supabase.from("highlights").select("document_id, kind, page_number, color, selected_text, vlm_description, note").in("document_id", docIds).order("page_number") : Promise.resolve({ data: [] }),
    docIds.length ? supabase.from("paper_reviews").select("document_id, passes_done, pass1, pass2, pass3").in("document_id", docIds) : Promise.resolve({ data: [] }),
    // Tutor answers the student saved (migration 0041; none before it).
    supabase.from("saved_answers").select("question, answer, created_at").eq("session_id", id).order("created_at"),
  ]);

  const out: string[] = [`# ${session.title}`, "", `_Exported from Confu on ${new Date().toISOString().slice(0, 10)}._`, ""];
  const one = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

  if (plan) {
    out.push("## Goal", "", `**${one(plan.goal_title) || "Study goal"}**`, "");
    if (plan.goal_summary) out.push(one(plan.goal_summary), "");
    out.push(`Deadline ${plan.deadline} · ${+(plan.minutes_per_day / 60).toFixed(2)} h a day`, "");
    const topics = (topicRows ?? []) as { title: string; phase: number; status: string; source: string; document_id: string | null; page_start: number | null; page_end: number | null; objectives: string[] }[];
    const phases = ((plan.phases as { title: string }[] | null) ?? []).map((p) => p.title);
    out.push("## Plan", "");
    let phase = -1;
    for (const t of topics) {
      if (t.phase !== phase) {
        phase = t.phase;
        out.push(`### ${phases[phase] ?? `Phase ${phase + 1}`}`, "");
      }
      const where =
        t.source === "pdf" && t.document_id && t.page_start
          ? ` (${label.get(t.document_id) ?? "PDF"} ${t.page_start === t.page_end ? `p. ${t.page_start}` : `pp. ${t.page_start}–${t.page_end}`})`
          : "";
      out.push(`- [${t.status === "completed" ? "x" : " "}] ${one(t.title)}${where}`);
      for (const o of t.objectives ?? []) out.push(`  - ${one(o)}`);
    }
    out.push("");
  }

  if (docs.length) {
    out.push("## Files", "");
    for (const d of docs) out.push(`- ${label.get(d.id)}: ${one(d.title)}${d.source_url ? ` (${d.source_url})` : ""}`);
    out.push("");
  }

  const highlights = (highlightRows ?? []) as { document_id: string; kind: string; page_number: number; color: string; selected_text: string | null; vlm_description: string | null; note: string | null }[];
  if (highlights.length) {
    out.push("## Highlights and notes", "");
    for (const d of docs) {
      const mine = highlights.filter((h) => h.document_id === d.id);
      if (!mine.length) continue;
      out.push(`### ${label.get(d.id)}: ${one(d.title)}`, "");
      for (const h of mine) {
        if (h.kind === "region") {
          const desc = one((h.vlm_description ?? "").split("\n")[0]).slice(0, 300);
          out.push(desc ? `- Figure, p. ${h.page_number}: ${desc}` : `- Recall mask, p. ${h.page_number}`);
        } else {
          out.push(`- p. ${h.page_number} · ${HIGHLIGHT_COLORS[colorOf(h.color)].label}: “${one(h.selected_text)}”`);
        }
        if (h.note) out.push(`  - Note: ${one(h.note)}`);
      }
      out.push("");
    }
  }

  const saved = (savedRows ?? []) as { question: string | null; answer: string; created_at: string }[];
  if (saved.length) {
    out.push("## Saved from the tutor", "");
    for (const a of saved) {
      out.push(`### ${one(a.question?.replace(/[*_`#>]/g, "")) || "Saved answer"}`, "", `_Saved ${a.created_at.slice(0, 10)}_`, "", a.answer.trim(), "");
    }
  }

  const reviews = (reviewRows ?? []) as PaperReview[];
  const reviewByDoc = new Map(reviews.map((r) => [r.document_id, r]));
  const paperExports = docs.filter((d) => {
    const r = reviewByDoc.get(d.id);
    const xray = (d.meta as { xray?: PaperXRay } | null)?.xray;
    return Boolean(xray?.tldr || (r && paperNoteText(r).trim()));
  });
  if (paperExports.length) {
    out.push("## Paper briefs and notes", "");
    for (const d of paperExports) {
      const r = reviewByDoc.get(d.id);
      const xray = (d.meta as { xray?: PaperXRay } | null)?.xray;
      out.push(`### ${one(d.title) || "Paper"}`, "");
      if (xray?.tldr) {
        const names = LENS[xray.lens ?? "stem"].brief;
        out.push(`**${names.lead}:** ${xray.tldr}`, "");
        if (xray.problem) out.push(`- ${names.problem}: ${xray.problem}`);
        if (xray.method) out.push(`- ${names.method}: ${xray.method}`);
        if (xray.evidence) out.push(`- ${names.evidence}: ${xray.evidence}`);
        out.push("");
      }
      if (xray?.notation?.length) {
        const { tab, math } = LENS[xray.lens ?? "stem"].glossary;
        out.push(`**${tab}**`, "");
        for (const s of xray.notation) out.push(`- ${math ? `$${s.symbol}$` : `**${s.symbol}**`}${s.page ? ` (p. ${s.page})` : ""}: ${s.meaning}`);
        out.push("");
      }
      const note = paperNoteText(r).trim();
      if (note) {
        out.push("**Notes**", "", note, "");
      }
    }
  }

  const examExports = docs.filter((d) => Boolean((d.meta as { exam_sheet?: ExamSheet } | null)?.exam_sheet?.summary));
  if (examExports.length) {
    out.push("## Exam cram sheets", "");
    for (const d of examExports) {
      const sheet = (d.meta as { exam_sheet: ExamSheet }).exam_sheet;
      out.push(`### ${label.get(d.id)}: ${one(d.title)}`, "");
      if (sheet.summary) out.push(sheet.summary, "");
      if (sheet.topics?.length) {
        out.push("**Core concepts**", "");
        for (const t of sheet.topics) out.push(`- **${t.title}** (${t.weight}, p. ${t.page}) — ${t.summary}`);
        out.push("");
      }
      if (sheet.formulas?.length) {
        out.push(`**${LENS[sheet.lens ?? "stem"].cram.cards}**`, "");
        for (const f of sheet.formulas) {
          out.push(`- **${f.term}**${f.latex ? ` — $${f.latex}$` : ""}${f.page ? ` (p. ${f.page})` : ""}: ${f.answer}`);
        }
        out.push("");
      }
      if (sheet.traps?.length) {
        out.push(`**${LENS[sheet.lens ?? "stem"].cram.traps}**`, "");
        for (const tr of sheet.traps) {
          out.push(`- **${tr.title}**${tr.page ? ` (p. ${tr.page})` : ""}: ${tr.detail}${tr.fix ? ` *Check:* ${tr.fix}` : ""}`);
        }
        out.push("");
      }
    }
  }

  return new Response(out.join("\n").trim() + "\n", {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="${slug}.md"`, "Cache-Control": "no-store" },
  });
}
