"use client";

import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type SimulationLinkDatum, type SimulationNodeDatum } from "d3-force";
import { useMemo, useState } from "react";
import { Eyebrow } from "@/components/ui";
import type { LearnerMemory, PlanTopic, SessionDoc } from "@/lib/types";
import type { SendRequest } from "./Workspace";

type NodeTone = "ok" | "warn" | "danger" | "ink" | "muted";

type ConceptNode = SimulationNodeDatum & {
  id: string;
  label: string;
  kind: "topic" | "understood" | "struggling" | "misconception" | "question";
  tone: NodeTone;
  radius: number;
  topic?: PlanTopic;
};

type ConceptLink = SimulationLinkDatum<ConceptNode> & {
  source: string | ConceptNode;
  target: string | ConceptNode;
};

const TONE_FILL: Record<NodeTone, string> = {
  ok: "var(--ok)",
  warn: "var(--warn)",
  danger: "var(--danger)",
  ink: "var(--ink)",
  muted: "var(--line)",
};

const TONE_LABEL: Record<ConceptNode["kind"], string> = {
  topic: "Plan topic",
  understood: "Understood",
  struggling: "Still shaky",
  misconception: "Misconception",
  question: "Open question",
};

function wordsOf(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 3),
  );
}

function bestTopicId(text: string, topics: PlanTopic[]): string | null {
  if (!topics.length) return null;
  const words = wordsOf(text);
  let best: string | null = null;
  let score = 0;
  for (const t of topics) {
    const tWords = wordsOf(`${t.title} ${t.key_concepts.join(" ")}`);
    let overlap = 0;
    for (const w of words) if (tWords.has(w)) overlap++;
    if (overlap > score) {
      score = overlap;
      best = t.id;
    }
  }
  return best ?? topics[0]?.id ?? null;
}

export function ConceptMap({
  memory,
  topics,
  docs,
  busy,
  onJump,
  onSend,
}: {
  memory: LearnerMemory;
  topics: PlanTopic[];
  docs: SessionDoc[];
  busy: boolean;
  onJump: (page: number, docId?: string | null) => void;
  onSend: (req: SendRequest) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const layout = useMemo(() => {
    const width = 460;
    const height = 280;
    const nodes: ConceptNode[] = [];
    const links: ConceptLink[] = [];

    const sortedTopics = [...topics].sort((a, b) => a.position - b.position).slice(0, 12);
    for (const t of sortedTopics) {
      const tone: NodeTone =
        t.status === "completed" || t.mastery >= 0.8
          ? "ok"
          : t.status === "in_progress" || t.mastery > 0
            ? "warn"
            : "muted";
      nodes.push({
        id: `topic:${t.id}`,
        label: t.title,
        kind: "topic",
        tone,
        radius: 13,
        topic: t,
      });
    }
    for (let i = 0; i < sortedTopics.length - 1; i++) {
      links.push({ source: `topic:${sortedTopics[i].id}`, target: `topic:${sortedTopics[i + 1].id}` });
    }

    const addConceptGroup = (items: string[], kind: Exclude<ConceptNode["kind"], "topic">, tone: NodeTone, max: number) => {
      for (const [idx, item] of items.slice(0, max).entries()) {
        const id = `${kind}:${idx}`;
        nodes.push({ id, label: item, kind, tone, radius: 9 });
        const anchorTopic = bestTopicId(item, sortedTopics);
        if (anchorTopic) {
          links.push({ source: id, target: `topic:${anchorTopic}` });
        } else if (nodes.length > 1) {
          links.push({ source: id, target: nodes[0].id });
        }
      }
    };

    addConceptGroup(memory.misconceptions, "misconception", "danger", 4);
    addConceptGroup(memory.struggling, "struggling", "warn", 5);
    addConceptGroup(memory.open_questions, "question", "ink", 3);
    addConceptGroup(memory.understood, "understood", "ok", 5);

    if (nodes.length === 0) return { width, height, nodes: [] as ConceptNode[], links: [] as ConceptLink[] };

    // Deterministic initial circle placement so layout is reproducible.
    nodes.forEach((n, i) => {
      const angle = (i / nodes.length) * Math.PI * 2;
      const r = Math.min(width, height) * 0.28;
      n.x = width / 2 + Math.cos(angle) * r;
      n.y = height / 2 + Math.sin(angle) * r;
    });

    const sim = forceSimulation<ConceptNode>(nodes)
      .force("link", forceLink<ConceptNode, ConceptLink>(links).id((d) => d.id).distance(58).strength(0.55))
      .force("charge", forceManyBody().strength(-160))
      .force("center", forceCenter(width / 2, height / 2))
      .force("collide", forceCollide<ConceptNode>((d) => d.radius + 16))
      .stop();

    for (let i = 0; i < 100; i++) sim.tick();

    // Clamp inside viewBox with generous padding for labels.
    for (const n of nodes) {
      n.x = Math.max(38, Math.min(width - 38, n.x ?? width / 2));
      n.y = Math.max(28, Math.min(height - 32, n.y ?? height / 2));
    }

    return { width, height, nodes, links };
  }, [memory.misconceptions, memory.open_questions, memory.struggling, memory.understood, topics]);

  if (layout.nodes.length === 0) return null;

  const selected = layout.nodes.find((n) => n.id === selectedId) ?? layout.nodes.find((n) => n.kind === "misconception" || n.kind === "struggling") ?? layout.nodes[0];
  const selectedDoc = selected?.topic?.document_id ? docs.find((d) => d.id === selected.topic!.document_id) : null;

  return (
    <section className="animate-enter rounded-xl border border-ink bg-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Eyebrow>Concept map</Eyebrow>
        <div className="flex flex-wrap items-center gap-2.5 text-[11px] text-muted">
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-ok" />Understood</span>
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-warn" />Shaky</span>
          <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-danger" />Misconception</span>
        </div>
      </div>

      <div className="mt-3 overflow-hidden rounded-lg border border-line bg-paper">
        <svg viewBox={`0 0 ${layout.width} ${layout.height}`} className="block h-56 w-full select-none" role="img" aria-label="Interactive session concept map">
          {layout.links.map((l, idx) => {
            const s = l.source as ConceptNode;
            const t = l.target as ConceptNode;
            return (
              <line
                key={idx}
                x1={s.x}
                y1={s.y}
                x2={t.x}
                y2={t.y}
                stroke="var(--ink)"
                strokeOpacity={0.18}
                strokeWidth={1.25}
              />
            );
          })}
          {layout.nodes.map((n) => {
            const active = selected?.id === n.id;
            const short = n.label.length > 22 ? `${n.label.slice(0, 20)}…` : n.label;
            return (
              <g
                key={n.id}
                transform={`translate(${n.x ?? 0}, ${n.y ?? 0})`}
                onClick={() => setSelectedId(n.id)}
                className="cursor-pointer"
              >
                {active && <circle r={n.radius + 4} fill="none" stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="3 2" />}
                <circle
                  r={n.radius}
                  fill={TONE_FILL[n.tone]}
                  stroke="var(--ink)"
                  strokeWidth={n.kind === "topic" ? 1.5 : 1}
                />
                <text
                  y={n.radius + 12}
                  textAnchor="middle"
                  fill="var(--ink)"
                  fontSize={n.kind === "topic" ? 9.5 : 8.5}
                  fontWeight={active || n.kind === "topic" ? 600 : 400}
                >
                  {short}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {selected && (
        <div className="mt-3 rounded-lg border border-line bg-paper px-3 py-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] tracking-wider text-muted uppercase">{TONE_LABEL[selected.kind]}</span>
            {selected.topic && (
              <span className="font-mono text-[11px] text-muted">{Math.round(selected.topic.mastery * 100)}% mastery</span>
            )}
          </div>
          <p className="mt-0.5 text-sm font-medium text-ink">{selected.label}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {selected.topic ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSend({ action: "teach", topicId: selected.topic!.id })}
                  className="rounded-md border border-ink bg-ink px-2.5 py-1 text-xs font-medium text-on-ink transition hover:-translate-y-px disabled:opacity-40"
                >
                  Teach me
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSend({ action: "quiz", topicId: selected.topic!.id })}
                  className="rounded-md border border-ink/30 bg-panel px-2.5 py-1 text-xs font-medium text-ink transition hover:border-ink disabled:opacity-40"
                >
                  Quiz me
                </button>
                {selected.topic.page_start && selectedDoc && (
                  <button
                    type="button"
                    onClick={() => onJump(selected.topic!.page_start!, selectedDoc.id)}
                    className="rounded-md border border-line bg-panel px-2.5 py-1 font-mono text-xs text-muted transition hover:border-ink hover:text-ink"
                  >
                    Open p. {selected.topic.page_start}
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onSend({
                      action: selected.kind === "understood" ? "quiz" : "chat",
                      message:
                        selected.kind === "understood"
                          ? `Give me one slightly harder applied question to test my grasp of "${selected.label}".`
                          : `Help me clear up "${selected.label}" with a short intuition, a concrete example, and one check question.`,
                    })
                  }
                  className="rounded-md border border-ink bg-ink px-2.5 py-1 text-xs font-medium text-on-ink transition hover:-translate-y-px disabled:opacity-40"
                >
                  {selected.kind === "understood" ? "Test me" : "Resolve with tutor"}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
