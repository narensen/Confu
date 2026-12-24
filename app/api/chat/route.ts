import { after } from "next/server";
import { z } from "zod";
import { groqErrorResponse, resolveGroq } from "@/lib/ai-access";
import type { ChatCompletionMessageParam } from "groq-sdk/resources/chat/completions";
import { MODELS, modelBudget, stripReasoning } from "@/lib/groq";
import { createReasoningFilter } from "@/lib/visible-text";
import { currentTopic, scheduleStatus, toISODate } from "@/lib/schedule";
import { createClient } from "@/lib/supabase/server";
import { loadTutorState, retrieveContext } from "@/lib/tutor/context";
import { citeLabelsForTurn, displayUserTurn } from "@/lib/tutor/format";
import { updateLearnerMemory } from "@/lib/tutor/memory";
import type { PageRef } from "@/lib/tutor/context";
import { buildPaperInstruction, buildPaperSystemPrompt } from "@/lib/tutor/paper-prompts";
import { buildExamInstruction, buildExamSystemPrompt } from "@/lib/tutor/exam-prompts";
import { daysUntil } from "@/lib/exam";
import { LENS_QUERY } from "@/lib/tutor/lens";
import { keepCited, retrievedKeys } from "@/lib/tutor/keep-cited";
import { preferAnswerCitations } from "@/lib/tutor/page-role";
import { PAPER_TOOLS, runPaperTool, type Source } from "@/lib/tutor/tools";
import { buildSystemPrompt, buildUserInstruction } from "@/lib/tutor/prompts";
import { TUTOR_ACTIONS, type SavedAnswer } from "@/lib/types";
import { savedBlock } from "@/lib/tutor/saved";
import { languageBlock } from "@/lib/tutor/language";
import { logError } from "@/lib/log";

export const maxDuration = 60;

const Body = z.object({
  sessionId: z.uuid(),
  documentId: z.uuid().nullable().optional(), // the PDF currently open
  action: z.enum(TUTOR_ACTIONS),
  message: z.string().max(4000).optional(),
  page: z.number().int().positive().nullable().optional(),
  topicId: z.uuid().nullable().optional(),
  selection: z
    .object({ text: z.string().min(1).max(8000), page: z.number().int().positive(), documentId: z.uuid() })
    .nullable()
    .optional(),
  highlightId: z.uuid().nullable().optional(),
  // Files this question may cite. Absent means the whole session, as before.
  documentIds: z.array(z.uuid()).max(60).optional(),
  // Optional pasted/attached image (handwritten solution, whiteboard photo, screenshot).
  image: z.string().regex(/^data:image\/(jpeg|png|webp);base64,/).optional(),
  // Prepare the lesson and hand it to a harness or in-browser local LLM.
  local: z.boolean().optional(),
  // Tighter context budget for small (0.8B–4B) in-browser models so prefill stays fast.
  compact: z.boolean().optional(),
});

const MAX_CHAT_IMAGE_BYTES = 3_800_000;

const HISTORY_TURNS = 8;

// Text actions on a selected passage that send it to spaced review.
const ASKED_ACTIONS = new Set<string>([
  "ask",
  "summarize",
  "context",
  "simplify",
  "paper_intuition",
  "paper_math",
  "paper_critique",
  "exam_quiz",
  "exam_model",
  "exam_traps",
  "exam_mnemonic",
  "exam_hint",
]);

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const userId = auth?.claims?.sub;
  if (!userId) return new Response("Unauthorized", { status: 401 });

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new Response("Invalid request", { status: 400 });
  const { sessionId, documentId = null, action, message, page = null, topicId, selection = null, highlightId = null, documentIds, image, local = false, compact = false } = parsed.data;
  if (action === "chat" && !message?.trim() && !selection && !image) return new Response("Empty message", { status: 400 });
  if (image) {
    const rawBytes = Buffer.from(image.slice(image.indexOf(",") + 1), "base64").byteLength;
    if (rawBytes > MAX_CHAT_IMAGE_BYTES) {
      return Response.json({ error: "Image is too large — try a smaller screenshot or crop." }, { status: 413 });
    }
  }

  const state = await loadTutorState(supabase, sessionId);
  if (!state.session) return new Response("Not found", { status: 404 });
  const { materials } = state;
  const labelOf = (id: string | null | undefined) => materials.find((m) => m.id === id)?.label;

  const isPaper = state.session.kind === "paper";
  const isExam = state.session.kind === "exam";
  // "Find follow-ups" explicitly requests live scholarly search, even if cite-only is on.
  const citeMode = state.citeMode && action !== "paper_followups";
  // Paper and exam sessions have no topic plan.
  const topic = isPaper || isExam ? null : (state.topics.find((t) => t.id === topicId) ?? currentTopic(state.topics));
  const schedule = state.plan ? scheduleStatus(state.plan, state.topics, toISODate(new Date())) : null;

  let figure: { docId: string; page: number; label?: string; description: string } | null = null;
  if (highlightId) {
    const { data } = await supabase
      .from("highlights")
      .select("document_id, page_number, vlm_description")
      .eq("id", highlightId)
      .maybeSingle();
    if (data?.vlm_description) {
      figure = { docId: data.document_id, page: data.page_number, label: labelOf(data.document_id), description: data.vlm_description };
    }
  }

  const sel = selection && labelOf(selection.documentId) ? { ...selection, label: labelOf(selection.documentId) } : null;
  const current = documentId && page && labelOf(documentId) ? { docId: documentId, page, label: labelOf(documentId)! } : null;
  const focus = sel ? { docId: sel.documentId, page: sel.page } : figure ? { docId: figure.docId, page: figure.page } : null;

  // Chosen files, in session order. A highlighted passage, a captured figure,
  // and the topic being taught stay in even if that chip was off.
  const known = new Set(materials.map((m) => m.id));
  let scope: string[] | null = null;
  if (documentIds?.length) {
    const picked = new Set(documentIds.filter((id) => known.has(id)));
    if (sel && known.has(sel.documentId)) picked.add(sel.documentId);
    if (figure && known.has(figure.docId)) picked.add(figure.docId);
    if (topic?.document_id && known.has(topic.document_id) && (action === "teach" || action === "quiz" || action === "diagram")) {
      picked.add(topic.document_id);
    }
    const ordered = materials.map((m) => m.id).filter((id) => picked.has(id));
    if (ordered.length) scope = ordered;
  }

  const paperId = sel?.documentId ?? figure?.docId ?? (scope && documentId && !scope.includes(documentId) ? scope[0] : documentId);
  // In a study session, paper actions work on whichever paper is open.
  const paperAction = action.startsWith("paper_");
  const paper = isPaper || paperAction ? materials.find((m) => m.id === paperId) : undefined;
  const paperLens = (paper && state.lenses.get(paper.id)) || "stem";
  const focusXRay = paper ? state.xrays.get(paper.id) ?? null : null;

  // Give paper-level actions the opening (abstract/intro) and conclusion as
  // grounding alongside the page the researcher is currently reading.
  const extraPages: PageRef[] = [];
  if (paper && paperAction) {
    const n = paper.pageCount;
    const pages = action === "paper_critique" ? [1, n - 1, n] : [1, 2];
    for (const p of new Set(pages.filter((x) => x >= 1 && x <= n))) {
      extraPages.push({ docId: paper.id, page: p, reason: p >= n - 1 && n > 2 ? "end of the paper (conclusion / limitations)" : "start of the paper", max: 2000 });
    }
  }

  const query = [
    message,
    sel?.text,
    figure?.description?.slice(0, 300),
    action === "teach" || action === "quiz" || action === "diagram" ? `${topic?.title ?? ""} ${topic?.key_concepts.join(" ") ?? ""}` : "",
    paper && paperAction
      ? `${paper.title} ${
          action === "paper_math"
            ? LENS_QUERY[paperLens].math
            : action === "paper_critique"
              ? LENS_QUERY[paperLens].critique
              : action === "paper_intuition" || action === "paper_feynman"
                ? LENS_QUERY[paperLens].intuition
                : ""
        }`
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  const [{ excerpts, figures }, history, keptAnswers, profile] = await Promise.all([
    retrieveContext(supabase, {
      sessionId,
      materials,
      action,
      query,
      current,
      focus,
      topic,
      highlightId,
      extraPages,
      scopeIds: scope,
      maxBudget: compact ? 4_200 : undefined,
    }),
    // A cleared chat keeps its rows (study days stay on the streak) without the words.
    supabase
      .from("messages")
      .select("role, content")
      .eq("session_id", sessionId)
      .neq("content", "")
      .order("created_at", { ascending: false })
      .limit(HISTORY_TURNS),
    // Answers the student saved: in context all session. Missing table (before migration 0041): none.
    supabase.from("saved_answers").select("question, answer, created_at").eq("session_id", sessionId).order("created_at", { ascending: false }).limit(12),
    supabase.from("profiles").select("tutor_language").eq("id", userId).maybeSingle(), // empty before migration 0043
  ]);
  const saved = savedBlock((keptAnswers.data ?? []) as Pick<SavedAnswer, "question" | "answer" | "created_at">[]);

  const chosenIds = new Set(scope ?? []);
  const citeFiles = scope ? materials.filter((m) => chosenIds.has(m.id)).map((m) => ({ label: m.label, title: m.title })) : undefined;
  const shownCurrent = current && (!scope || scope.includes(current.docId)) ? { label: current.label, page: current.page } : null;
  const citeLabels = citeLabelsForTurn(citeFiles?.map((f) => f.label) ?? [], current?.label);

  const focusDocForExam = sel?.documentId ?? figure?.docId ?? documentId ?? materials[0]?.id ?? null;
  const focusExamSheet = isExam && focusDocForExam ? state.examSheets.get(focusDocForExam) ?? null : null;

  const prompt = isExam
    ? buildExamSystemPrompt({
        sessionTitle: state.session.title,
        materials,
        daysLeft: daysUntil(state.session.exam_date, toISODate(new Date())),
        focusSheet: focusExamSheet,
        lens: focusDocForExam ? state.lenses.get(focusDocForExam) : undefined,
        memory: state.memory,
        excerpts,
        figures,
        current: shownCurrent,
        citeMode,
        citeFiles,
      })
    : isPaper
    ? buildPaperSystemPrompt({
        sessionTitle: state.session.title,
        researchGoal: state.session.research_goal,
        materials,
        reviews: state.reviews,
        focusDocId: paper?.id ?? null,
        focusXRay,
        lens: paperLens,
        memory: state.memory,
        excerpts,
        figures,
        current: shownCurrent,
        citeMode,
        citeFiles,
      })
    : buildSystemPrompt({
        sessionTitle: state.session.title,
        materials,
        plan: state.plan,
        topics: state.topics,
        topic,
        schedule,
        memory: state.memory,
        excerpts,
        figures,
        current: shownCurrent,
        citeMode,
        citeFiles,
      });
  const system = prompt + saved + languageBlock((profile.data as { tutor_language: string | null } | null)?.tutor_language);
  const examAction = action.startsWith("exam_");
  const baseInstruction =
    ((isPaper || paperAction) && buildPaperInstruction(action, paper, materials, sel, message, paperLens)) ||
    ((isExam || examAction) && buildExamInstruction(action, materials, sel, shownCurrent, message)) ||
    buildUserInstruction({ action, message, materials, selection: sel, topic, figure });
  const instruction = image
    ? message?.trim()
      ? `${baseInstruction}\n\n[The student also attached an image — read every equation, handwritten step, diagram, or label in it carefully and address it directly.]`
      : "Look carefully at the image the student attached (handwritten work, screenshot, diagram, or problem). Read it thoroughly and help them with it clearly — if it is their own worked attempt, check each step gently and pinpoint the exact step where anything goes wrong."
    : baseInstruction;
  const multi = materials.length > 1;
  const baseDisplay = displayUserTurn({
    action,
    message,
    selection: sel,
    figurePage: figure?.page,
    docLabel: multi ? (sel?.label ?? figure?.label) : undefined,
    topicTitle: isPaper || (paperAction && paper) ? paper?.title : topic?.title,
    citeLabels,
    lens: paper ? paperLens : undefined,
  });
  const display = image ? (baseDisplay.trim() ? `${baseDisplay}\n\n_(Attached image)_` : "_(Attached image)_") : baseDisplay;

  // Strip first, then cut. A stored scratchpad is usually the start of the
  // message; slicing first would keep the scratchpad and drop the answer,
  // and the next turn would reason about it again.
  const pastLimit = compact ? 4 : HISTORY_TURNS;
  const turnChars = compact ? 900 : 1800;
  const pastTurns = ((history.data ?? []) as { role: "user" | "assistant"; content: string }[])
    .slice(0, pastLimit)
    .reverse()
    .map((m) => ({
      role: m.role,
      content: (m.role === "assistant" ? stripReasoning(m.content) : m.content).slice(0, turnChars).trim(),
    }))
    .filter((m) => m.content);

  // A local harness or in-browser WebGPU model teaches from this brief.
  if (local) {
    const compactNote = compact
      ? "\n\nKeep the answer clear, focused, and well-structured in Markdown (use $...$ for inline math). Ground every claim in the excerpts above and cite pages like (p. 4)."
      : "";
    return Response.json({
      system: system + compactNote,
      history: pastTurns,
      instruction,
      display,
      citeMode,
      multi,
      retrieved: [...excerpts, ...figures].map((e) => ({ label: e.label, page: e.page })),
    });
  }

  const access = await resolveGroq(supabase, userId, sessionId, "chat");
  if ("error" in access) return access.error;
  const { groq } = access;

  // Paper sessions (and explicit follow-up searches) get scholarly tools. One
  // tool round, then an answer: a second hop resends the whole prompt.
  // Multimodal image turns use MODELS.vision directly without tool schemas.
  const tools = !image && (isPaper || action === "paper_followups") && !citeMode ? PAPER_TOOLS : undefined;
  const MAX_TOOL_ROUNDS = 1;
  const activeModel = image ? MODELS.vision : MODELS.chat;
  const userContent: ChatCompletionMessageParam["content"] = image
    ? [
        { type: "text", text: instruction },
        { type: "image_url", image_url: { url: image } },
      ]
    : instruction;
  const messages: ChatCompletionMessageParam[] = [
    { role: "system", content: system },
    ...pastTurns,
    { role: "user", content: userContent },
  ];
  const askModel = (round: number) =>
    groq.chat.completions.create({
      model: activeModel,
      messages,
      stream: true,
      temperature: image ? 0.35 : 0.5,
      ...modelBudget(activeModel, 1800),
      // On the last round, force an answer from what's been gathered.
      ...(tools ? { tools, tool_choice: round < MAX_TOOL_ROUNDS ? ("auto" as const) : ("none" as const) } : {}),
    });

  let firstRound;
  try {
    firstRound = await askModel(0);
  } catch (err) {
    after(() => access.meter.flush()); // still record the limits Groq reported
    return groqErrorResponse(err, "The tutor couldn't answer right now. Try again.");
  }

  let resolveDone: (text: string) => void;
  const done = new Promise<string>((r) => (resolveDone = r));
  const encoder = new TextEncoder();

  // Text streams as-is. Status updates (e.g. "Searching papers…") are sent as
  // \u001e{json}\n records, which the client shows but doesn't keep.
  // Stopped by the student (the Stop button aborts the request): stop asking
  // the model, and still save what was written so far, marked as stopped.
  let stopped = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let reply = "";
      const sources: Source[] = [];
      const send = (bytes: Uint8Array) => {
        if (stopped) return;
        try {
          controller.enqueue(bytes);
        } catch {
          stopped = true; // the reader went away
        }
      };
      const write = (text: string) => {
        if (!text) return;
        reply += text;
        // Cite mode keeps the meter on the stream and holds the tutor text
        // until the filter has run. Status lines still go out as they happen.
        if (!citeMode) send(encoder.encode(text));
      };
      const status = (label: string) => send(encoder.encode(`\u001e${JSON.stringify({ type: "status", label })}\n`));

      try {
        let completion = firstRound;
        for (let round = 0; ; round++) {
          const calls: { id: string; name: string; args: string }[] = [];
          const visible = createReasoningFilter();
          let roundText = "";
          let hitCap = false;
          const take = (delta: string) => {
            const shown = visible.push(delta);
            if (!shown) return;
            roundText += shown;
            write(shown);
          };
          for await (const chunk of completion) {
            if (stopped) break; // leaving the loop ends the model's stream too
            const choice = chunk.choices[0];
            if (choice?.finish_reason === "length") hitCap = true;
            const delta = choice?.delta;
            if (delta?.content) take(delta.content);
            for (const tc of delta?.tool_calls ?? []) {
              const call = (calls[tc.index] ??= { id: "", name: "", args: "" });
              if (tc.id) call.id = tc.id;
              if (tc.function?.name) call.name += tc.function.name;
              if (tc.function?.arguments) call.args += tc.function.arguments;
            }
          }
          const tail = visible.finish();
          if (tail) {
            roundText += tail;
            write(tail);
          }
          const pending = calls.filter((c) => c.name);
          // Stop even if the model asks for another tool. Another round would
          // resend the whole prompt, and a model that keeps calling tools would
          // never stop.
          const lastRound = stopped || !pending.length || !tools || round >= MAX_TOOL_ROUNDS;
          if (hitCap && lastRound) write("\n\n_(Stopped here so this stays short. Ask me to continue.)_");
          if (lastRound) break;

          messages.push({
            role: "assistant",
            content: roundText.trim() || null,
            tool_calls: pending.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: c.args } })),
          });
          for (const call of pending) {
            const run = await runPaperTool(call.name, call.args);
            status(run.label);
            for (const src of run.sources) if (!sources.some((x) => x.url === src.url)) sources.push(src);
            messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(run.result).slice(0, 8000) });
          }
          status("Reading the results…");
          completion = await askModel(round + 1);
        }
        if (sources.length && !citeMode && !stopped) {
          write(`\n\n**Sources**\n${sources.slice(0, 10).map((x) => `- [${x.title.replace(/[[\]]/g, "")}](${x.url})`).join("\n")}`);
        }
      } catch {
        if (!stopped) write("\n\n_(The answer was cut off — please try again.)_");
      } finally {
        if (citeMode) {
          const retrieved = retrievedKeys(
            multi,
            [...excerpts, ...figures].map((e) => ({ label: e.label, page: e.page })),
          );
          const aimed = preferAnswerCitations(reply, excerpts, multi);
          const filtered = keepCited(aimed, retrieved, multi).trim();
          reply = filtered || reply.trim() || "The tutor didn't send an answer. Try again.";
          send(encoder.encode(reply));
        }
        if (stopped && reply.trim()) reply = `${reply.trimEnd()}\n\n_(Stopped.)_`;
        if (!stopped) {
          try {
            controller.close();
          } catch {}
        }
        resolveDone(reply);
      }
    },
    cancel() {
      stopped = true;
    },
  });

  // Persist the exchange and update the learner model once the stream ends.
  after(async () => {
    const reply = await done;
    // Record the answer's usage now, so meters update right away; the
    // progress-notes update below is recorded when it finishes.
    await access.meter.flush();
    if (!reply.trim()) return;
    const base = {
      user_id: userId,
      session_id: sessionId,
      document_id: focus?.docId ?? current?.docId ?? null,
      topic_id: topic?.id ?? null,
      highlight_id: highlightId,
      action,
      page_number: focus?.page ?? current?.page ?? null,
    };
    await supabase.from("messages").insert({ ...base, role: "user", content: display });
    await supabase.from("messages").insert({ ...base, role: "assistant", content: reply });

    // A passage the student asked about comes back in spaced review, with
    // their question and the explanation they got.
    if (sel && ASKED_ACTIONS.has(action) && sel.text.trim().length >= 25) {
      const passage = sel.text.replace(/\s+/g, " ").trim();
      const { error } = await supabase.from("review_items").upsert(
        {
          user_id: userId,
          session_id: sessionId,
          document_id: sel.documentId,
          page_number: sel.page,
          source: "asked",
          source_key: `${sel.documentId}:${sel.page}:${passage.toLowerCase().slice(0, 400)}`,
          prompt: passage.slice(0, 1200),
          question: action === "ask" ? (message ?? "").trim().slice(0, 1000) : "",
          answer: reply.split("\n\n**Sources**")[0].trim().slice(0, 4000),
        },
        { onConflict: "user_id,source,source_key", ignoreDuplicates: true },
      );
      if (error) logError("review item (asked) not saved", error);
    }

    if (topic?.status === "not_started") {
      await supabase.from("plan_topics").update({ status: "in_progress" }).eq("id", topic.id);
    }
    try {
      await updateLearnerMemory(supabase, groq, {
        userId,
        sessionId,
        memory: state.memory,
        topic,
        // The display turn, not the full instruction. The instruction repeats
        // the passage and the excerpts already sent with the answer.
        userTurn: display,
        passage: sel?.text,
        assistantReply: reply,
      });
    } catch (err) {
      logError("memory update failed", err);
    }
    await access.meter.flush();
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
