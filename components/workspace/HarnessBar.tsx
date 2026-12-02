"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import { updateApiKeyModel } from "@/app/(app)/settings/actions";
import { toast } from "@/components/dialogs";
import { LLM_PROVIDERS, type LlmProviderId } from "@/lib/ai-providers";
import type { KeyInfo } from "@/lib/groq-keys";
import {
  bridgeCommand,
  bridgeDownloadUrl,
  detectComputer,
  harnessById,
  HARNESSES,
  installCommand,
  installerScript,
  osLabel,
  type DesktopOS,
  type HarnessId,
} from "@/lib/harnesses";
import {
  installHarness,
  loadConsent,
  loadTutorLink,
  probeBridge,
  saveConsent,
  saveTutorLink,
  storedTutor,
  type BridgeHealth,
  type BridgeModel,
  type LocalConsent,
  type TutorLink,
} from "@/lib/harness-client";

const NAMES: Record<TutorLink["id"], string> = {
  groq: "Confu",
  claude: "Claude",
  codex: "ChatGPT",
  antigravity: "Gemini",
  grok: "Grok",
  opencode: "OpenCode",
  openrouter: "OpenRouter",
};

// One Tutors button. When a session opens, Confu asks once whether it may
// look for tutors on this computer. With a yes it finds the local bridge on
// its own, keeps the tutor picked last time if it's installed, and otherwise
// connects the first one found. No connection code.
export function HarnessBar({
  onChange,
  cloudProvider = "groq",
  cloudModel = null,
  onCloudKeyUpdated,
}: {
  onChange: (link: TutorLink) => void;
  cloudProvider?: LlmProviderId;
  cloudModel?: string | null;
  onCloudKeyUpdated?: (info: KeyInfo) => void;
}) {
  const [link, setLink] = useState<TutorLink>({ id: "groq", effort: "low", model: null, modelName: null, connected: false, installed: true });
  const [open, setOpen] = useState(false);
  const [savingCloudModel, startCloudModel] = useTransition();
  const [customCloudModel, setCustomCloudModel] = useState("");
  const [health, setHealth] = useState<BridgeHealth | null>(null);
  const [down, setDown] = useState(false);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [installing, setInstalling] = useState<HarnessId | null>(null);
  const [installLog, setInstallLog] = useState<string>("");
  const [installError, setInstallError] = useState<{ id: HarnessId; message: string } | null>(null);
  const [installedSignIn, setInstalledSignIn] = useState<HarnessId | null>(null);
  const [computer, setComputer] = useState<{ os: DesktopOS; mobile: boolean }>({ os: "linux", mobile: false });
  const [consent, setConsent] = useState<LocalConsent>("no");
  const [asking, setAsking] = useState(false);
  const linkRef = useRef(link);
  // Set when the student said yes in this session. If no bridge answers,
  // the menu opens with the one-time setup instead of failing quietly.
  const justAllowed = useRef(false);
  const onChangeRef = useRef(onChange);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // True after hydration. The server can't read this computer or
  // localStorage, so the first client render matches it, then loads.
  const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
  const [loaded, setLoaded] = useState(false);
  if (mounted && !loaded) {
    const found = detectComputer();
    const said = loadConsent();
    setLoaded(true);
    setComputer(found);
    setLink(loadTutorLink());
    setConsent(said);
    if (said === null && !found.mobile) setAsking(true);
  }

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  function publish(next: TutorLink) {
    linkRef.current = next;
    setLink(next);
    saveTutorLink(next);
    onChangeRef.current(next);
  }

  // Tell the workspace which tutor was saved, once it's loaded.
  useEffect(() => {
    if (!loaded) return;
    linkRef.current = link;
    onChangeRef.current(link);
    // Only the first load; later changes are published where they happen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  function allow() {
    saveConsent("yes");
    setConsent("yes");
    setAsking(false);
    justAllowed.current = true;
    setChecking(true);
  }

  function decline() {
    saveConsent("no");
    setConsent("no");
    setAsking(false);
  }

  useEffect(() => {
    if (!open && !asking) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (asking) decline();
        setOpen(false);
        button.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, asking]);

  // With permission, probe from the moment the session opens and keep
  // probing, so a bridge that starts later is picked up and one that stops
  // is noticed before the next question. Without it, probe only while the
  // menu is open or a harness is the tutor, so the browser isn't asked for
  // loopback by someone who said no.
  const looking = consent === "yes" || open || link.id !== "groq";
  useEffect(() => {
    if (!looking) return;
    let stop = false;
    const look = async () => {
      let current = linkRef.current;
      try {
        const found = await probeBridge();
        if (stop || linkRef.current.id !== current.id) return;
        setChecking(false);
        setDown(false);
        setHealth(found);
        justAllowed.current = false;
        if (consent === "yes" && found) {
          // Keep the last pick if it's installed, else the first one found.
          // Choosing Confu on purpose sticks.
          const usable = (id: TutorLink["id"]) => found.harnesses.some((h) => h.id === id && h.installed);
          const explicitConfu = storedTutor() === "groq";
          const first = HARNESSES.find((h) => usable(h.id));
          if (first && !explicitConfu && !usable(current.id)) {
            current = { ...current, id: first.id, model: null, modelName: null };
          }
        }
        if (current.id === "groq") return;
        const row = found?.harnesses.find((h) => h.id === current.id);
        const options = row?.models ?? [];
        const picked = options.find((m) => m.id === current.model);
        const model = options.length ? picked?.id || row?.model || null : current.model || row?.model || null;
        const modelName = options.length ? picked?.name || row?.modelName || null : current.modelName || row?.modelName || null;
        const next = { ...current, model, modelName, connected: Boolean(found && row?.installed), installed: Boolean(row?.installed) };
        const changed =
          next.connected !== current.connected ||
          next.installed !== current.installed ||
          next.model !== current.model ||
          next.modelName !== current.modelName ||
          next.id !== linkRef.current.id;
        linkRef.current = next;
        setLink(next);
        if (changed) onChangeRef.current(next);
      } catch {
        if (stop) return;
        setChecking(false);
        setHealth(null);
        setDown(true);
        if (justAllowed.current) {
          justAllowed.current = false;
          setOpen(true);
        }
        if (current.id === "groq") return;
        const next = { ...current, connected: false };
        if (next.connected !== current.connected) {
          linkRef.current = next;
          setLink(next);
          onChangeRef.current(next);
        }
      }
    };
    void look();
    // Waiting for a bridge that isn't there yet doesn't need to be quick.
    const timer = window.setInterval(() => void look(), open || link.id !== "groq" ? 4000 : 10000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [link.id, open, looking, consent]);

  function choose(id: TutorLink["id"]) {
    const row = id === "groq" ? null : health?.harnesses.find((h) => h.id === id);
    const installed = id === "groq" || Boolean(row?.installed);
    const connected = id !== "groq" && Boolean(health) && installed;
    const same = linkRef.current.id === id;
    const keep = id !== "groq" && same ? linkRef.current.model : null;
    const picked = row?.models.find((m) => m.id === keep);
    const model = id === "groq" ? null : picked?.id || row?.model || keep;
    const modelName = id === "groq" ? null : picked?.name || (model && model === row?.model ? row?.modelName : null) || (same ? linkRef.current.modelName : null);
    publish({ ...linkRef.current, id, model, modelName: id === "groq" ? null : modelName, connected, installed });
    if (id === "groq" || connected) setOpen(false);
  }

  function pickModel(model: BridgeModel) {
    if (linkRef.current.id === "groq") return;
    publish({ ...linkRef.current, model: model.id, modelName: model.name });
    setOpen(false);
  }

  function pickCloudModel(modelId: string | null) {
    if (cloudProvider === "groq") return;
    startCloudModel(async () => {
      const res = await updateApiKeyModel(null, modelId);
      if (res.ok) {
        onCloudKeyUpdated?.(res.info);
        setCustomCloudModel("");
        toast(`Switched ${LLM_PROVIDERS[cloudProvider].name} model.`);
        setOpen(false);
      } else {
        toast(res.error, "error");
      }
    });
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      window.setTimeout(() => setCopied((cur) => (cur === key ? null : cur)), 1200);
    } catch {}
  }

  function downloadProvider(id: HarnessId) {
    const info = harnessById(id);
    if (!info) return;
    const { filename, content, mime } = installerScript(id, computer.os);
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    const how =
      computer.os === "windows"
        ? `Double-click ${filename} to install ${info.name}.`
        : computer.os === "mac"
          ? `Run ${filename} (or bash ~/Downloads/${filename}) to install ${info.name}.`
          : `Run bash ~/Downloads/${filename} in Terminal to install ${info.name}.`;
    toast(`Downloaded ${filename}. ${how}`);
  }

  async function installProvider(id: HarnessId) {
    if (installing) return;
    const info = harnessById(id);
    if (!info) return;
    const canBridgeInstall = Boolean(health && (health.bridge ?? 0) >= 4);
    if (!canBridgeInstall) {
      downloadProvider(id);
      return;
    }
    setInstalling(id);
    setInstallLog(`Starting ${info.name} installer…`);
    setInstallError(null);
    setInstalledSignIn(null);
    try {
      const result = await installHarness(id, (line) => setInstallLog(line));
      const refreshed = await probeBridge().catch(() => null);
      if (refreshed) {
        setHealth(refreshed);
        setDown(false);
      }
      if (result.ok) {
        setInstalledSignIn(id);
        toast(`${info.name} installed! Sign in once with "${info.signIn}".`);
        const row = refreshed?.harnesses.find((h) => h.id === id);
        if (row?.installed && linkRef.current.id === id) {
          publish({
            ...linkRef.current,
            installed: true,
            connected: true,
            model: row.model ?? linkRef.current.model,
            modelName: row.modelName ?? linkRef.current.modelName,
          });
        }
      } else {
        const msg = result.error || `Couldn't install ${info.name}.`;
        setInstallError({ id, message: msg });
        toast(msg, "error");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Couldn't install ${info.name}.`;
      setInstallError({ id, message: msg });
      toast(msg, "error");
    } finally {
      setInstalling(null);
    }
  }

  const selected = link.id === "groq" ? null : harnessById(link.id);
  const canBridgeInstall = Boolean(health && (health.bridge ?? 0) >= 4);
  const bridgeNeedsUpdate = Boolean(health && (health.bridge ?? 0) < 4);
  const cloudName = LLM_PROVIDERS[cloudProvider].name;
  const activeButtonLabel = link.id === "groq" ? (cloudProvider === "groq" ? "Confu" : cloudName) : NAMES[link.id];
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const statusOf = (id: HarnessId) => {
    if (installing === id) return "Installing…";
    if (checking && !health) return "Checking";
    if (!health) return "Bridge off";
    return health.harnesses.find((h) => h.id === id)?.installed ? "Ready" : "Not installed";
  };

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Tutor: ${activeButtonLabel}. Choose who teaches`}
        title="Choose who teaches"
        onClick={() => {
          const next = !open;
          setAsking(false);
          setOpen(next);
          if (next) setChecking(true);
        }}
        className="flex h-7 max-w-44 items-center gap-1 rounded-md px-1.5 text-sm text-muted transition hover:bg-paper hover:text-ink aria-expanded:bg-paper aria-expanded:text-ink"
      >
        <span className="truncate">{activeButtonLabel}</span>
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden className={`shrink-0 ${open ? "rotate-180" : ""}`}>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {asking && !open && (
        <div
          role="dialog"
          aria-label="Use tutors on this computer"
          className="animate-pop absolute top-full left-0 z-50 mt-2 w-72 origin-top-left rounded-2xl border border-ink bg-panel p-3 text-xs leading-relaxed text-muted shadow-hard"
        >
          <p className="text-sm font-medium text-ink">Teach with AI on this computer?</p>
          <p className="mt-1">
            Confu can teach with Claude, ChatGPT, Gemini, Grok, OpenCode, or OpenRouter if signed in here — each with native internet access. Your browser
            may ask to allow loopback access.
          </p>
          <div className="mt-2.5 flex gap-2">
            <button type="button" onClick={allow} className="rounded-md border border-ink bg-ink px-2.5 py-1 text-xs font-medium text-panel">
              Allow
            </button>
            <button type="button" onClick={decline} className="rounded-md border border-ink/25 px-2.5 py-1 text-xs font-medium text-ink">
              Not now
            </button>
          </div>
        </div>
      )}

      {open && (
        <div role="menu" aria-label="Tutors" className="animate-pop absolute top-full left-0 z-50 mt-2 max-h-[75vh] w-80 origin-top-left overflow-y-auto rounded-2xl border border-ink bg-panel shadow-hard">
          <div className="border-b border-line px-1.5 py-1.5">
            <div className="flex items-center justify-between px-1.5 py-1">
              <p className="font-mono text-[11px] tracking-widest text-muted uppercase">Cloud LLM</p>
              <Link
                href="/settings#api-key"
                onClick={() => setOpen(false)}
                className="text-[11px] text-muted underline underline-offset-2 hover:text-ink"
              >
                Switch LLM
              </Link>
            </div>
            <button type="button" role="menuitem" onClick={() => choose("groq")} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-sm hover:bg-paper">
              <span className="min-w-0 flex-1">
                <span className="block truncate">{cloudProvider === "groq" ? "Confu (Groq)" : `Confu (${cloudName})`}</span>
                {cloudProvider !== "groq" && (
                  <span className="block truncate font-mono text-[11px] text-muted">
                    {cloudModel ?? LLM_PROVIDERS[cloudProvider].defaultModels.chat}
                  </span>
                )}
              </span>
              <Mark on={link.id === "groq"} />
            </button>
            {link.id === "groq" && cloudProvider !== "groq" && LLM_PROVIDERS[cloudProvider].suggestedModels.length > 0 && (
              <div className="mt-1 space-y-1 border-t border-line/70 px-1 pt-1.5">
                {LLM_PROVIDERS[cloudProvider].suggestedModels.map((m) => {
                  const active = (cloudModel ?? LLM_PROVIDERS[cloudProvider].defaultModels.chat) === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      disabled={savingCloudModel}
                      onClick={() => pickCloudModel(m.id)}
                      className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs hover:bg-paper disabled:opacity-50 ${active ? "text-ink" : "text-muted"}`}
                    >
                      <Mark on={active} />
                      <span className="min-w-0 flex-1 truncate">{m.name}</span>
                    </button>
                  );
                })}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (customCloudModel.trim()) pickCloudModel(customCloudModel.trim());
                  }}
                  className="flex gap-1 pt-1"
                >
                  <input
                    type="text"
                    value={customCloudModel}
                    onChange={(e) => setCustomCloudModel(e.target.value)}
                    placeholder="Custom model ID…"
                    className="min-w-0 flex-1 rounded border border-line bg-paper px-2 py-1 font-mono text-[11px] outline-none focus:border-ink"
                  />
                  <button
                    type="submit"
                    disabled={savingCloudModel || !customCloudModel.trim()}
                    className="rounded border border-ink/25 px-2 py-1 text-[11px] font-medium hover:border-ink disabled:opacity-40"
                  >
                    Set
                  </button>
                </form>
              </div>
            )}
          </div>

          <div className="py-1">
            <div className="flex items-center justify-between px-3 py-1">
              <p className="font-mono text-[11px] tracking-widest text-muted uppercase">Local harnesses</p>
              {!computer.mobile && (
                <span className="text-[10px] text-muted">{canBridgeInstall ? "1-click install" : "Direct download"}</span>
              )}
            </div>
            {HARNESSES.map((h) => {
              const row = health?.harnesses.find((r) => r.id === h.id);
              const isInstalled = Boolean(row?.installed);
              const isInstalling = installing === h.id;
              const status = statusOf(h.id);
              const on = link.id === h.id;
              return (
                <div key={h.id} className="flex items-center gap-1 px-1.5 py-0.5">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => choose(h.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-sm transition hover:bg-paper"
                  >
                    <span className="min-w-0 flex-1 truncate">{h.name}</span>
                    <span className={`shrink-0 font-mono text-[11px] ${isInstalled ? "text-ink" : "text-muted"}`}>{status}</span>
                    <Mark on={on} />
                  </button>
                  {!computer.mobile && !isInstalled && (
                    <button
                      type="button"
                      disabled={Boolean(installing)}
                      onClick={(e) => {
                        e.stopPropagation();
                        void installProvider(h.id);
                      }}
                      title={
                        canBridgeInstall
                          ? `Download and install ${h.name} via the Confu bridge`
                          : `Download ${h.name} installer for ${osLabel(computer.os)}`
                      }
                      aria-label={canBridgeInstall ? `Install ${h.name}` : `Download ${h.name}`}
                      className="flex h-7 shrink-0 items-center gap-1 rounded-md border border-ink/25 bg-panel px-2 text-[11px] font-medium text-ink transition hover:border-ink hover:bg-paper disabled:pointer-events-none disabled:opacity-40"
                    >
                      {isInstalling ? (
                        <SpinnerIcon />
                      ) : (
                        <DownloadIcon />
                      )}
                      <span>{isInstalling ? "Installing" : canBridgeInstall ? "Install" : "Download"}</span>
                    </button>
                  )}
                </div>
              );
            })}
            {installing && (
              <div className="mx-2.5 mt-1.5 rounded-lg border border-ink/20 bg-paper px-2.5 py-2 text-[11px]">
                <div className="flex items-center gap-1.5 font-medium text-ink">
                  <SpinnerIcon />
                  <span>Installing {harnessById(installing)?.name}…</span>
                </div>
                {installLog && <p className="mt-1 truncate font-mono text-[10px] text-muted" title={installLog}>{installLog}</p>}
              </div>
            )}
            {installError && !installing && (
              <div className="mx-2.5 mt-1.5 rounded-lg border border-danger/40 bg-paper px-2.5 py-2 text-[11px]">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-danger">{installError.message}</p>
                  <button type="button" onClick={() => setInstallError(null)} aria-label="Dismiss error" className="text-muted hover:text-ink">
                    ✕
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => downloadProvider(installError.id)}
                  className="mt-1.5 inline-flex items-center gap-1 rounded-md border border-ink/25 bg-panel px-2 py-0.5 text-[11px] font-medium text-ink hover:border-ink"
                >
                  <DownloadIcon />
                  Download installer script instead
                </button>
              </div>
            )}
            {installedSignIn && !installing && (
              <div className="mx-2.5 mt-1.5 space-y-1.5 rounded-lg border border-ink/30 bg-brand-faint px-2.5 py-2 text-[11px] text-ink">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-medium">{harnessById(installedSignIn)?.name} installed! Sign in once in a terminal:</p>
                  <button type="button" onClick={() => setInstalledSignIn(null)} aria-label="Dismiss notice" className="text-muted hover:text-ink">
                    ✕
                  </button>
                </div>
                <Command
                  text={harnessById(installedSignIn)?.signIn ?? ""}
                  copied={copied === `signin-${installedSignIn}`}
                  onCopy={() => void copy(harnessById(installedSignIn)?.signIn ?? "", `signin-${installedSignIn}`)}
                />
              </div>
            )}
          </div>

          {selected && (health?.harnesses.find((row) => row.id === link.id)?.models.length ?? 0) > 0 && (
            <div className="border-t border-line px-1.5 py-1.5">
              <p className="px-1.5 py-1 font-mono text-xs tracking-widest text-muted uppercase">Model</p>
              {health?.harnesses
                .find((row) => row.id === link.id)
                ?.models.map((model) => (
                  <button
                    key={model.id}
                    type="button"
                    role="menuitem"
                    onClick={() => pickModel(model)}
                    className={`flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-xs hover:bg-paper ${link.model === model.id ? "text-ink" : "text-muted"}`}
                  >
                    <Mark on={link.model === model.id} />
                    <span className="min-w-0 flex-1 truncate">{model.name}</span>
                  </button>
                ))}
            </div>
          )}

          <div className="space-y-2 border-t border-line px-3 py-2.5 text-xs leading-relaxed text-muted">
            {computer.mobile && <p>Open Confu on a Mac, Windows, or Linux computer. A phone can&apos;t run these.</p>}
            {!computer.mobile && (selected || consent === "yes") && !link.connected && !health && (
              <>
                <p>
                  {selected ? "" : "No tutors found on this computer yet. "}Set up the bridge once on this {osLabel(computer.os)}. It needs{" "}
                  <a className="underline underline-offset-2" href="https://nodejs.org" target="_blank" rel="noreferrer">
                    Node.js
                  </a>
                  . Say yes when it asks to start at login, and Confu finds it by itself from then on.
                </p>
                <Command text={bridgeCommand(computer.os, origin)} copied={copied === "bridge"} onCopy={() => void copy(bridgeCommand(computer.os, origin), "bridge")} />
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={bridgeDownloadUrl(origin)}
                    download="confu-bridge.mjs"
                    className="inline-flex items-center gap-1 rounded-md border border-ink/25 bg-panel px-2 py-1 text-[11px] font-medium text-ink transition hover:border-ink hover:bg-paper"
                  >
                    <DownloadIcon />
                    Download bridge
                  </a>
                  {selected && (
                    <button
                      type="button"
                      onClick={() => downloadProvider(selected.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-ink/25 bg-panel px-2 py-1 text-[11px] font-medium text-ink transition hover:border-ink hover:bg-paper"
                    >
                      <DownloadIcon />
                      Download {selected.name}
                    </button>
                  )}
                </div>
                {down && <p>The browser blocked it, or it isn&apos;t running. Allow loopback access if asked.</p>}
              </>
            )}
            {!computer.mobile && bridgeNeedsUpdate && (
              <div className="flex items-center justify-between gap-2 rounded-md border border-line bg-paper px-2 py-1.5 text-[11px]">
                <span>Update bridge to v4 for 1-click installs.</span>
                <a
                  href={bridgeDownloadUrl(origin)}
                  download="confu-bridge.mjs"
                  className="inline-flex shrink-0 items-center gap-1 font-medium text-ink underline underline-offset-2"
                >
                  <DownloadIcon />
                  Download
                </a>
              </div>
            )}
            {!computer.mobile && selected && health && !link.installed && (
              <>
                <p>
                  {selected.name} isn&apos;t installed. Install it directly, or run the command below and then{" "}
                  <code className="font-mono">{selected.signIn}</code> once to sign in.
                  {selected.id === "openrouter" ? " (Or set OPENROUTER_API_KEY in the bridge environment.)" : ""}
                </p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {canBridgeInstall && (
                    <button
                      type="button"
                      disabled={Boolean(installing)}
                      onClick={() => void installProvider(selected.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-ink bg-ink px-2.5 py-1 text-[11px] font-medium text-on-ink transition hover:opacity-85 disabled:opacity-40"
                    >
                      {installing === selected.id ? <SpinnerIcon /> : <DownloadIcon />}
                      {installing === selected.id ? `Installing ${selected.name}…` : `Install ${selected.name}`}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => downloadProvider(selected.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-ink/25 bg-panel px-2 py-1 text-[11px] font-medium text-ink transition hover:border-ink hover:bg-paper"
                  >
                    <DownloadIcon />
                    Download script
                  </button>
                  <a
                    href={selected.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="ml-auto text-[11px] underline underline-offset-2 hover:text-ink"
                  >
                    Official page ↗
                  </a>
                </div>
                <Command
                  text={installCommand(selected.id, computer.os)}
                  copied={copied === "install"}
                  onCopy={() => void copy(installCommand(selected.id, computer.os), "install")}
                />
              </>
            )}
            {selected && link.connected && (
              <p className="text-ink">
                {selected.name}
                {link.modelName ? ` · ${link.modelName}` : ""} is teaching · native web access on.
              </p>
            )}
            {!computer.mobile && (
              <button
                type="button"
                onClick={() => {
                  if (consent === "yes") decline();
                  else allow();
                }}
                className="underline underline-offset-2 hover:text-ink"
              >
                {consent === "yes" ? "Stop looking for tutors on this computer" : "Look for tutors on this computer"}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function noSubscribe() {
  return () => {};
}

function Mark({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${on ? "bg-ink" : "bg-transparent"}`} />
  );
}

function Command({ text, copied, onCopy }: { text: string; copied: boolean; onCopy: () => void }) {
  return (
    <div className="flex items-start gap-2">
      <code className="min-w-0 flex-1 overflow-x-auto rounded-md border border-ink/20 bg-paper px-2 py-1 font-mono text-xs leading-snug text-ink">{text}</code>
      <button type="button" onClick={onCopy} className="shrink-0 rounded-md border border-ink/25 px-2 py-1 text-xs font-medium text-ink">
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

function DownloadIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3v12" />
      <path d="m7 10 5 5 5-5" />
      <path d="M5 21h14" />
    </svg>
  );
}

function SpinnerIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden className="animate-spin">
      <path d="M21 12a9 9 0 1 1-6.219-8.56" />
    </svg>
  );
}
