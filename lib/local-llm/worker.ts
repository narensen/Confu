/// <reference lib="webworker" />

import {
  AutoModelForCausalLM,
  AutoTokenizer,
  InterruptableStoppingCriteria,
  TextStreamer,
  env,
  type PreTrainedModel,
  type PreTrainedTokenizer,
} from "@huggingface/transformers";
import { createReasoningFilter } from "@/lib/visible-text";
import type { LocalQuantDtype } from "./models";

// Keep everything strictly remote-cached in browser CacheStorage (never hits /models on our Next.js server).
env.allowLocalModels = false;
env.useBrowserCache = true;

export type WorkerInMessage =
  | {
      type: "load";
      modelId: string;
      repo: string;
      dtype: LocalQuantDtype;
      supportsThinkingToggle?: boolean;
    }
  | {
      type: "generate";
      requestId: string;
      system: string;
      history: { role: string; content: string }[];
      instruction: string;
      maxNewTokens?: number;
    }
  | { type: "interrupt" }
  | { type: "unload" };

export type WorkerOutMessage =
  | {
      type: "progress";
      modelId: string;
      phase: "downloading" | "loading";
      pct: number;
      loadedBytes: number;
      totalBytes: number;
      file: string;
    }
  | { type: "ready"; modelId: string; repo: string }
  | { type: "chunk"; requestId: string; text: string }
  | { type: "done"; requestId: string; text: string }
  | { type: "error"; requestId?: string; message: string }
  | { type: "unloaded" };

let loadedModelKey: string | null = null;
let loadedSupportsThinking = false;
let tokenizer: PreTrainedTokenizer | null = null;
let model: PreTrainedModel | null = null;
const stopper = new InterruptableStoppingCriteria();

function post(msg: WorkerOutMessage) {
  self.postMessage(msg);
}

async function disposeCurrent() {
  if (model) {
    try {
      await model.dispose();
    } catch {}
  }
  model = null;
  tokenizer = null;
  loadedModelKey = null;
  loadedSupportsThinking = false;
}

async function handleLoad(msg: Extract<WorkerInMessage, { type: "load" }>) {
  const key = `${msg.modelId}:${msg.dtype}`;
  if (loadedModelKey === key && model && tokenizer) {
    post({ type: "ready", modelId: msg.modelId, repo: msg.repo });
    return;
  }

  await disposeCurrent();

  // Track aggregate download progress cleanly across every ONNX / tokenizer shard.
  const files = new Map<string, { loaded: number; total: number }>();
  let lastEmit = 0;

  const emitProgress = (file: string, force = false) => {
    const now = performance.now();
    if (!force && now - lastEmit < 80) return;
    lastEmit = now;
    let loadedBytes = 0;
    let totalBytes = 0;
    for (const f of files.values()) {
      loadedBytes += f.loaded;
      totalBytes += f.total;
    }
    const pct = totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0;
    const phase = totalBytes > 0 && loadedBytes >= totalBytes ? "loading" : "downloading";
    post({
      type: "progress",
      modelId: msg.modelId,
      phase,
      pct,
      loadedBytes,
      totalBytes,
      file: file.split("/").pop() || file,
    });
  };

  type ProgressEvent = {
    status?: string;
    file?: string;
    loaded?: number;
    total?: number;
    progress?: number;
  };

  const progress_callback = (info: ProgressEvent) => {
    const name = info.file || "weights";
    if (info.status === "initiate") {
      if (!files.has(name)) files.set(name, { loaded: 0, total: 0 });
      emitProgress(name);
    } else if (info.status === "progress") {
      const prev = files.get(name) ?? { loaded: 0, total: 0 };
      const total = typeof info.total === "number" && info.total > 0 ? info.total : prev.total;
      const loaded =
        typeof info.loaded === "number"
          ? info.loaded
          : total > 0 && typeof info.progress === "number"
            ? Math.round((info.progress / 100) * total)
            : prev.loaded;
      files.set(name, { loaded: Math.min(loaded, total || loaded), total });
      emitProgress(name);
    } else if (info.status === "done") {
      const prev = files.get(name);
      if (prev && prev.total > 0) files.set(name, { loaded: prev.total, total: prev.total });
      emitProgress(name, true);
    }
  };

  try {
    post({ type: "progress", modelId: msg.modelId, phase: "downloading", pct: 0, loadedBytes: 0, totalBytes: 0, file: "tokenizer" });
    tokenizer = await AutoTokenizer.from_pretrained(msg.repo, { progress_callback });
    model = await AutoModelForCausalLM.from_pretrained(msg.repo, {
      dtype: msg.dtype,
      device: "webgpu",
      progress_callback,
    });
    loadedModelKey = key;
    loadedSupportsThinking = Boolean(msg.supportsThinkingToggle);
    post({ type: "ready", modelId: msg.modelId, repo: msg.repo });
  } catch (err) {
    await disposeCurrent();
    const raw = err instanceof Error ? err.message : String(err);
    const friendly = /out of memory|allocation|buffer|OOM/i.test(raw)
      ? "Not enough GPU memory for this model — try a smaller preset (like Bonsai 1.7B 1-bit or Qwen3.5 0.8B)."
      : /webgpu|adapter|gpu/i.test(raw)
        ? `WebGPU couldn't load this model (${raw.slice(0, 140)}). Try a smaller preset or Groq.`
        : raw || "Couldn't download or load this local model.";
    post({ type: "error", message: friendly });
  }
}

async function handleGenerate(msg: Extract<WorkerInMessage, { type: "generate" }>) {
  if (!model || !tokenizer) {
    post({ type: "error", requestId: msg.requestId, message: "No local model is loaded yet." });
    return;
  }
  stopper.reset();

  const messages: { role: string; content: string }[] = [
    { role: "system", content: msg.system },
    ...msg.history.filter((m) => m.role === "user" || m.role === "assistant").slice(-4),
    { role: "user", content: msg.instruction },
  ];

  const filter = createReasoningFilter();
  let visible = "";

  try {
    const templateOpts: Record<string, unknown> = {
      add_generation_prompt: true,
      return_dict: true,
    };
    // Keep Qwen3 / Qwen3.5 / Bonsai answers snappy and direct instead of burning 800 hidden <think> tokens.
    if (loadedSupportsThinking) templateOpts.enable_thinking = false;

    const inputs = tokenizer.apply_chat_template(messages, templateOpts as Parameters<PreTrainedTokenizer["apply_chat_template"]>[1]);

    const streamer = new TextStreamer(tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function: (delta: string) => {
        const clean = filter.push(delta);
        if (!clean) return;
        visible += clean;
        post({ type: "chunk", requestId: msg.requestId, text: visible });
      },
    });

    await model.generate({
      ...(inputs as Record<string, unknown>),
      max_new_tokens: msg.maxNewTokens ?? 768,
      do_sample: true,
      temperature: 0.45,
      top_p: 0.9,
      repetition_penalty: 1.08,
      streamer,
      stopping_criteria: [stopper],
    });

    const tail = filter.finish();
    if (tail) {
      visible += tail;
      post({ type: "chunk", requestId: msg.requestId, text: visible });
    }
    post({ type: "done", requestId: msg.requestId, text: visible.trim() });
  } catch (err) {
    if (stopper.interrupted) {
      post({ type: "done", requestId: msg.requestId, text: visible.trim() });
      return;
    }
    const raw = err instanceof Error ? err.message : String(err);
    post({
      type: "error",
      requestId: msg.requestId,
      message: /out of memory|allocation/i.test(raw)
        ? "Ran out of GPU memory during this answer. Try a smaller local model (Bonsai 1.7B or Qwen3.5 0.8B)."
        : raw || "Local generation failed.",
    });
  }
}

self.addEventListener("message", (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;
  if (msg.type === "load") {
    void handleLoad(msg);
  } else if (msg.type === "generate") {
    void handleGenerate(msg);
  } else if (msg.type === "interrupt") {
    stopper.interrupt();
  } else if (msg.type === "unload") {
    void disposeCurrent().then(() => post({ type: "unloaded" }));
  }
});
