"use client";

import { detectComputer } from "@/lib/harnesses";
import { effectiveDtype, formatMB, LOCAL_MODELS, type LocalModelSpec } from "./models";

export type DeviceSpecs = {
  checked: boolean;
  webgpu: boolean;
  softwareGpu: boolean;
  gpuName: string | null;
  hasF16: boolean;
  maxBufferMB: number | null;
  maxBindingMB: number | null;
  ramGB: number | null;
  cores: number | null;
  storageFreeMB: number | null;
  mobile: boolean;
  reasonIfUnsupported: string | null;
};

export type ModelFit = {
  level: "recommended" | "great" | "tight" | "heavy" | "unsupported";
  label: string;
  reason?: string;
  downloadMB: number;
};

type GpuAdapterLike = {
  isFallbackAdapter?: boolean;
  features?: { has: (name: string) => boolean };
  limits?: { maxBufferSize?: number; maxStorageBufferBindingSize?: number };
  info?: { vendor?: string; architecture?: string; device?: string; description?: string };
};

type NavigatorWithHardware = Navigator & {
  gpu?: { requestAdapter: (opts?: { powerPreference?: "high-performance" | "low-power" }) => Promise<GpuAdapterLike | null> };
  deviceMemory?: number;
};

function cleanGpuLabel(info?: GpuAdapterLike["info"]): string | null {
  if (!info) return null;
  const raw = [info.description, info.device, info.vendor, info.architecture]
    .map((s) => (typeof s === "string" ? s.trim() : ""))
    .filter(Boolean);
  if (!raw.length) return null;
  // Prefer description when meaningful; otherwise vendor + arch (e.g. "apple · metal-3").
  const first = raw[0];
  if (first.length >= 4 && !/^0x/i.test(first)) return first.slice(0, 48);
  const vendor = info.vendor?.trim();
  const arch = info.architecture?.trim();
  if (vendor && arch) return `${vendor[0]!.toUpperCase()}${vendor.slice(1)} (${arch})`;
  if (vendor) return `${vendor[0]!.toUpperCase()}${vendor.slice(1)} GPU`;
  return null;
}

let cachedSpecs: DeviceSpecs | null = null;

export async function detectDeviceSpecs(force = false): Promise<DeviceSpecs> {
  if (cachedSpecs && !force) return cachedSpecs;
  if (typeof navigator === "undefined") {
    return {
      checked: false,
      webgpu: false,
      softwareGpu: false,
      gpuName: null,
      hasF16: false,
      maxBufferMB: null,
      maxBindingMB: null,
      ramGB: null,
      cores: null,
      storageFreeMB: null,
      mobile: false,
      reasonIfUnsupported: null,
    };
  }

  const nav = navigator as NavigatorWithHardware;
  const { mobile } = detectComputer();
  const ramGB = typeof nav.deviceMemory === "number" && nav.deviceMemory > 0 ? nav.deviceMemory : null;
  const cores = typeof nav.hardwareConcurrency === "number" && nav.hardwareConcurrency > 0 ? nav.hardwareConcurrency : null;

  let storageFreeMB: number | null = null;
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.quota != null && est.usage != null) {
      storageFreeMB = Math.max(0, Math.round((est.quota - est.usage) / (1024 * 1024)));
    }
  } catch {}

  let webgpu = false;
  let softwareGpu = false;
  let gpuName: string | null = null;
  let hasF16 = false;
  let maxBufferMB: number | null = null;
  let maxBindingMB: number | null = null;
  let reasonIfUnsupported: string | null = null;

  if (!nav.gpu) {
    reasonIfUnsupported = mobile
      ? "Mobile browsers rarely have enough WebGPU memory for local LLMs — use Groq's free API key on a phone."
      : "This browser doesn't expose WebGPU. Open Confu in Chrome, Edge, or Safari 26+, or use a free Groq API key.";
  } else {
    try {
      const adapter = await nav.gpu.requestAdapter({ powerPreference: "high-performance" });
      if (!adapter) {
        reasonIfUnsupported = "No WebGPU graphics adapter was detected on this device. Enable hardware acceleration in browser settings, or use Groq.";
      } else {
        webgpu = true;
        softwareGpu = Boolean(adapter.isFallbackAdapter);
        gpuName = cleanGpuLabel(adapter.info);
        hasF16 = Boolean(adapter.features?.has("shader-f16"));
        if (adapter.limits?.maxBufferSize) maxBufferMB = Math.round(adapter.limits.maxBufferSize / (1024 * 1024));
        if (adapter.limits?.maxStorageBufferBindingSize) maxBindingMB = Math.round(adapter.limits.maxStorageBufferBindingSize / (1024 * 1024));
        if (softwareGpu) {
          reasonIfUnsupported = "Only a slow software GPU was detected. Tiny 1-bit models may work, or use a free Groq key for fast answers.";
        }
      }
    } catch {
      reasonIfUnsupported = "Could not initialize WebGPU on this browser. Try Chrome/Edge desktop or a free Groq API key.";
    }
  }

  cachedSpecs = {
    checked: true,
    webgpu,
    softwareGpu,
    gpuName,
    hasF16,
    maxBufferMB,
    maxBindingMB,
    ramGB,
    cores,
    storageFreeMB,
    mobile,
    reasonIfUnsupported,
  };
  return cachedSpecs;
}

// Pick the single best preset for this exact computer based on WebGPU limits,
// FP16 support, RAM, CPU cores, mobile form-factor, and free cache storage.
export function recommendLocalModel(specs: DeviceSpecs): LocalModelSpec {
  const usableStorage = specs.storageFreeMB ?? 10_000;
  const maxBuf = specs.maxBufferMB ?? 2048;
  const ram = specs.ramGB; // Chromium caps deviceMemory at 8 GB even on 16/32 GB Macs!
  const highEndDesktop =
    !specs.mobile &&
    !specs.softwareGpu &&
    specs.hasF16 &&
    maxBuf >= 2048 &&
    (ram === null || ram >= 8) &&
    (specs.cores === null || specs.cores >= 8);

  // Mobile or software GPU or very tight buffer/storage -> ultra-light 1-bit Bonsai (292 MB).
  if (specs.mobile || specs.softwareGpu || maxBuf < 600 || usableStorage < 800 || (ram !== null && ram <= 4)) {
    return LOCAL_MODELS[0]; // Bonsai 1.7B 1-bit
  }

  // Modest laptop (tight buffer < 1.2 GB or storage < 1.8 GB or < 6 cores) -> Qwen3.5 0.8B (470 MB).
  if (maxBuf < 1200 || usableStorage < 1800 || (specs.cores !== null && specs.cores < 6)) {
    return LOCAL_MODELS[1]; // Qwen3.5 0.8B
  }

  // High-end desktop/Apple Silicon with plenty of GPU buffer & free cache -> Liquid LFM3 1.7B (best speed + study quality balance).
  // (We keep Qwen3 4B as an opt-in Deep choice rather than auto-downloading 2.8 GB on first click.)
  if (highEndDesktop && usableStorage >= 2500) {
    return LOCAL_MODELS[2]; // Liquid LFM3 1.7B (~1.09 GB)
  }

  return LOCAL_MODELS[1]; // Qwen3.5 0.8B (~470 MB) safe fast default
}

export function assessModelFit(model: LocalModelSpec, specs: DeviceSpecs, recommendedId: string): ModelFit {
  const { downloadMB } = effectiveDtype(model, specs.hasF16);

  if (!specs.webgpu) {
    return { level: "unsupported", label: "Needs WebGPU", reason: "Browser has no WebGPU support.", downloadMB };
  }
  if (model.requiresF16 && !specs.hasF16) {
    return { level: "unsupported", label: "Needs FP16", reason: "Your GPU lacks WebGPU shader-f16.", downloadMB };
  }
  if (specs.storageFreeMB !== null && specs.storageFreeMB < downloadMB + 200) {
    return {
      level: "heavy",
      label: "Low storage",
      reason: `Needs ~${formatMB(downloadMB)}, only ${formatMB(specs.storageFreeMB)} cache free.`,
      downloadMB,
    };
  }
  if (specs.maxBufferMB !== null && downloadMB > specs.maxBufferMB * 0.92 && model.tier !== "tiny") {
    return {
      level: "heavy",
      label: "Too heavy",
      reason: `GPU max buffer is ${formatMB(specs.maxBufferMB)}.`,
      downloadMB,
    };
  }
  if (specs.mobile && downloadMB > 600) {
    return { level: "heavy", label: "Too big for phone", reason: "May crash mobile browser memory.", downloadMB };
  }
  if (specs.ramGB !== null && specs.ramGB < model.minRamGB && specs.ramGB < 8) {
    return { level: "tight", label: "Tight RAM", reason: `Best with ${model.minRamGB} GB+ RAM.`, downloadMB };
  }
  if (model.id === recommendedId) {
    return { level: "recommended", label: "Recommended", downloadMB };
  }
  if (model.tier === "deep" && (specs.cores !== null && specs.cores < 8)) {
    return { level: "tight", label: "Slower", reason: "Large 2.8 GB model; best on Apple Silicon or discrete GPU.", downloadMB };
  }
  if (specs.softwareGpu && downloadMB > 400) {
    return { level: "tight", label: "Slow on CPU/GPU", downloadMB };
  }
  return { level: "great", label: "Good fit", downloadMB };
}

export function specsSummaryPills(specs: DeviceSpecs): string[] {
  const pills: string[] = [];
  if (specs.webgpu) pills.push(specs.softwareGpu ? "WebGPU (software)" : "WebGPU ready");
  else pills.push("No WebGPU");
  if (specs.gpuName) pills.push(specs.gpuName);
  if (specs.webgpu && specs.hasF16) pills.push("FP16");
  if (specs.ramGB) pills.push(specs.ramGB >= 8 ? "8+ GB RAM" : `${specs.ramGB} GB RAM`);
  if (specs.cores) pills.push(`${specs.cores} cores`);
  if (specs.maxBufferMB) pills.push(`${formatMB(specs.maxBufferMB)} max buffer`);
  if (specs.storageFreeMB !== null) pills.push(`${formatMB(specs.storageFreeMB)} cache free`);
  return pills;
}
