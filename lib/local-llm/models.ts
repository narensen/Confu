// Curated 2026 SOTA small open-weight models compiled to ONNX for WebGPU
// execution via @huggingface/transformers v4 inside a dedicated Web Worker.
// Every preset below is verified live on Hugging Face onnx-community.

export type LocalQuantDtype = "q1" | "q4f16" | "q4" | "fp16";

export type LocalModelSpec = {
  id: string; // short preset key (or HF repo id for custom models)
  repo: string; // Hugging Face repository ID
  name: string; // display name
  params: string; // e.g. "1.7B · 1-bit"
  tagline: string;
  dtype: LocalQuantDtype;
  // Used automatically if the device's WebGPU adapter does not support shader-f16.
  fallbackDtype?: LocalQuantDtype;
  downloadMB: number; // approximate download for primary dtype
  fallbackDownloadMB?: number;
  minVramMB: number; // estimated GPU buffer + KV cache needed
  minRamGB: number; // recommended system RAM
  requiresF16?: boolean;
  // Qwen3 / Qwen3.5 support enable_thinking: false in chat template to keep answers fast & direct.
  supportsThinkingToggle?: boolean;
  tier: "tiny" | "light" | "balanced" | "smart" | "deep";
};

export const LOCAL_MODELS: LocalModelSpec[] = [
  {
    id: "bonsai-1.7b",
    repo: "onnx-community/Bonsai-1.7B-ONNX",
    name: "Bonsai 1.7B (1-bit)",
    params: "1.7B · 1-bit",
    tagline: "Ultra-light 1-bit SOTA — downloads in seconds, runs on almost any laptop.",
    dtype: "q1",
    downloadMB: 292,
    minVramMB: 550,
    minRamGB: 4,
    supportsThinkingToggle: true,
    tier: "tiny",
  },
  {
    id: "qwen3.5-0.8b",
    repo: "onnx-community/Qwen3.5-0.8B-Text-ONNX",
    name: "Qwen3.5 0.8B",
    params: "0.8B · Q4",
    tagline: "Gated DeltaNet linear attention — tiny memory footprint, fast PDF summaries & doubts.",
    dtype: "q4f16",
    fallbackDtype: "q4",
    downloadMB: 470,
    fallbackDownloadMB: 552,
    minVramMB: 850,
    minRamGB: 4,
    supportsThinkingToggle: true,
    tier: "light",
  },
  {
    id: "lfm3-1.7b",
    repo: "onnx-community/LFM3-1.7B-ONNX",
    name: "Liquid LFM3 1.7B",
    params: "1.7B · Q4",
    tagline: "Hybrid conv+gated SOTA — snappy explanations, coding & grounded study answers.",
    dtype: "q4f16",
    fallbackDtype: "q4",
    downloadMB: 1088,
    fallbackDownloadMB: 1298,
    minVramMB: 1700,
    minRamGB: 8,
    tier: "balanced",
  },
  {
    id: "qwen3-1.7b",
    repo: "onnx-community/Qwen3-1.7B-ONNX",
    name: "Qwen3 1.7B",
    params: "1.7B · Q4",
    tagline: "Strong reasoning, exam derivations, multilingual study & research intuition.",
    dtype: "q4f16",
    fallbackDtype: "q4",
    downloadMB: 1426,
    fallbackDownloadMB: 2147,
    minVramMB: 2400,
    minRamGB: 8,
    supportsThinkingToggle: true,
    tier: "smart",
  },
  {
    id: "qwen3-4b",
    repo: "onnx-community/Qwen3-4B-ONNX",
    name: "Qwen3 4B",
    params: "4B · Q4",
    tagline: "Desktop powerhouse — deep math, past-paper walkthroughs & paper critique (16 GB+).",
    dtype: "q4f16",
    downloadMB: 2833,
    minVramMB: 4200,
    minRamGB: 16,
    requiresF16: true,
    supportsThinkingToggle: true,
    tier: "deep",
  },
];

export function findLocalModel(idOrRepo: string | null | undefined): LocalModelSpec | null {
  if (!idOrRepo) return null;
  const trimmed = idOrRepo.trim();
  const preset = LOCAL_MODELS.find((m) => m.id === trimmed || m.repo === trimmed);
  if (preset) return preset;
  // Custom Hugging Face repo (e.g. "onnx-community/Some-FineTune-ONNX")
  if (/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(trimmed)) {
    const shortName = trimmed.split("/")[1]!.replace(/-ONNX$/i, "");
    return {
      id: trimmed,
      repo: trimmed,
      name: shortName,
      params: "Custom ONNX",
      tagline: `Custom Hugging Face ONNX model (${trimmed})`,
      dtype: "q4f16",
      fallbackDtype: "q4",
      downloadMB: 1200,
      minVramMB: 2000,
      minRamGB: 8,
      tier: "balanced",
    };
  }
  return null;
}

export function effectiveDtype(model: LocalModelSpec, hasF16: boolean): { dtype: LocalQuantDtype; downloadMB: number } {
  if (model.dtype === "q4f16" && !hasF16 && model.fallbackDtype) {
    return { dtype: model.fallbackDtype, downloadMB: model.fallbackDownloadMB ?? model.downloadMB };
  }
  return { dtype: model.dtype, downloadMB: model.downloadMB };
}

export function formatMB(mb: number): string {
  if (mb >= 1000) return `${(mb / 1000).toFixed(mb >= 2000 ? 1 : 2)} GB`;
  return `${Math.round(mb)} MB`;
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return `${Math.round(mb)} MB`;
}
