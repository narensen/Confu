// The local coding harnesses a student can ask to teach. The browser
// never sees their login. A bridge on their own computer (public/bridge)
// runs the CLI they already signed in to, with native web access enabled.

export const BRIDGE_PORT = 17321;
export const BRIDGE_ORIGIN = `http://127.0.0.1:${BRIDGE_PORT}`;

export type DesktopOS = "mac" | "windows" | "linux";
export type HarnessId = "claude" | "codex" | "antigravity" | "grok" | "opencode" | "openrouter";
export type TutorEngine = "groq" | HarnessId;
export type TeachEffort = "low" | "medium";

export type HarnessInfo = {
  id: HarnessId;
  name: string;
  bin: string;
  // What they run once, in a new terminal, to sign in.
  signIn: string;
  // Official page with alternative install methods and release notes.
  downloadUrl: string;
};

export const HARNESSES: HarnessInfo[] = [
  { id: "claude", name: "Claude", bin: "claude", signIn: "claude", downloadUrl: "https://claude.ai/download" },
  { id: "codex", name: "ChatGPT", bin: "codex", signIn: "codex", downloadUrl: "https://openai.com/codex" },
  { id: "antigravity", name: "Gemini", bin: "agy", signIn: "agy", downloadUrl: "https://antigravity.google" },
  { id: "grok", name: "Grok", bin: "grok", signIn: "grok", downloadUrl: "https://x.ai" },
  { id: "opencode", name: "OpenCode", bin: "opencode", signIn: "opencode auth login", downloadUrl: "https://opencode.ai/download" },
  { id: "openrouter", name: "OpenRouter", bin: "ori", signIn: "ori login", downloadUrl: "https://openrouter.ai" },
];

export const harnessById = (id: string): HarnessInfo | undefined => HARNESSES.find((h) => h.id === id);

export function isHarnessId(id: string | null | undefined): id is HarnessId {
  return HARNESSES.some((h) => h.id === id);
}

const INSTALL_URLS: Record<HarnessId, { sh: string; ps1: string; shell: "bash" | "sh" }> = {
  claude: { sh: "https://claude.ai/install.sh", ps1: "https://claude.ai/install.ps1", shell: "bash" },
  codex: { sh: "https://chatgpt.com/codex/install.sh", ps1: "https://chatgpt.com/codex/install.ps1", shell: "sh" },
  antigravity: { sh: "https://antigravity.google/cli/install.sh", ps1: "https://antigravity.google/cli/install.ps1", shell: "bash" },
  grok: { sh: "https://x.ai/cli/install.sh", ps1: "https://x.ai/cli/install.ps1", shell: "bash" },
  opencode: { sh: "https://opencode.ai/install", ps1: "https://opencode.ai/install.ps1", shell: "bash" },
  openrouter: { sh: "https://openrouter.ai/labs/ori/install.sh", ps1: "https://openrouter.ai/labs/ori/install.ps1", shell: "bash" },
};

// Official one-line installers. macOS and Linux share a shell script.
// Windows is PowerShell, which is what a new terminal opens on.
export function installCommand(id: HarnessId, os: DesktopOS): string {
  const spec = INSTALL_URLS[id];
  if (os === "windows") return `irm ${spec.ps1} | iex`;
  return `curl -fsSL ${spec.sh} | ${spec.shell}`;
}

// Self-contained installer file that can be downloaded directly from the
// tutor dropdown and run on the student's computer.
export function installerScript(id: HarnessId, os: DesktopOS): { filename: string; content: string; mime: string } {
  const info = harnessById(id)!;
  const spec = INSTALL_URLS[id];
  if (os === "windows") {
    return {
      filename: `install-${id}.cmd`,
      mime: "text/plain;charset=utf-8",
      content: [
        "@echo off",
        `echo Installing ${info.name} for Confu...`,
        `powershell -NoProfile -ExecutionPolicy Bypass -Command "irm ${spec.ps1} | iex"`,
        "echo.",
        `echo Done! Next, sign in once by running: ${info.signIn}`,
        "pause",
        "",
      ].join("\r\n"),
    };
  }
  const ext = os === "mac" ? "command" : "sh";
  return {
    filename: `install-${id}.${ext}`,
    mime: "text/x-shellscript;charset=utf-8",
    content: [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      `echo "Installing ${info.name} for Confu..."`,
      `curl -fsSL ${spec.sh} | ${spec.shell}`,
      'echo ""',
      `echo "Done! Next, run this once to sign in: ${info.signIn}"`,
      "",
    ].join("\n"),
  };
}

export function bridgeCommand(os: DesktopOS, origin: string): string {
  const url = `${origin.replace(/\/$/, "")}/bridge/harness-bridge.mjs`;
  if (os === "windows") return `irm ${url} -OutFile confu-bridge.mjs; node confu-bridge.mjs`;
  return `curl -fsSL ${url} -o confu-bridge.mjs && node confu-bridge.mjs`;
}

export function bridgeDownloadUrl(origin: string): string {
  return `${origin.replace(/\/$/, "")}/bridge/harness-bridge.mjs`;
}

export function detectComputer(): { os: DesktopOS; mobile: boolean } {
  if (typeof navigator === "undefined") return { os: "linux", mobile: false };
  const nav = navigator as Navigator & { userAgentData?: { platform?: string; mobile?: boolean } };
  const platform = `${nav.userAgentData?.platform ?? ""} ${nav.platform ?? ""} ${nav.userAgent ?? ""}`.toLowerCase();
  const os: DesktopOS = platform.includes("win") ? "windows" : platform.includes("mac") || platform.includes("iphone") || platform.includes("ipad") ? "mac" : "linux";
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const mobile = Boolean(nav.userAgentData?.mobile) || /android|iphone|ipad|mobile/i.test(nav.userAgent) || (os === "mac" && nav.maxTouchPoints > 1 && coarse);
  return { os, mobile };
}

export function osLabel(os: DesktopOS): string {
  if (os === "mac") return "Mac";
  if (os === "windows") return "Windows";
  return "Linux";
}
