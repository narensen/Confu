"use client";

import { useEffect, useState } from "react";
import { buttonClass, ghostButtonClass, inputClass, Eyebrow } from "@/components/ui";
import {
  clearLocalModelCache,
  downloadAndLoadLocalModel,
  refreshDeviceSpecs,
  selectLocalModel,
  unloadLocalModel,
  useLocalLlm,
} from "@/lib/local-llm/client";
import { findLocalModel, formatBytes, formatMB, LOCAL_MODELS, type LocalModelSpec } from "@/lib/local-llm/models";
import { assessModelFit, recommendLocalModel, specsSummaryPills } from "@/lib/local-llm/specs";
import { track } from "@/lib/telemetry";

type Props = {
  compact?: boolean;
  onReady?: (spec: LocalModelSpec) => void;
};

const FIT_BADGE: Record<ReturnType<typeof assessModelFit>["level"], string> = {
  recommended: "border-ink bg-brand text-ink font-semibold",
  great: "border-ok/40 bg-ok/10 text-ok",
  tight: "border-warn/50 bg-warn/10 text-warn",
  heavy: "border-danger/40 bg-danger/5 text-danger",
  unsupported: "border-line bg-paper text-muted",
};

// Verifies the user's live WebGPU/RAM/storage specs, recommends the best
// verified 2026 SOTA small ONNX model for their computer, and downloads it
// directly into browser CacheStorage with a live percentage progress bar.
export function LocalModelCard({ compact = false, onReady }: Props) {
  const llm = useLocalLlm();
  const [customOpen, setCustomOpen] = useState(false);
  const [customRepo, setCustomRepo] = useState("");
  const [customErr, setCustomErr] = useState<string | null>(null);

  useEffect(() => {
    void refreshDeviceSpecs();
  }, []);

  const specs = llm.specs;
  const recommended = specs ? recommendLocalModel(specs) : LOCAL_MODELS[0];
  const selectedSpec = findLocalModel(llm.selectedId) ?? recommended;
  const busyDownload = llm.status === "downloading" || llm.status === "loading";
  const isSelectedLoaded = llm.loadedId === selectedSpec.id && (llm.status === "ready" || llm.status === "generating");
  const selectedFit = specs ? assessModelFit(selectedSpec, specs, recommended.id) : null;

  async function startDownload(modelId?: string) {
    setCustomErr(null);
    const targetId = modelId ?? selectedSpec.id;
    try {
      track("local_llm.download_start", { model: targetId });
      const loaded = await downloadAndLoadLocalModel(targetId);
      track("local_llm.ready", { model: loaded.id });
      onReady?.(loaded);
    } catch {
      // Error is stored on llm.error and rendered inline.
    }
  }

  function applyCustomRepo(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = customRepo.trim().replace(/^https?:\/\/huggingface\.co\//i, "").replace(/\/$/, "");
    const found = findLocalModel(cleaned);
    if (!found) {
      setCustomErr("Enter a Hugging Face repo like onnx-community/Qwen3-0.6B-ONNX");
      return;
    }
    setCustomErr(null);
    selectLocalModel(found.id);
    setCustomOpen(false);
    void startDownload(found.id);
  }

  const pills = specs ? specsSummaryPills(specs) : [];

  return (
    <div className={compact ? "space-y-2.5" : "space-y-4 rounded-2xl border border-ink bg-panel p-5 shadow-hard-sm"}>
      {!compact && (
        <div>
          <div className="flex items-center justify-between gap-2">
            <Eyebrow>Free · Private · No API key</Eyebrow>
            <span className="rounded bg-brand px-1.5 py-px font-mono text-[10px] font-semibold text-ink uppercase">In-browser AI</span>
          </div>
          <h3 className="mt-1 font-serif text-xl leading-snug">Run a tiny SOTA model right on your device</h3>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Downloads once into your browser cache and runs locally on your GPU via WebGPU. Nothing leaves your computer.
          </p>
        </div>
      )}

      {/* Hardware verification strip */}
      <div className="rounded-xl border border-line bg-paper px-3 py-2 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[10px] font-medium tracking-wider text-muted uppercase">
            {llm.specsLoading || !specs ? "Checking your hardware…" : "Your device specs"}
          </span>
          {specs && (
            <button
              type="button"
              onClick={() => void refreshDeviceSpecs(true)}
              className="font-mono text-[10px] text-muted underline-offset-2 hover:text-ink hover:underline"
            >
              Re-check
            </button>
          )}
        </div>
        {specs && (
          <>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {pills.map((p) => (
                <span key={p} className="rounded-md border border-ink/15 bg-panel px-1.5 py-0.5 font-mono text-[10px] text-ink">
                  {p}
                </span>
              ))}
            </div>
            {specs.webgpu ? (
              <p className="mt-1.5 text-[11px] leading-snug text-muted">
                Recommended for your specs:{" "}
                <button
                  type="button"
                  onClick={() => selectLocalModel(recommended.id)}
                  className="font-medium text-ink underline decoration-brand decoration-2 underline-offset-2"
                >
                  {recommended.name}
                </button>{" "}
                ({formatMB(assessModelFit(recommended, specs, recommended.id).downloadMB)})
              </p>
            ) : (
              <p className="mt-1.5 text-[11px] leading-snug text-warn">{specs.reasonIfUnsupported}</p>
            )}
          </>
        )}
      </div>

      {/* Live download / loading percentage bar */}
      {busyDownload && (
        <div className="animate-pop rounded-xl border border-ink bg-brand-faint p-3 text-xs" role="status" aria-live="polite">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate font-medium text-ink">
              {llm.status === "loading" ? `Initializing ${selectedSpec.name} on GPU…` : `Downloading ${selectedSpec.name}…`}
            </span>
            <span className="shrink-0 font-mono text-sm font-semibold tabular-nums text-ink">{llm.pct}%</span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full border border-ink/25 bg-panel">
            <div
              className="h-full bg-ink transition-[width] duration-200 ease-[var(--ease-out)]"
              style={{ width: `${Math.max(llm.pct, llm.status === "loading" ? 99 : 2)}%` }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] text-muted">
            <span className="truncate">
              {llm.totalBytes > 0 ? `${formatBytes(llm.loadedBytes)} / ${formatBytes(llm.totalBytes)}` : "Connecting to Hugging Face…"}
              {llm.activeFile ? ` · ${llm.activeFile}` : ""}
            </span>
            <button type="button" onClick={unloadLocalModel} className="shrink-0 text-ink underline underline-offset-2 hover:text-danger">
              Cancel
            </button>
          </div>
        </div>
      )}

      {llm.error && (
        <p className="animate-pop rounded-lg border border-danger/40 bg-danger/5 px-3 py-2 text-xs leading-relaxed text-danger">
          {llm.error}
        </p>
      )}

      {/* Curated SOTA small models */}
      <div role="radiogroup" aria-label="Local browser models" className={compact ? "space-y-1.5" : "space-y-2"}>
        {LOCAL_MODELS.map((m) => {
          const fit = specs ? assessModelFit(m, specs, recommended.id) : null;
          const active = selectedSpec.id === m.id;
          const loaded = llm.loadedId === m.id && (llm.status === "ready" || llm.status === "generating");
          const disabled = busyDownload || fit?.level === "unsupported";
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => selectLocalModel(m.id)}
              className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2 text-left transition duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${
                active ? "border-ink bg-panel shadow-hard-sm" : "border-line bg-panel/60 hover:border-ink/40"
              }`}
            >
              <span
                aria-hidden
                className={`mt-1 flex size-3.5 shrink-0 items-center justify-center rounded-full border ${
                  active ? "border-ink bg-ink" : "border-ink/35"
                }`}
              >
                {active && <span className="size-1.5 rounded-full bg-on-ink" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-semibold text-ink">{m.name}</span>
                  <span className="font-mono text-[10px] text-muted">{formatMB(fit?.downloadMB ?? m.downloadMB)}</span>
                  {loaded ? (
                    <span className="rounded-full border border-ok/50 bg-ok/10 px-1.5 py-px font-mono text-[10px] font-medium text-ok">Loaded</span>
                  ) : (
                    fit && (
                      <span className={`rounded-full border px-1.5 py-px font-mono text-[10px] ${FIT_BADGE[fit.level]}`}>
                        {fit.label}
                      </span>
                    )
                  )}
                </span>
                {!compact && <span className="mt-0.5 block text-[11px] leading-snug text-muted">{fit?.reason || m.tagline}</span>}
                {compact && fit?.reason && <span className="mt-0.5 block text-[10px] text-muted">{fit.reason}</span>}
              </span>
            </button>
          );
        })}
      </div>

      {/* Primary action + RAM/cache controls */}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {isSelectedLoaded ? (
          <>
            <button
              type="button"
              onClick={() => onReady?.(selectedSpec)}
              className={`${buttonClass} flex-1 py-1.5 text-xs`}
            >
              Use {selectedSpec.name}
            </button>
            <button
              type="button"
              onClick={unloadLocalModel}
              title="Free GPU memory without deleting the cached download"
              className={`${ghostButtonClass} py-1.5 text-xs`}
            >
              Unload
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={busyDownload || !specs?.webgpu || selectedFit?.level === "unsupported"}
            onClick={() => void startDownload(selectedSpec.id)}
            className={`${buttonClass} flex-1 py-2 text-xs`}
          >
            {busyDownload
              ? `Downloading (${llm.pct}%)…`
              : `Download & start ${selectedSpec.name} (${formatMB(selectedFit?.downloadMB ?? selectedSpec.downloadMB)})`}
          </button>
        )}
      </div>

      {/* Footer: custom HF ONNX repo + clear cache */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
        <button
          type="button"
          onClick={() => setCustomOpen((v) => !v)}
          className="underline-offset-2 hover:text-ink hover:underline"
        >
          {customOpen ? "Hide custom model" : "Custom HF ONNX model…"}
        </button>
        <button
          type="button"
          onClick={() => void clearLocalModelCache()}
          title="Delete downloaded model weights from browser cache"
          className="underline-offset-2 hover:text-danger hover:underline"
        >
          Clear cached weights
        </button>
      </div>

      <div className="disclosure" data-open={customOpen}>
        <div>
          <form onSubmit={applyCustomRepo} className="space-y-1.5 pt-1">
            <div className="flex gap-1.5">
              <input
                value={customRepo}
                onChange={(e) => setCustomRepo(e.target.value)}
                placeholder="onnx-community/Qwen3-0.6B-ONNX"
                aria-label="Custom Hugging Face ONNX repository ID"
                className={`${inputClass} flex-1 py-1.5 font-mono text-xs`}
              />
              <button type="submit" disabled={busyDownload || !customRepo.trim()} className={`${ghostButtonClass} shrink-0 py-1.5 text-xs`}>
                Load
              </button>
            </div>
            {customErr && <p className="text-[11px] text-danger">{customErr}</p>}
          </form>
        </div>
      </div>
    </div>
  );
}
