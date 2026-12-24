"use client";

import { useSyncExternalStore } from "react";
import { effectiveDtype, findLocalModel, LOCAL_MODELS, type LocalModelSpec } from "./models";
import { detectDeviceSpecs, recommendLocalModel, type DeviceSpecs } from "./specs";
import type { WorkerInMessage, WorkerOutMessage } from "./worker";

const SAVED_MODEL_KEY = "confu:browser-llm-model";

export type LocalLlmStatus = "idle" | "downloading" | "loading" | "ready" | "generating" | "error";

export type LocalLlmSnapshot = {
  status: LocalLlmStatus;
  selectedId: string; // preset id or custom HF repo
  loadedId: string | null;
  pct: number; // 0..100
  loadedBytes: number;
  totalBytes: number;
  activeFile: string;
  error: string | null;
  specs: DeviceSpecs | null;
  specsLoading: boolean;
};

function readSavedModelId(): string {
  if (typeof localStorage === "undefined") return LOCAL_MODELS[0].id;
  return localStorage.getItem(SAVED_MODEL_KEY) || LOCAL_MODELS[0].id;
}

function writeSavedModelId(id: string) {
  try {
    localStorage.setItem(SAVED_MODEL_KEY, id);
  } catch {}
}

const INITIAL_STATE: LocalLlmSnapshot = {
  status: "idle",
  selectedId: LOCAL_MODELS[0].id,
  loadedId: null,
  pct: 0,
  loadedBytes: 0,
  totalBytes: 0,
  activeFile: "",
  error: null,
  specs: null,
  specsLoading: false,
};

let state: LocalLlmSnapshot = INITIAL_STATE;
let loadingModelId: string | null = null;
const listeners = new Set<() => void>();
function emit(patch: Partial<LocalLlmSnapshot>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

export function getLocalLlmSnapshot(): LocalLlmSnapshot {
  return state;
}

export function subscribeLocalLlm(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function useLocalLlm(): LocalLlmSnapshot {
  return useSyncExternalStore(subscribeLocalLlm, getLocalLlmSnapshot, () => INITIAL_STATE);
}

let worker: Worker | null = null;
let loadWaiters: { resolve: () => void; reject: (err: Error) => void }[] = [];
let activeGen: {
  requestId: string;
  onChunk: (text: string) => void;
  resolve: (text: string) => void;
  reject: (err: Error) => void;
} | null = null;

function ensureWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.addEventListener("message", (event: MessageEvent<WorkerOutMessage>) => {
    const msg = event.data;
    if (msg.type === "progress") {
      emit({
        status: msg.phase,
        pct: msg.pct,
        loadedBytes: msg.loadedBytes,
        totalBytes: msg.totalBytes,
        activeFile: msg.file,
        error: null,
      });
    } else if (msg.type === "ready") {
      loadingModelId = null;
      emit({
        status: "ready",
        loadedId: msg.modelId,
        pct: 100,
        activeFile: "",
        error: null,
      });
      const waiters = loadWaiters;
      loadWaiters = [];
      waiters.forEach((w) => w.resolve());
    } else if (msg.type === "chunk") {
      if (activeGen && activeGen.requestId === msg.requestId) activeGen.onChunk(msg.text);
    } else if (msg.type === "done") {
      emit({ status: state.loadedId ? "ready" : "idle" });
      if (activeGen && activeGen.requestId === msg.requestId) {
        const g = activeGen;
        activeGen = null;
        g.resolve(msg.text);
      }
    } else if (msg.type === "error") {
      const err = new Error(msg.message);
      if (msg.requestId && activeGen && activeGen.requestId === msg.requestId) {
        const g = activeGen;
        activeGen = null;
        emit({ status: state.loadedId ? "ready" : "error", error: msg.message });
        g.reject(err);
      } else {
        loadingModelId = null;
        emit({ status: "error", error: msg.message });
        const waiters = loadWaiters;
        loadWaiters = [];
        waiters.forEach((w) => w.reject(err));
      }
    } else if (msg.type === "unloaded") {
      loadingModelId = null;
      emit({ status: "idle", loadedId: null, pct: 0, loadedBytes: 0, totalBytes: 0, activeFile: "", error: null });
    }
  });
  worker.addEventListener("error", (e) => {
    const err = new Error(e.message || "Local AI worker crashed.");
    loadingModelId = null;
    emit({ status: "error", error: err.message, loadedId: null });
    const waiters = loadWaiters;
    loadWaiters = [];
    waiters.forEach((w) => w.reject(err));
    if (activeGen) {
      const g = activeGen;
      activeGen = null;
      g.reject(err);
    }
    worker?.terminate();
    worker = null;
  });
  return worker;
}

function post(msg: WorkerInMessage) {
  ensureWorker().postMessage(msg);
}

export async function refreshDeviceSpecs(force = false): Promise<DeviceSpecs> {
  if (state.specs && !force) return state.specs;
  emit({ specsLoading: true });
  const specs = await detectDeviceSpecs(force);
  const hasSaved = typeof localStorage !== "undefined" && Boolean(localStorage.getItem(SAVED_MODEL_KEY));
  const rec = recommendLocalModel(specs);
  const nextSelected = hasSaved ? readSavedModelId() : rec.id;
  emit({ specs, specsLoading: false, selectedId: nextSelected });
  return specs;
}

export function selectLocalModel(idOrRepo: string) {
  const model = findLocalModel(idOrRepo);
  if (!model) return;
  writeSavedModelId(model.id);
  emit({ selectedId: model.id, error: null });
}

export async function downloadAndLoadLocalModel(idOrRepo?: string): Promise<LocalModelSpec> {
  const specs = await refreshDeviceSpecs();
  if (!specs.webgpu) {
    const msg = specs.reasonIfUnsupported || "WebGPU is not available in this browser.";
    emit({ status: "error", error: msg });
    throw new Error(msg);
  }
  const chosenId = idOrRepo ?? state.selectedId ?? recommendLocalModel(specs).id;
  const spec = findLocalModel(chosenId) ?? recommendLocalModel(specs);
  writeSavedModelId(spec.id);
  emit({ selectedId: spec.id, error: null });

  if (state.loadedId === spec.id && state.status === "ready") return spec;

  // If this exact model is already downloading/loading, wait for it instead of double-loading.
  if (loadingModelId === spec.id && (state.status === "downloading" || state.status === "loading")) {
    await new Promise<void>((resolve, reject) => {
      loadWaiters.push({ resolve, reject });
    });
    return spec;
  }

  const { dtype } = effectiveDtype(spec, specs.hasF16);
  if (spec.requiresF16 && !specs.hasF16) {
    const msg = `${spec.name} requires WebGPU FP16 support, which this GPU doesn't expose. Pick Bonsai 1.7B, Qwen3.5 0.8B, or Liquid LFM3 1.7B instead.`;
    emit({ status: "error", error: msg });
    throw new Error(msg);
  }

  loadingModelId = spec.id;
  emit({ status: "downloading", pct: 0, loadedBytes: 0, totalBytes: 0, activeFile: "preparing…", error: null });

  await new Promise<void>((resolve, reject) => {
    loadWaiters.push({ resolve, reject });
    post({
      type: "load",
      modelId: spec.id,
      repo: spec.repo,
      dtype,
      supportsThinkingToggle: spec.supportsThinkingToggle,
    });
  });

  return spec;
}

export async function teachWithBrowserLlm(
  lesson: { system: string; history: { role: string; content: string }[]; instruction: string },
  onChunk: (text: string) => void,
  signal?: AbortSignal,
  modelIdOverride?: string | null,
): Promise<string> {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const loadPromise = downloadAndLoadLocalModel(modelIdOverride ?? undefined);
  if (signal) {
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
      signal.addEventListener("abort", onAbort, { once: true });
      loadPromise.then(
        () => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        },
        (err) => {
          signal.removeEventListener("abort", onAbort);
          reject(err);
        },
      );
    });
  } else {
    await loadPromise;
  }
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const requestId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  emit({ status: "generating", error: null });

  return new Promise<string>((resolve, reject) => {
    const onAbort = () => {
      post({ type: "interrupt" });
      if (activeGen && activeGen.requestId === requestId) {
        activeGen = null;
        emit({ status: state.loadedId ? "ready" : "idle" });
        reject(new DOMException("Aborted", "AbortError"));
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    activeGen = {
      requestId,
      onChunk,
      resolve: (text) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(text);
      },
      reject: (err) => {
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
    };

    post({
      type: "generate",
      requestId,
      system: lesson.system,
      history: lesson.history,
      instruction: lesson.instruction,
      maxNewTokens: 768,
    });
  });
}

export function unloadLocalModel() {
  loadingModelId = null;
  if (worker) {
    try {
      worker.postMessage({ type: "unload" } satisfies WorkerInMessage);
    } catch {}
    worker.terminate();
    worker = null;
  }
  const waiters = loadWaiters;
  loadWaiters = [];
  waiters.forEach((w) => w.reject(new Error("Download cancelled.")));
  if (activeGen) {
    const g = activeGen;
    activeGen = null;
    g.reject(new DOMException("Aborted", "AbortError"));
  }
  emit({ status: "idle", loadedId: null, pct: 0, loadedBytes: 0, totalBytes: 0, activeFile: "", error: null });
}

export async function clearLocalModelCache() {
  unloadLocalModel();
  if (typeof caches === "undefined") return;
  try {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => /transformers|huggingface|onnx/i.test(n)).map((n) => caches.delete(n)));
    await refreshDeviceSpecs(true);
  } catch {}
}
