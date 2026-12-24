"use client";

import { BRIDGE_ORIGIN, type HarnessId, type TeachEffort, type TutorEngine } from "@/lib/harnesses";

const ENGINE_KEY = "confu:tutor-engine";
const EFFORT_KEY = "confu:tutor-effort";
const MODEL_KEY = "confu:tutor-models";
const TOKEN_KEY = "confu:bridge-token";
const CONSENT_KEY = "confu:local-tutors";

export type BridgeModel = { id: string; name: string };
export type BridgeHarness = {
  id: HarnessId;
  name: string;
  installed: boolean;
  version: string | null;
  model: string | null;
  modelName: string | null;
  models: BridgeModel[];
};
export type BridgeHealth = { ok: true; bridge?: number; os: string; autostart?: boolean; harnesses: BridgeHarness[] };

// Whether the student said Confu may look for tutors on this computer.
// null means they haven't been asked yet.
export type LocalConsent = "yes" | "no" | null;

export function loadConsent(): LocalConsent {
  if (typeof localStorage === "undefined") return null;
  const v = localStorage.getItem(CONSENT_KEY);
  return v === "yes" || v === "no" ? v : null;
}

export function saveConsent(v: "yes" | "no") {
  localStorage.setItem(CONSENT_KEY, v);
}

function isTutorEngine(id: string | null): id is TutorEngine {
  return id === "groq" || id === "browser" || id === "ollama" || id === "claude" || id === "codex" || id === "antigravity" || id === "grok";
}

// Did the student pick a tutor themselves? Picking Confu or Local Browser AI on purpose means
// a bridge harness found later must not take over.
export function storedTutor(): TutorEngine | null {
  if (typeof localStorage === "undefined") return null;
  const id = localStorage.getItem(ENGINE_KEY);
  return isTutorEngine(id) ? id : null;
}

export type TutorLink = {
  id: TutorEngine;
  effort: TeachEffort;
  model: string | null;
  modelName: string | null;
  connected: boolean;
  installed: boolean;
};

export const GROQ_LINK: TutorLink = { id: "groq", effort: "low", model: null, modelName: null, connected: false, installed: true };

function modelMap(): Partial<Record<HarnessId, string>> {
  try {
    const parsed = JSON.parse(localStorage.getItem(MODEL_KEY) || "{}") as Partial<Record<HarnessId, string>>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function loadTutorLink(): TutorLink {
  if (typeof localStorage === "undefined") return GROQ_LINK;
  const id = localStorage.getItem(ENGINE_KEY);
  const effort = localStorage.getItem(EFFORT_KEY) === "medium" ? "medium" : "low";
  const engine: TutorEngine = isTutorEngine(id) ? id : "groq";
  const model = engine === "groq" || engine === "browser" ? null : modelMap()[engine] || null;
  // The bridge no longer asks for a code. Drop any code saved by an older page.
  localStorage.removeItem(TOKEN_KEY);
  return { id: engine, effort, model, modelName: null, connected: engine === "browser", installed: engine === "groq" || engine === "browser" };
}

export const TUTOR_SELECT_EVENT = "confu:tutor-select";

export function saveTutorLink(link: Pick<TutorLink, "id" | "effort" | "model">) {
  localStorage.setItem(ENGINE_KEY, link.id);
  localStorage.setItem(EFFORT_KEY, link.effort);
  localStorage.removeItem(TOKEN_KEY);
  if (link.id !== "groq" && link.id !== "browser") {
    const map = modelMap();
    if (link.model) map[link.id] = link.model;
    else delete map[link.id];
    localStorage.setItem(MODEL_KEY, JSON.stringify(map));
  }
}

export function activateBrowserTutor(modelId?: string, modelName?: string) {
  saveTutorLink({ id: "browser", effort: "low", model: modelId ?? null });
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(TUTOR_SELECT_EVENT, {
        detail: { id: "browser", model: modelId ?? null, modelName: modelName ?? null },
      }),
    );
  }
}

// A hosted page calling 127.0.0.1 needs targetAddressSpace so Chrome treats it
// as loopback and prompts once instead of blocking as mixed content. Older
// Chromium builds used "local" before the spec renamed it to "loopback" and
// throw a TypeError on unknown enum values — fall back cleanly across all browsers.
let preferredSpace: "loopback" | "local" | null = "loopback";

async function loopbackFetch(url: string, init: RequestInit): Promise<Response> {
  const attempts: ("loopback" | "local" | null)[] =
    preferredSpace === "loopback" ? ["loopback", "local", null] : preferredSpace === "local" ? ["local", null] : [null];
  let lastErr: unknown;
  for (const space of attempts) {
    try {
      const opts = space ? ({ ...init, targetAddressSpace: space } as RequestInit) : init;
      const res = await fetch(url, opts);
      preferredSpace = space;
      return res;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : "";
      if (space && /targetAddressSpace|IPAddressSpace|enum value/i.test(msg)) continue;
      throw err;
    }
  }
  throw lastErr;
}

export type BridgeProbeResult =
  | { ok: true; health: BridgeHealth }
  | { ok: false; status?: number; message?: string };

export async function probeBridgeStatus(): Promise<BridgeProbeResult> {
  const res = await loopbackFetch(`${BRIDGE_ORIGIN}/health`, { cache: "no-store" });
  if (!res.ok) {
    const text = (await res.text().catch(() => "")).trim();
    return {
      ok: false,
      status: res.status,
      message:
        res.status === 403
          ? "The running bridge rejected this site origin. Re-run the bridge command below to update it."
          : text || `Bridge returned HTTP ${res.status}.`,
    };
  }
  return { ok: true, health: (await res.json()) as BridgeHealth };
}

export async function probeBridge(): Promise<BridgeHealth | null> {
  const res = await probeBridgeStatus();
  return res.ok ? res.health : null;
}

export async function teachWithHarness(
  link: TutorLink,
  lesson: { system: string; history: { role: string; content: string }[]; instruction: string },
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  if (link.id === "groq" || link.id === "browser") throw new Error("Pick a local bridge harness first.");
  const res = await loopbackFetch(`${BRIDGE_ORIGIN}/teach`, {
    signal,
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ harness: link.id, effort: link.effort, model: link.model, ...lesson }),
  });
  if (!res.ok || !res.body) {
    const text = (await res.text().catch(() => "")).trim();
    if (res.status === 403) throw new Error("The bridge rejected this site origin. Re-run the bridge setup command from Tutors to update it.");
    throw new Error(text || "The harness didn't answer.");
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let answer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    answer += decoder.decode(value, { stream: true });
    onChunk(answer);
  }
  answer += decoder.decode();
  if (!answer.trim()) throw new Error("The harness sent an empty lesson.");
  return answer;
}
