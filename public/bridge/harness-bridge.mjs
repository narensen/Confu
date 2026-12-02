#!/usr/bin/env node
// Confu's local bridge. Run it on the computer where Claude, Codex,
// Antigravity, Grok Build, OpenCode, or OpenRouter (ori) is signed in.
// It listens only on this machine, answers one teaching turn at a time,
// and gives every harness native web search / internet access while
// keeping file edits and shell commands off.
//
// The first run asks whether to start the bridge by itself at login. If you
// say yes it copies itself to ~/.confu, registers with the system (systemd,
// launchd or the Windows Startup folder), starts in the background, and the
// window can be closed. Confu then finds it when a session opens.
//
//   node confu-bridge.mjs              set up (or update) and start
//   node confu-bridge.mjs --foreground run in this window only
//   node confu-bridge.mjs --uninstall  stop it and remove the login entry

import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";

const PORT = Number(process.env.CONFU_BRIDGE_PORT) || 17321;
const MAX_BODY = 400_000;
const TEACH_MS = 120_000;
const INSTALL_MS = 180_000;
// Once the lesson text stops growing, end the turn. Kept long enough that
// a mid-turn native web search doesn't get cut off while fetching results.
const QUIET_MS = 4000;
const BRIDGE_VERSION = 4;

// Only Confu's own pages may use the bridge. Any other site gets 403, so a
// page you happen to open can't spend your harness. Add more with
// CONFU_ORIGINS="https://a.example,https://b.example".
const EXTRA_ORIGINS = (process.env.CONFU_ORIGINS || "")
  .split(",")
  .map((s) => s.trim().replace(/\/$/, ""))
  .filter(Boolean);
function allowedOrigin(origin) {
  if (!origin) return true;
  if (EXTRA_ORIGINS.includes(origin)) return true;
  return /^https:\/\/([a-z0-9-]+\.)*confu\.lol$/i.test(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
}

const HARNESSES = [
  { id: "claude", name: "Claude", bin: "claude" },
  { id: "codex", name: "ChatGPT", bin: "codex" },
  { id: "antigravity", name: "Gemini", bin: "agy" },
  { id: "grok", name: "Grok", bin: "grok" },
  { id: "opencode", name: "OpenCode", bin: "opencode" },
  { id: "openrouter", name: "OpenRouter", bin: "ori" },
];

// Hardcoded allowlist of official provider installers used by POST /install.
// The browser only sends a harness id; URLs and shell commands never come from
// request payloads.
const INSTALLERS = {
  claude: { sh: "https://claude.ai/install.sh", ps1: "https://claude.ai/install.ps1", shell: "bash" },
  codex: { sh: "https://chatgpt.com/codex/install.sh", ps1: "https://chatgpt.com/codex/install.ps1", shell: "sh" },
  antigravity: { sh: "https://antigravity.google/cli/install.sh", ps1: "https://antigravity.google/cli/install.ps1", shell: "bash" },
  grok: { sh: "https://x.ai/cli/install.sh", ps1: "https://x.ai/cli/install.ps1", shell: "bash" },
  opencode: { sh: "https://opencode.ai/install", ps1: "https://opencode.ai/install.ps1", shell: "bash" },
  openrouter: { sh: "https://openrouter.ai/labs/ori/install.sh", ps1: "https://openrouter.ai/labs/ori/install.ps1", shell: "bash" },
};
const activeInstalls = new Set();

const home = os.homedir();
const env = {
  ...process.env,
  // The shell's PATH wins. The extra directories cover an installer that
  // put the binary in a home folder this process was not started with.
  PATH: [
    process.env.PATH || "",
    path.join(home, ".local", "bin"),
    path.join(home, ".grok", "bin"),
    path.join(home, ".claude", "bin"),
    path.join(home, ".claude", "local"),
    path.join(home, ".codex", "bin"),
    path.join(home, ".antigravity", "bin"),
    path.join(home, ".opencode", "bin"),
    path.join(home, ".ori", "bin"),
    path.join(home, ".bun", "bin"),
    path.join(home, ".cargo", "bin"),
    path.join(home, ".npm-global", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    path.join(home, "AppData", "Local", "agy", "bin"),
    path.join(home, "AppData", "Roaming", "npm"),
  ]
    .filter(Boolean)
    .join(path.delimiter),
};

// Confu polls /health every few seconds. Asking CLIs for --version on
// every poll is slow, so the answer is kept for a short while.
const versionCache = new Map();
function versionOf(bin) {
  const hit = versionCache.get(bin);
  if (hit && Date.now() - hit.at < 30_000) return hit.version;
  const version = readVersion(bin);
  versionCache.set(bin, { at: Date.now(), version });
  return version;
}

function readVersion(bin) {
  const run = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 8000, env, windowsHide: true });
  if (run.error) return null;
  const line = `${run.stdout || run.stderr || ""}`.trim().split(/\r?\n/).find(Boolean) || "";
  return line.slice(0, 80) || "installed";
}

function openrouterWrappedBackend() {
  if (versionOf("claude")) return "claude";
  if (versionOf("codex")) return "codex";
  if (versionOf("opencode")) return "opencode";
  return null;
}

function harnessVersion(h) {
  const v = versionOf(h.bin);
  if (h.id === "openrouter") {
    if (v && openrouterWrappedBackend()) return v;
    if (process.env.OPENROUTER_API_KEY) return "api-key";
    return null;
  }
  return v;
}

function cleanModel(id) {
  if (typeof id !== "string") return null;
  const s = id.trim();
  if (!s || s.includes("..")) return null;
  return /^[A-Za-z0-9@][A-Za-z0-9._:/@+-]{0,160}$/.test(s) ? s : null;
}

function visibleText(raw) {
  return raw
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
    .replace(/\r/g, "");
}

// Model lists are cached. Listing asks each CLI what it can run; it does not
// start a lesson. /health only reads the cache so a slow list can't block a turn.
let modelCache = {};
function rememberModels(id, found) {
  modelCache[id] = found || { current: null, currentName: null, list: [] };
}

function runCmd(bin, args, ms) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, { env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch {
      resolve("");
      return;
    }
    let out = "";
    const timer = setTimeout(() => {
      try { child.kill("SIGTERM"); } catch {}
    }, ms);
    child.stdout.on("data", (chunk) => {
      out = (out + chunk.toString("utf8")).slice(0, 2_000_000);
    });
    const done = () => {
      clearTimeout(timer);
      resolve(out);
    };
    child.on("close", done);
    child.on("error", done);
  });
}

function claudeModels() {
  const dir = path.join(home, ".claude", "cache", "model-catalog");
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => path.join(dir, name));
  } catch {
    return;
  }
  files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  if (!files.length) return;
  let catalog;
  try {
    catalog = JSON.parse(fs.readFileSync(files[0], "utf8"));
  } catch {
    return;
  }
  const models = catalog?.catalog?.config?.models;
  if (!Array.isArray(models)) return;
  const list = models
    .filter((m) => m && cleanModel(m.id) && typeof m.name === "string")
    .map((m) => ({ id: m.id, name: String(m.name).slice(0, 80), section: m.section || "" }));
  list.sort((a, b) => (a.section === "main" ? 0 : 1) - (b.section === "main" ? 0 : 1));
  const current = list[0] || null;
  rememberModels("claude", {
    current: current?.id || null,
    currentName: current?.name || null,
    list: list.map(({ id, name }) => ({ id, name })),
  });
}

async function codexModels() {
  let preferred = null;
  try {
    const text = fs.readFileSync(path.join(home, ".codex", "config.toml"), "utf8");
    preferred = cleanModel((text.match(/^model\s*=\s*"([^"]+)"/m) || [])[1] || "");
  } catch {}
  let catalog;
  try {
    catalog = JSON.parse(await runCmd("codex", ["debug", "models", "--bundled"], 8000));
  } catch {
    return;
  }
  const list = (Array.isArray(catalog?.models) ? catalog.models : [])
    .filter((m) => m && m.visibility !== "hide" && cleanModel(m.slug) && typeof m.display_name === "string")
    .map((m) => ({ id: m.slug, name: String(m.display_name).slice(0, 80) }));
  const current = list.find((m) => m.id === preferred) || list[0] || null;
  rememberModels("codex", { current: current?.id || null, currentName: current?.name || null, list });
}

async function agyModels() {
  const text = await runCmd("agy", ["models"], 12000);
  const list = [];
  for (const line of text.split(/\r?\n/)) {
    const [id, name] = line.split("\t");
    if (cleanModel(id || "") && name && name.trim()) list.push({ id: id.trim(), name: name.trim().slice(0, 80) });
  }
  const current = list.find((m) => /-low$/.test(m.id)) || list[0] || null;
  rememberModels("antigravity", { current: current?.id || null, currentName: current?.name || null, list });
}

function grokName(id) {
  return `Grok ${id.replace(/^grok-/, "").replace(/-/g, " ")}`;
}

async function grokModels() {
  const text = await runCmd("grok", ["models"], 8000);
  const list = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*[*-]\s+(\S+)/);
    const id = cleanModel(match?.[1] || "");
    if (id) list.push({ id, name: grokName(id) });
  }
  const preferred = cleanModel((text.match(/Default model:\s*(\S+)/) || [])[1] || "");
  const current = list.find((m) => m.id === preferred) || list[0] || null;
  rememberModels("grok", { current: current?.id || null, currentName: current?.name || null, list });
}

async function opencodeModels() {
  const text = visibleText(await runCmd("opencode", ["models"], 10000));
  const seen = new Set();
  const list = [];
  for (const line of text.split(/\r?\n/)) {
    const token = line.trim().split(/\s+/)[0] || "";
    const id = cleanModel(token);
    if (!id || !id.includes("/") || seen.has(id)) continue;
    seen.add(id);
    const short = id.split("/").slice(1).join("/") || id;
    list.push({ id, name: `${short} (${id.split("/")[0]})`.slice(0, 80) });
    if (list.length >= 60) break;
  }
  const current = list.find((m) => m.id.startsWith("opencode/")) || list[0] || null;
  rememberModels("opencode", { current: current?.id || null, currentName: current?.name || null, list });
}

const DEFAULT_OPENROUTER_MODELS = [
  { id: "openrouter/auto", name: "Auto Router" },
  { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5" },
  { id: "openai/gpt-5-mini", name: "GPT-5 Mini" },
  { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash" },
  { id: "deepseek/deepseek-chat-v3-0324", name: "DeepSeek V3" },
  { id: "meta-llama/llama-4-maverick", name: "Llama 4 Maverick" },
];

async function openrouterModels() {
  const list = [...DEFAULT_OPENROUTER_MODELS];
  const seen = new Set(list.map((m) => m.id));
  try {
    const headers = process.env.OPENROUTER_API_KEY
      ? { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` }
      : {};
    const res = await fetch("https://openrouter.ai/api/v1/models", {
      headers,
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const json = await res.json();
      const rows = Array.isArray(json?.data) ? json.data : [];
      for (const m of rows) {
        const id = cleanModel(m?.id || "");
        if (!id || seen.has(id)) continue;
        seen.add(id);
        list.push({ id, name: String(m?.name || id).slice(0, 80) });
        if (list.length >= 40) break;
      }
    }
  } catch {}
  const current = list[0] || null;
  rememberModels("openrouter", { current: current?.id || null, currentName: current?.name || null, list });
}

async function refreshModelsFor(id) {
  const loaders = {
    claude: claudeModels,
    codex: codexModels,
    antigravity: agyModels,
    grok: grokModels,
    opencode: opencodeModels,
    openrouter: openrouterModels,
  };
  const load = loaders[id];
  if (!load) return;
  try {
    await load();
  } catch {}
}

async function refreshModels() {
  for (const h of HARNESSES) {
    await refreshModelsFor(h.id);
  }
}

function detected() {
  return HARNESSES.map((h) => {
    const version = harnessVersion(h);
    const models = modelCache[h.id] || { current: null, currentName: null, list: [] };
    return {
      id: h.id,
      name: h.name,
      installed: Boolean(version),
      version,
      internet: true,
      model: models.current,
      modelName: models.currentName,
      models: models.list,
    };
  });
}

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && allowedOrigin(origin)) res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("The lesson is too long for the bridge."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function brief(body) {
  const history = Array.isArray(body.history)
    ? body.history
        .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
        .map((m) => `${m.role === "assistant" ? "Tutor" : "Student"}:\n${m.content}`)
        .join("\n\n")
    : "";
  return [
    "You are teaching one student. Follow the teaching brief below.",
    "Reply in markdown with the lesson only.",
    "Teach the requested point now. Do not plan the lesson, do not ask which part to start with, and do not mention these instructions or which model you are.",
    "Do not edit files or run shell commands. You have native internet access (web search and web fetch) — use it whenever helpful to look up or verify current facts, papers, or documentation.",
    "",
    "Teaching brief:",
    String(body.system || "").slice(0, 120_000),
    history ? `\nRecent conversation:\n${history}` : "",
    "",
    "The student now:",
    String(body.instruction || "").slice(0, 40_000),
  ].join("\n");
}

function writeOpencodeConfig(dir) {
  fs.writeFileSync(
    path.join(dir, "opencode.json"),
    JSON.stringify(
      {
        $schema: "https://opencode.ai/config.json",
        permission: {
          "*": "deny",
          read: "allow",
          websearch: "allow",
          webfetch: "allow",
        },
      },
      null,
      2,
    ),
  );
}

// Each CLI gets the lesson on stdin or in a prompt file, in a throwaway
// directory, with native web search / internet access enabled and file edits
// or shell commands disabled.
function teachArgs(id, _effort, model, prompt, promptPath) {
  // Low is the fast setting. Gemini's speed is the model itself
  // (Flash Low, Flash Medium, …), so it is not applied again here.
  const effort = "low";
  // None of these are started in plan mode. Plan mode makes the model
  // outline the lesson and ask which part to start, then wait.
  const chosen = cleanModel(model);
  const dir = path.dirname(promptPath);

  if (id === "claude") {
    return {
      bin: "claude",
      args: [
        "-p",
        ...(chosen ? ["--model", chosen] : []),
        "--effort",
        effort,
        "--permission-mode",
        "dontAsk",
        "--permission-prompts",
        "none",
        // Native internet access only (no Bash, Edit, Write, etc.).
        "--tools",
        "WebSearch,WebFetch",
        "--allowedTools",
        "WebSearch,WebFetch",
        "--disable-slash-commands",
        "--output-format",
        "text",
      ],
      stdin: true,
    };
  }
  if (id === "codex") {
    return {
      bin: "codex",
      args: [
        // Native live web_search tool with no per-call approval.
        "--search",
        "exec",
        ...(chosen ? ["-m", chosen] : []),
        "--ephemeral",
        "--skip-git-repo-check",
        "--sandbox",
        "read-only",
        "-c",
        `model_reasoning_effort="${effort}"`,
        "-o",
        path.join(dir, "answer.md"),
      ],
      stdin: true,
    };
  }
  // Do not pass --mode=plan. Antigravity treats that as the /plan slash
  // command, which makes it plan and ask which part to start instead of teaching.
  // --dangerously-skip-permissions lets native web search run without blocking
  // on an interactive approval prompt; --sandbox restricts terminal execution.
  if (id === "antigravity") {
    const head = [
      ...(chosen ? ["--model", chosen] : []),
      ...(chosen && /-(low|medium|high)$/.test(chosen) ? [] : ["--effort", effort]),
      "--mode",
      "auto",
      "--dangerously-skip-permissions",
      "--sandbox",
      "--disable-slash-commands",
      "--output-format",
      "text",
    ];
    const teachNow =
      "Teach that lesson now, in markdown only. Do not plan, edit files, or run shell commands. You may use web search/fetch when helpful.";
    if (prompt.length <= 60_000) {
      return { bin: "agy", args: [...head, "-p", `${prompt}\n\n${teachNow}`], stdin: false };
    }
    return {
      bin: "agy",
      args: [...head, "-p", `Read TEACH.md. ${teachNow}`],
      stdin: false,
    };
  }
  if (id === "opencode") {
    writeOpencodeConfig(dir);
    const teachNow =
      "Teach that lesson now, in markdown only. Do not plan, edit files, or run shell commands. Use websearch/webfetch when helpful.";
    const base = ["run", ...(chosen ? ["--model", chosen] : []), "--auto"];
    if (prompt.length <= 60_000) {
      return { bin: "opencode", args: [...base, `${prompt}\n\n${teachNow}`], stdin: false };
    }
    return {
      bin: "opencode",
      args: [...base, "--file", promptPath, `Read the attached TEACH.md file. ${teachNow}`],
      stdin: false,
    };
  }
  if (id === "openrouter") {
    const backend = openrouterWrappedBackend();
    if (backend && versionOf("ori")) {
      const inner = teachArgs(backend, _effort, null, prompt, promptPath);
      return {
        bin: "ori",
        args: [backend, ...(chosen ? ["--model", chosen] : []), "--", ...inner.args],
        stdin: inner.stdin,
      };
    }
    return null;
  }
  // Grok Build: native web search & fetch are enabled by default; allow
  // multiple turns so web search + answer completes cleanly, while blocking
  // shell commands and file edits.
  return {
    bin: "grok",
    args: [
      "--prompt-file",
      promptPath,
      ...(chosen ? ["-m", chosen] : []),
      "--reasoning-effort",
      effort,
      "--max-turns",
      "6",
      "--always-approve",
      "--disallowed-tools",
      "Bash,Edit,Write",
      "--permission-mode",
      "dontAsk",
      "--no-plan",
      "--verbatim",
      "--output-format",
      "plain",
    ],
    stdin: false,
  };
}

// Direct OpenRouter API streaming with OpenRouter's native web search plugin
// (used when OPENROUTER_API_KEY is configured in the bridge environment and
// ori + a wrapped CLI isn't installed).
async function runOpenRouterDirect(model, body, res) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Install ori (or set OPENROUTER_API_KEY) to use OpenRouter as a local harness.");
    return;
  }
  const chosen = cleanModel(model) || "openrouter/auto";
  const messages = [
    {
      role: "system",
      content: `${String(body.system || "").slice(0, 120_000)}\n\nReply in markdown with the lesson only. You have native web search results available when needed.`,
    },
    ...(Array.isArray(body.history)
      ? body.history
          .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
          .map((m) => ({ role: m.role, content: m.content }))
      : []),
    { role: "user", content: String(body.instruction || "").slice(0, 40_000) },
  ];

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TEACH_MS);
  res.on("close", () => ac.abort());

  try {
    const upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      signal: ac.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://confu.lol",
        "X-Title": "Confu",
      },
      body: JSON.stringify({
        model: chosen,
        messages,
        stream: true,
        plugins: [{ id: "web", max_results: 5 }],
      }),
    });

    if (!upstream.ok || !upstream.body) {
      const errText = await upstream.text().catch(() => "");
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end((errText || `OpenRouter returned ${upstream.status}.`).slice(0, 800));
      return;
    }

    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const data = trimmed.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        try {
          const parsed = JSON.parse(data);
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (delta) res.write(delta);
        } catch {}
      }
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end((err instanceof Error ? err.message : "OpenRouter failed.").slice(0, 800));
    } else {
      res.end();
    }
  } finally {
    clearTimeout(timer);
  }
}

function runTeach(id, effort, model, prompt, body, res) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "confu-teach-"));
  const promptPath = path.join(dir, "TEACH.md");
  fs.writeFileSync(promptPath, prompt);
  const spec = teachArgs(id, effort, model, prompt, promptPath);
  if (!spec) {
    fs.rmSync(dir, { recursive: true, force: true });
    if (id === "openrouter") {
      void runOpenRouterDirect(model, body, res);
      return;
    }
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Harness is not configured.");
    return;
  }
  const child = spawn(spec.bin, spec.args, {
    cwd: dir,
    env,
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  let stderr = "";
  let sent = false;
  let settled = false;
  let opened = false;
  let quiet = null;
  const open = () => {
    if (opened) return;
    opened = true;
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
  };
  const kill = () => {
    if (child.exitCode !== null || child.signalCode) return;
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
  };
  const finish = (code) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    if (quiet) clearTimeout(quiet);
    const answerPath = path.join(dir, "answer.md");
    let fileAnswer = "";
    try {
      fileAnswer = fs.readFileSync(answerPath, "utf8").trim();
    } catch {}
    if (!sent && fileAnswer) {
      sent = true;
      open();
      res.write(fileAnswer);
    }
    if (!opened) {
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end((stderr || (code ? `${spec.bin} stopped.` : "The harness sent nothing.")).trim().slice(-800));
    } else {
      res.end();
    }
    fs.rmSync(dir, { recursive: true, force: true });
  };
  const timer = setTimeout(kill, TEACH_MS);
  res.on("close", kill);
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk.toString("utf8")).slice(-4000);
  });
  let raw = "";
  let shown = "";
  child.stdout.on("data", (chunk) => {
    if (settled || !chunk.length) return;
    raw += chunk.toString("utf8");
    const next = visibleText(raw);
    // Spinner and cursor noise are not more lesson. Don't let them keep the
    // turn open after the answer has stopped.
    if (next === shown) return;
    const grew = next.replace(/\s+/g, " ").trim() !== shown.replace(/\s+/g, " ").trim();
    const delta = next.slice(shown.length);
    shown = next;
    sent = true;
    open();
    if (delta) res.write(delta);
    // Blank padding and a spinner must not hold the lesson open.
    if (!grew) return;
    if (quiet) clearTimeout(quiet);
    const doneNote = /spend limit|usage limit|rate limit|limit resets/i.test(shown);
    quiet = setTimeout(() => {
      if (!sent || settled) return;
      kill();
      finish(0);
    }, doneNote ? 150 : QUIET_MS);
  });
  child.stdin.on("error", () => {});
  if (spec.stdin) {
    child.stdin.write(prompt);
    child.stdin.end();
  } else child.stdin.end();
  child.on("error", (err) => {
    stderr = err && err.code === "ENOENT" ? `${spec.bin} is not installed.` : err.message;
    finish(1);
  });
  child.on("close", (code) => finish(code || 0));
}

function runInstall(harness, res) {
  const spec = INSTALLERS[harness.id];
  if (!spec) {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("No official installer is configured for this provider.");
    return;
  }
  if (activeInstalls.has(harness.id)) {
    res.writeHead(409, { "Content-Type": "text/plain; charset=utf-8" });
    res.end(`${harness.name} is already installing.`);
    return;
  }
  activeInstalls.add(harness.id);

  res.writeHead(200, {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-store",
  });
  const sendEvent = (obj) => {
    if (!res.writableEnded) res.write(`${JSON.stringify(obj)}\n`);
  };

  const isWin = os.platform() === "win32";
  const bin = isWin ? "powershell.exe" : spec.shell;
  const args = isWin
    ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", `irm ${spec.ps1} | iex`]
    : ["-c", `curl -fsSL ${spec.sh} | ${spec.shell}`];

  sendEvent({ type: "log", text: `Downloading ${harness.name} installer…` });

  let child;
  try {
    child = spawn(bin, args, {
      cwd: home,
      env,
      detached: !isWin,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
  } catch (err) {
    activeInstalls.delete(harness.id);
    sendEvent({ type: "done", ok: false, installed: false, version: null, error: err instanceof Error ? err.message : "Failed to start installer." });
    res.end();
    return;
  }

  let settled = false;
  let lastError = "";
  const kill = () => {
    if (child.exitCode !== null || child.signalCode) return;
    try {
      if (!isWin) process.kill(-child.pid, "SIGTERM");
      else child.kill("SIGTERM");
    } catch {
      try { child.kill("SIGTERM"); } catch {}
    }
  };
  const timer = setTimeout(() => {
    lastError = "Installer timed out after 3 minutes.";
    kill();
  }, INSTALL_MS);
  res.on("close", () => {
    if (!settled) kill();
  });

  const emitChunk = (chunk, isErr) => {
    const clean = visibleText(chunk.toString("utf8"));
    const lines = clean
      .split(/\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    for (const line of lines) {
      if (isErr) lastError = line.slice(0, 240);
      sendEvent({ type: "log", text: line.slice(0, 240) });
    }
  };
  child.stdout.on("data", (chunk) => emitChunk(chunk, false));
  child.stderr.on("data", (chunk) => emitChunk(chunk, true));

  const finish = async (code) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    activeInstalls.delete(harness.id);
    // Clear cached version lookup so the freshly installed CLI is detected immediately.
    versionCache.delete(harness.bin);
    const version = harnessVersion(harness);
    const installed = Boolean(version);
    if (installed) {
      await refreshModelsFor(harness.id);
    }
    const ok = code === 0 && (installed || harness.id === "openrouter");
    sendEvent({
      type: "done",
      ok,
      installed,
      version,
      error: ok
        ? null
        : lastError || (code === 0 ? `${harness.name} finished installing, but '${harness.bin}' wasn't found on PATH yet. Restart the bridge or open a new terminal.` : `Installer exited with code ${code}.`),
    });
    res.end();
  };

  child.on("error", (err) => {
    lastError = err && err.code === "ENOENT" ? `Required tool '${bin}' was not found.` : err.message;
    void finish(1);
  });
  child.on("close", (code) => {
    void finish(code ?? 1);
  });
}

const server = createServer(async (req, res) => {
  cors(req, res);
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (!allowedOrigin(req.headers.origin)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("This site can't use the Confu bridge.");
    return;
  }
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, bridge: BRIDGE_VERSION, os: os.platform(), autostart: autostartInstalled(), harnesses: detected() }));
    return;
  }
  // A newer copy of this script stops the old one before it takes the port.
  // Pages always send an Origin, so only a local process can do this.
  if (req.method === "POST" && url.pathname === "/quit" && !req.headers.origin) {
    res.writeHead(204);
    res.end();
    server.close();
    setTimeout(() => process.exit(0), 50);
    return;
  }
  if (req.method === "POST" && url.pathname === "/update") {
    const origin = req.headers.origin;
    if (!origin || !allowedOrigin(origin)) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Origin not allowed.");
      return;
    }
    try {
      const fetchUrl = `${origin.replace(/\/$/, "")}/bridge/harness-bridge.mjs`;
      const resp = await fetch(fetchUrl, { signal: AbortSignal.timeout(15_000) });
      if (!resp.ok) throw new Error(`Could not fetch updated bridge (${resp.status}).`);
      const script = await resp.text();
      if (!script.includes("BRIDGE_VERSION") || !script.includes("createServer")) {
        throw new Error("Downloaded bridge file did not look valid.");
      }
      fs.mkdirSync(HOME_DIR, { recursive: true });
      const tmp = path.join(HOME_DIR, `bridge-update-${Date.now()}.mjs`);
      fs.writeFileSync(tmp, script, { mode: 0o755 });
      fs.renameSync(tmp, TARGET);
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true }));
      // Spawn the updated bridge to replace this process cleanly.
      setTimeout(() => {
        const child = spawn(NODE, [TARGET, "--update"], { detached: true, stdio: "ignore", windowsHide: true, env });
        child.unref();
      }, 150);
    } catch (err) {
      res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(err instanceof Error ? err.message : "Failed to update bridge.");
    }
    return;
  }
  if (req.method === "POST" && url.pathname === "/install") {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(err instanceof Error ? err.message : "Invalid request");
      return;
    }
    const harness = HARNESSES.find((h) => h.id === body.harness);
    if (!harness) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Unknown provider.");
      return;
    }
    runInstall(harness, res);
    return;
  }
  if (req.method === "POST" && url.pathname === "/teach") {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (err) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(err instanceof Error ? err.message : "Invalid request");
      return;
    }
    const harness = HARNESSES.find((h) => h.id === body.harness);
    const effort = body.effort === "medium" ? "medium" : "low";
    if (!harness) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Unknown harness.");
      return;
    }
    if (!harnessVersion(harness)) {
      res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`${harness.name} is not installed.`);
      return;
    }
    runTeach(harness.id, effort, body.model, brief(body), body, res);
    return;
  }
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found");
});

server.on("error", (err) => {
  if (err && err.code === "EADDRINUSE") {
    // In the background the system tries again in a few seconds, which
    // picks up the port once a bridge left open in a window is closed.
    process.stderr.write(`Port ${PORT} is already in use. A Confu bridge is probably already running.\n`);
    process.exit(1);
  }
  throw err;
});

function serve(foreground) {
  setTimeout(refreshModels, 50);
  setInterval(refreshModels, 10 * 60 * 1000);
  server.listen(PORT, "127.0.0.1", () => {
    const rows = detected()
      .map((h) => `  ${h.name.padEnd(12)} ${h.installed ? h.version : "not installed"}`)
      .join("\n");
    process.stdout.write(
      `Confu bridge v${BRIDGE_VERSION}\nListening on http://127.0.0.1:${PORT}\n\n${rows}\n\n${foreground ? "Leave this window open while you study.\n" : ""}`,
    );
  });
}

// ---------------------------------------------------------------------------
// Start at login

const SELF = fileURLToPath(import.meta.url);
const HOME_DIR = path.join(home, ".confu");
const TARGET = path.join(HOME_DIR, "bridge.mjs");
const LOG = path.join(HOME_DIR, "bridge.log");
const NODE = process.execPath;

const SYSTEMD_UNIT = path.join(home, ".config", "systemd", "user", "confu-bridge.service");
const XDG_AUTOSTART = path.join(home, ".config", "autostart", "confu-bridge.desktop");
const LAUNCH_AGENT = path.join(home, "Library", "LaunchAgents", "lol.confu.bridge.plist");
const WIN_STARTUP = path.join(
  process.env.APPDATA || path.join(home, "AppData", "Roaming"),
  "Microsoft",
  "Windows",
  "Start Menu",
  "Programs",
  "Startup",
  "confu-bridge.vbs",
);

function autostartInstalled() {
  return [SYSTEMD_UNIT, XDG_AUTOSTART, LAUNCH_AGENT, WIN_STARTUP].some((file) => fs.existsSync(file));
}

function run(bin, args) {
  const out = spawnSync(bin, args, { encoding: "utf8", timeout: 15_000, windowsHide: true });
  return !out.error && out.status === 0;
}

function writeFile(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function bridgeUp() {
  try {
    const res = await fetch(`http://127.0.0.1:${PORT}/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function stopRunning() {
  try {
    await fetch(`http://127.0.0.1:${PORT}/quit`, { method: "POST", signal: AbortSignal.timeout(1500) });
  } catch {}
  for (let i = 0; i < 20 && (await bridgeUp()); i++) await new Promise((r) => setTimeout(r, 100));
}

function startDetached() {
  const out = fs.openSync(LOG, "a");
  const child = spawn(NODE, [TARGET, "--serve"], { detached: true, stdio: ["ignore", out, out], windowsHide: true, env });
  child.unref();
}

// Registers the copy in ~/.confu with the system and starts it.
// Returns false if nothing could be registered.
async function installAutostart() {
  fs.mkdirSync(HOME_DIR, { recursive: true });
  if (path.resolve(SELF) !== path.resolve(TARGET)) fs.copyFileSync(SELF, TARGET);
  const platform = os.platform();

  if (platform === "darwin") {
    writeFile(
      LAUNCH_AGENT,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>lol.confu.bridge</string>
  <key>ProgramArguments</key>
  <array><string>${xml(NODE)}</string><string>${xml(TARGET)}</string><string>--serve</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>${xml(env.PATH)}</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${xml(LOG)}</string>
  <key>StandardErrorPath</key><string>${xml(LOG)}</string>
</dict>
</plist>
`,
    );
    const domain = `gui/${process.getuid()}`;
    run("launchctl", ["bootout", domain, LAUNCH_AGENT]);
    await stopRunning();
    if (run("launchctl", ["bootstrap", domain, LAUNCH_AGENT])) return true;
    return run("launchctl", ["load", "-w", LAUNCH_AGENT]);
  }

  if (platform === "win32") {
    const cmd = `""${NODE}"" ""${TARGET}"" --serve`;
    writeFile(WIN_STARTUP, `CreateObject("WScript.Shell").Run "${cmd}", 0, False\r\n`);
    await stopRunning();
    startDetached();
    return true;
  }

  // Linux and other Unix: a systemd user service, or the desktop's autostart.
  const q = (s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  writeFile(
    SYSTEMD_UNIT,
    `[Unit]
Description=Confu bridge (local tutors)

[Service]
ExecStart=${q(NODE)} ${q(TARGET)} --serve
Environment=${q(`PATH=${env.PATH}`)}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`,
  );
  if (run("systemctl", ["--user", "daemon-reload"]) && run("systemctl", ["--user", "enable", "confu-bridge.service"])) {
    await stopRunning();
    if (run("systemctl", ["--user", "restart", "confu-bridge.service"])) {
      fs.rmSync(XDG_AUTOSTART, { force: true });
      return true;
    }
    run("systemctl", ["--user", "disable", "confu-bridge.service"]);
  }
  fs.rmSync(SYSTEMD_UNIT, { force: true });
  writeFile(
    XDG_AUTOSTART,
    `[Desktop Entry]
Type=Application
Name=Confu bridge
Exec=${q(NODE)} ${q(TARGET)} --serve
X-GNOME-Autostart-enabled=true
NoDisplay=true
`,
  );
  await stopRunning();
  startDetached();
  return true;
}

async function uninstall() {
  if (fs.existsSync(SYSTEMD_UNIT)) {
    run("systemctl", ["--user", "disable", "--now", "confu-bridge.service"]);
    fs.rmSync(SYSTEMD_UNIT, { force: true });
    run("systemctl", ["--user", "daemon-reload"]);
  }
  if (fs.existsSync(LAUNCH_AGENT)) {
    run("launchctl", ["bootout", `gui/${process.getuid()}`, LAUNCH_AGENT]);
    fs.rmSync(LAUNCH_AGENT, { force: true });
  }
  fs.rmSync(XDG_AUTOSTART, { force: true });
  fs.rmSync(WIN_STARTUP, { force: true });
  await stopRunning();
  fs.rmSync(TARGET, { force: true });
  process.stdout.write("The Confu bridge is stopped and won't start at login.\n");
}

async function ask(question) {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim().toLowerCase();
    return answer === "" || answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--uninstall")) return uninstall();
  if (argv.includes("--update")) {
    if (autostartInstalled()) {
      await installAutostart();
    } else {
      await stopRunning();
      startDetached();
    }
    return;
  }
  if (argv.includes("--serve")) return serve(false);
  if (argv.includes("--foreground")) return serve(true);

  // Already set up: this run updates the copy and restarts it, no question.
  const yes =
    autostartInstalled() ||
    (await ask("Start the Confu bridge by itself when you log in, so you never have to run this again? [Y/n] "));
  if (!yes) return serve(true);
  try {
    if (await installAutostart()) {
      for (let i = 0; i < 50 && !(await bridgeUp()); i++) await new Promise((r) => setTimeout(r, 100));
      if (await bridgeUp()) {
        process.stdout.write(
          `\nThe Confu bridge is running in the background and starts at login.\nYou can close this window. Go back to Confu.\n\nTo remove it: node ${JSON.stringify(TARGET)} --uninstall\n`,
        );
        return;
      }
    }
  } catch (err) {
    process.stderr.write(`Couldn't set it to start at login (${err instanceof Error ? err.message : err}).\n`);
  }
  process.stdout.write("Running in this window instead.\n\n");
  await stopRunning();
  serve(true);
}

void main();
