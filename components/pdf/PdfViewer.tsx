"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import { COLOR_ORDER, colorOf, HIGHLIGHT_COLORS, type HighlightColor } from "@/lib/highlights";
import { resolveOutline } from "@/lib/pdf/extract";
import { LENS, type Lens } from "@/lib/discipline";
import { isDrawnMask, occlusionDeck, readingOrder } from "@/lib/pdf/occlusion";
import { toast } from "@/components/dialogs";
import { buildPaperIndex, renderPdfCrop, tagPaperRefsHtml, type PaperCallout, type PaperFootnote, type PaperIndex, type PaperRef, type PaperVisual, type PdfDocProxy } from "@/lib/pdf/paper-index";
import type { PaperMeta } from "@/lib/pdf/add-paper";
import { useReadingTime } from "@/lib/reading-time";
import { FocusSound } from "./FocusSound";
import { FocusTimer } from "./FocusTimer";
import { PaperJumpPalette } from "./PaperJumpPalette";
import { PaperMinimap } from "./PaperMinimap";
import { PaperXRayPeek, type XRayAnchor } from "./PaperXRayPeek";
import { ReadAloudBar, useReadAloud } from "./ReadAloud";
import { ReadingMap } from "./ReadingMap";
import { StickyPins, type StickyPin } from "./StickyPins";
import { OnceTip } from "@/components/onboarding/Tips";
import type { ExamSheet } from "@/lib/exam";
import type { PaperStatus, PaperXRay } from "@/lib/paper";
import { placePopover } from "@/lib/popover-place";
import { createClient } from "@/lib/supabase/client";
import { track } from "@/lib/telemetry";
import { setReaderPref, singleKeysOn, useReaderTheme, type ReaderTheme } from "@/lib/prefs";
import type { Highlight, OutlineItem, Rect, TutorAction } from "@/lib/types";

// Must be set in the same module that renders <Document>/<Page>.
pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

// Opening big PDFs fast. Supabase serves byte ranges, but its CORS doesn't
// expose Accept-Ranges, so pdf.js can't tell and downloads the whole file
// before showing anything (a 40 MB textbook took ~10 s). Here the ranges are
// fetched for it: the start of the file first, then whatever pdf.js asks for,
// in chunks big enough that a slow round trip isn't paid too often. If the
// server doesn't do ranges, the plain URL is used as before.
const FIRST_CHUNK = 512 * 1024;
const PDF_OPTIONS = { rangeChunkSize: 512 * 1024 };
type PdfSource = string | { range: InstanceType<typeof pdfjs.PDFDataRangeTransport> };

// Large text, remembered on this device. The server render stays off so the
// page doesn't jump, then this tab's saved choice applies.
const LARGE_KEY = "confu:read-large";
const largeListeners = new Set<() => void>();
function readLarge() {
  try {
    return localStorage.getItem(LARGE_KEY) === "1";
  } catch {
    return false;
  }
}
function subscribeLarge(cb: () => void) {
  largeListeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    largeListeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}
function writeLarge(on: boolean) {
  try {
    localStorage.setItem(LARGE_KEY, on ? "1" : "0");
  } catch {}
  largeListeners.forEach((cb) => cb());
}

async function rangedSource(url: string): Promise<PdfSource> {
  try {
    // Fire HEAD (for total Content-Length even when CORS hides Content-Range)
    // and the first 512 KB range chunk IN PARALLEL — 1 round-trip instead of 2.
    const [head, first] = await Promise.all([
      fetch(url, { method: "HEAD" }),
      fetch(url, { headers: { Range: `bytes=0-${FIRST_CHUNK - 1}` } }),
    ]);
    if (first.status !== 206) return url;
    const rangeMatch = /\/(\d+)$/.exec(first.headers.get("content-range") ?? "");
    const length = rangeMatch ? Number(rangeMatch[1]) : head.ok ? Number(head.headers.get("content-length")) : 0;
    if (!length) return url;
    const transport = new pdfjs.PDFDataRangeTransport(length, new Uint8Array(await first.arrayBuffer()));
    transport.requestDataRange = (begin: number, end: number) => {
      void fetch(url, { headers: { Range: `bytes=${begin}-${end - 1}` } })
        .then((r) => r.arrayBuffer())
        .then((buf) => transport.onDataRange(begin, new Uint8Array(buf)))
        .catch(() => {});
    };
    return { range: transport };
  } catch {
    return url;
  }
}

function usePdfSource(url: string): PdfSource | null {
  const [source, setSource] = useState<{ url: string; source: PdfSource } | null>(null);
  useEffect(() => {
    let live = true;
    void rangedSource(url).then((s) => live && setSource({ url, source: s }));
    return () => {
      live = false;
    };
  }, [url]);
  return source?.url === url ? source.source : null;
}

export type TextSelection = { text: string; page: number; rects: Rect[] };
export type RegionCapture = { page: number; rect: Rect; image: string };

type Props = {
  url: string;
  // Lets search use the page text already stored for this PDF (instant, and
  // covers scanned pages read by OCR). Without it, search reads the PDF itself.
  documentId?: string;
  initialPage: number;
  goTo: { page: number; n: number } | null;
  highlights: Highlight[];
  busy: boolean;
  focusMode: boolean;
  onToggleFocus: () => void;
  onPageChange: (page: number) => void;
  onLoaded?: () => void; // the PDF is open (its first page measured)
  // Paper X-Ray: live inline ref/equation/figure peeks, sticky pins, and research selection actions.
  isPaper?: boolean;
  lens?: Lens; // what the selection menu calls its two sharpest questions
  xray?: PaperXRay | null;
  // Exam prep: exam-native selection lenses, cram-sheet jump palette, and zero-AI PDF Recall Mask.
  isExam?: boolean;
  examSheet?: ExamSheet | null;
  docLabel?: string;
  // All PDFs in this session so Ctrl+F / Ctrl+Shift+F can search across every file (zero AI).
  sessionDocs?: { id: string; label: string; title: string }[];
  paperStatus?: PaperStatus;
  onMarkRead?: () => void;
  onPaperIndex?: (index: PaperIndex, renderCrop: (page: number, rect: Rect) => Promise<string | null>) => void;
  // Session-wide sticky pins: survive switching tabs (e.g. pin formula table from Lecture 3 while solving Past Exam 2024).
  stickyPins?: StickyPin[];
  onAddStickyPin?: (pin: StickyPin) => void;
  onRemoveStickyPin?: (id: string) => void;
  onClearStickyPins?: () => void;
  onJumpDoc?: (page: number, docId?: string) => void;
  startMasked?: boolean; // open with the recall mask on (the public demo)
  onSaveMaskRegion?: (page: number, rect: Rect) => void;
  onAddPaper?: (paper: PaperMeta) => Promise<void>;
  onAskPaperPrompt?: (message: string, action?: TutorAction, page?: number) => void;
  onTextAction: (action: TutorAction, selection: TextSelection, message?: string) => void;
  onSaveHighlight: (selection: TextSelection, color: HighlightColor, note?: string) => void;
  onPin?: (selection: TextSelection) => void;
  onUpdateHighlight?: (h: Highlight, patch: { color?: HighlightColor; note?: string | null }) => void;
  onDeleteHighlight?: (h: Highlight) => void;
  onRegion: (capture: RegionCapture, message?: string) => void;
};

type Popover =
  | { kind: "text"; selection: TextSelection; x: number; y: number; top: number }
  | { kind: "region"; capture: RegionCapture; x: number; y: number; top: number };

type Draft = { page: number; x0: number; y0: number; x1: number; y1: number };

type PDFDocument = Parameters<typeof resolveOutline>[0];
type Hit = { page: number; count: number; before: string; match: string; after: string; docId?: string; docLabel?: string; docTitle?: string };
type Search = { q: string; hits: Hit[]; loading: boolean; index: number };

const THEMES: ReaderTheme[] = ["light", "sepia", "night"];
const THEME_NAME: Record<ReaderTheme, string> = { light: "Light", sepia: "Sepia", night: "Night" };

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Reflow raw PDF text into readable paragraphs for Clean Reader (`Aa`):
// joins hyphenated line-wraps and mid-sentence breaks while preserving
// paragraph boundaries and standalone headings.
function reflowPdfParagraphs(raw: string): string[] {
  const cleaned = raw.replace(/\r\n/g, "\n").replace(/([a-z])-\n([a-z])/g, "$1$2");
  const lines = cleaned.split("\n").map((l) => l.trim());
  const paras: string[] = [];
  let buf: string[] = [];
  const flush = () => {
    if (!buf.length) return;
    paras.push(buf.join(" ").replace(/\s{2,}/g, " ").trim());
    buf = [];
  };
  for (const line of lines) {
    if (!line) {
      flush();
      continue;
    }
    const looksLikeHeading = line.length <= 72 && /^(?:\d+(?:\.\d+)?\.?\s+[A-Z]|Abstract$|Introduction$|Conclusion|References$)/i.test(line);
    if (looksLikeHeading) {
      flush();
      paras.push(line);
      continue;
    }
    buf.push(line);
    if (/[.?!:]$/.test(line) && line.length < 52) flush();
  }
  flush();
  return paras.filter(Boolean);
}

// A page's matches: how many, and a snippet around the first one.
function hitIn(page: number, text: string, needle: string): Hit | null {
  const lower = text.toLowerCase();
  const first = lower.indexOf(needle);
  if (first < 0) return null;
  let count = 0;
  for (let j = first; j !== -1; j = lower.indexOf(needle, j + needle.length)) count++;
  const flat = (s: string) => s.replace(/\s+/g, " ");
  return {
    page,
    count,
    before: flat(text.slice(Math.max(0, first - 50), first)).trimStart(),
    match: text.slice(first, first + needle.length),
    after: flat(text.slice(first + needle.length, first + needle.length + 70)).trimEnd(),
  };
}

const MAX_PAGE_WIDTH = 820;
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const MAX_CAPTURE_SIDE = 2000;

// Merge the many small per-span rects of a text selection into line boxes.
function mergeRects(rects: Rect[]): Rect[] {
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const out: Rect[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.y - r.y) < Math.min(last.h, r.h) * 0.5 && r.x <= last.x + last.w + 0.015) {
      const right = Math.max(last.x + last.w, r.x + r.w);
      const bottom = Math.max(last.y + last.h, r.y + r.h);
      last.x = Math.min(last.x, r.x);
      last.y = Math.min(last.y, r.y);
      last.w = right - last.x;
      last.h = bottom - last.y;
    } else {
      out.push({ ...r });
    }
  }
  return out;
}

function normalise(d: Draft): Rect {
  return { x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0) };
}

function cropCanvas(pageEl: HTMLElement, rect: Rect): string | null {
  const canvas = pageEl.querySelector("canvas");
  if (!canvas) return null;
  const sx = rect.x * canvas.width;
  const sy = rect.y * canvas.height;
  const sw = rect.w * canvas.width;
  const sh = rect.h * canvas.height;
  const scale = Math.min(1, MAX_CAPTURE_SIDE / Math.max(sw, sh));
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(sw * scale));
  out.height = Math.max(1, Math.round(sh * scale));
  const ctx = out.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
  return out.toDataURL("image/jpeg", 0.92);
}

const PdfViewer = memo(function PdfViewer(props: Props) {
  const {
    url,
    documentId,
    docLabel,
    sessionDocs,
    initialPage,
    goTo,
    highlights,
    busy,
    focusMode,
    onToggleFocus,
    onPageChange,
    isPaper = false,
    lens = "stem",
    xray = null,
    isExam = false,
    examSheet = null,
    paperStatus,
    onMarkRead,
    onPaperIndex,
    stickyPins: externalPins,
    onAddStickyPin,
    onRemoveStickyPin,
    onClearStickyPins,
    onJumpDoc,
    startMasked = false,
    onSaveMaskRegion,
    onAddPaper,
    onAskPaperPrompt,
  } = props;
  const source = usePdfSource(url);
  const scrollRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const slotRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [numPages, setNumPages] = useState(0);
  const [aspects, setAspects] = useState<Record<number, number>>({});
  const [baseAspect, setBaseAspect] = useState(1.414);
  const [fitWidth, setFitWidth] = useState(800);
  const [zoom, setZoom] = useState(1);
  // The page in view. Pages near it are rendered; the rest are placeholders.
  const [current, setCurrent] = useState(initialPage);
  const [pageInput, setPageInput] = useState(String(initialPage));
  const [regionMode, setRegionMode] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [popover, setPopover] = useState<Popover | null>(null);
  const [askText, setAskText] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const pendingJump = useRef<number | null>(initialPage);
  const dpr = typeof window === "undefined" ? 2 : Math.min(3, Math.max(2, window.devicePixelRatio || 1));
  const pdfRef = useRef<PDFDocument | null>(null);
  // Paper X-Ray: client-side index of figures, tables, equations, callouts & refs.
  const [paperIndex, setPaperIndex] = useState<PaperIndex | null>(null);
  const [xrayAnchor, setXrayAnchor] = useState<XRayAnchor | null>(null);
  const overlayOpenRef = useRef({ popover: false, xray: false });
  useEffect(() => {
    overlayOpenRef.current = { popover: Boolean(popover), xray: Boolean(xrayAnchor) };
  }, [popover, xrayAnchor]);
  const xrayOpenTimer = useRef<number | null>(null);
  const xrayCloseTimer = useRef<number | null>(null);
  const [localPins, setLocalPins] = useState<StickyPin[]>([]);
  const stickyPins = externalPins ?? localPins;
  const [jumpBackStack, setJumpBackStack] = useState<number[]>([]);
  const [jumpPaletteOpen, setJumpPaletteOpen] = useState(false);
  // Zero-AI PDF Recall Mask: turns your own highlights into opaque hover/tap-to-reveal occlusion cards,
  // plus drawMaskMode lets you drag instant blackout boxes over past-paper solutions or diagram labels.
  const [recallMask, setRecallMask] = useState(startMasked);
  const [drawMaskMode, setDrawMaskMode] = useState(false);
  const [unmaskedIds, setUnmaskedIds] = useState<Set<string>>(() => new Set());
  const [peekMaskId, setPeekMaskId] = useState<string | null>(null);
  const [stepId, setStepId] = useState<string | null>(null); // the box being asked
  const [exporting, setExporting] = useState(false);
  const [colFocus, setColFocus] = useState<"full" | "left" | "right">("full");
  const [cleanSize, setCleanSize] = useState(19);
  const onPaperIndexRef = useRef(onPaperIndex);
  useEffect(() => {
    onPaperIndexRef.current = onPaperIndex;
  }, [onPaperIndex]);
  const indexAbortRef = useRef<AbortController | null>(null);
  useEffect(() => () => indexAbortRef.current?.abort(), []);
  useEffect(
    () => () => {
      if (xrayOpenTimer.current) window.clearTimeout(xrayOpenTimer.current);
      if (xrayCloseTimer.current) window.clearTimeout(xrayCloseTimer.current);
    },
    [],
  );

  const addStickyPin = useCallback(
    (pin: StickyPin) => {
      const enriched: StickyPin = {
        ...pin,
        docId: pin.docId ?? documentId,
        docLabel: pin.docLabel ?? docLabel,
      };
      if (onAddStickyPin) onAddStickyPin(enriched);
      else setLocalPins((list) => [enriched, ...list.filter((p) => p.id !== enriched.id)].slice(0, 5));
    },
    [docLabel, documentId, onAddStickyPin],
  );
  const removeStickyPin = useCallback(
    (id: string) => {
      if (onRemoveStickyPin) onRemoveStickyPin(id);
      else setLocalPins((list) => list.filter((p) => p.id !== id));
    },
    [onRemoveStickyPin],
  );
  const clearStickyPins = useCallback(() => {
    if (onClearStickyPins) onClearStickyPins();
    else setLocalPins([]);
  }, [onClearStickyPins]);
  const pinnedIds = useMemo(() => new Set(stickyPins.map((p) => p.id)), [stickyPins]);
  const renderCrop = useCallback(
    (p: number, rect: Rect) => (pdfRef.current ? renderPdfCrop(pdfRef.current as unknown as PdfDocProxy, p, rect) : Promise.resolve(null)),
    [],
  );
  // Large text: the current page as type, for a phone or a tired pair of eyes.
  const largeText = useSyncExternalStore(subscribeLarge, readLarge, () => false);
  const pageRef = useRef(initialPage);
  const [pageCopy, setPageCopy] = useState<{ n: number; text: string } | null>(null);
  function toggleLarge() {
    writeLarge(!largeText);
    track("reader.large_text", { on: !largeText });
  }

  // Reading theme, remembered on this device. Until one is chosen the page
  // follows the app: night in dark mode, so a dark screen has no white slab.
  // Settings → Appearance can put it back to following the app.
  const theme = useReaderTheme();
  function cycleTheme() {
    const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
    setReaderPref(next);
    track("reader.theme", { theme: next });
  }

  // Side panels: search (Ctrl/Cmd+F) and the PDF's table of contents.
  const [panel, setPanel] = useState<"search" | "contents" | "map" | null>(null);
  const [noteText, setNoteText] = useState<string | null>(null);
  const [outline, setOutline] = useState<OutlineItem[] | null>(null);
  const [query, setQuery] = useState("");
  const [searchScope, setSearchScope] = useState<"doc" | "all">("doc");
  const [search, setSearch] = useState<Search | null>(null);
  const latestQuery = useRef("");
  const searchInput = useRef<HTMLInputElement>(null);

  const openSearch = useCallback((scope?: "doc" | "all") => {
    if (scope) setSearchScope(scope);
    setPanel("search");
    requestAnimationFrame(() => searchInput.current?.select());
  }, []);
  const togglePanel = (p: "search" | "contents" | "map") => {
    if (panel === p) return setPanel(null);
    if (p === "search") openSearch();
    else {
      setPanel(p);
      track(p === "map" ? "reader.reading_map" : "reader.contents");
    }
  };

  const pageWidth = Math.round(fitWidth * zoom);
  const highlightsByPage = useMemo(() => {
    const map = new Map<number, Highlight[]>();
    for (const h of highlights) map.set(h.page_number, [...(map.get(h.page_number) ?? []), h]);
    return map;
  }, [highlights]);

  // 100% is a comfortable reading width (like a printed page on screen), not
  // the full width of the panel, which in full screen made pages huge.
  // While the panel resizes (entering full screen, dragging the divider) the
  // scroll position is meaningless until the pages re-lay out, so page
  // tracking pauses and the reading position is restored afterwards.
  const resizing = useRef(false);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const next = Math.round(Math.max(240, Math.min(MAX_PAGE_WIDTH, entry.contentRect.width - 48)));
      setFitWidth((prev) => {
        if (prev !== next) resizing.current = true;
        return next;
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Which pages to render is derived from the current page rather than
  // tracked by an observer. When Next.js hides this route and shows it again
  // (Activity), react-pdf reloads the document; a derived window can't go
  // stale across that reload, which previously left every page blank.
  const isNear = (n: number) => n >= current - 2 && n <= current + 3;

  const scrollToPage = useCallback((n: number, smooth = false) => {
    const el = slotRefs.current[n - 1];
    const root = scrollRef.current;
    if (!el || !root) return;
    root.scrollTo({ top: el.offsetTop - 12, behavior: smooth ? "smooth" : "auto" });
  }, []);

  // Large text has no page boxes to scroll, so the page number is state.
  // `recordBack`: remember where the reader jumped from so "← Back to p. X" appears.
  const goPage = useCallback(
    (n: number, smooth = false, recordBack = false) => {
      const page = numPages ? Math.min(Math.max(1, n), numPages) : Math.max(1, n);
      if (recordBack && Math.abs(page - pageRef.current) > 1) {
        const from = pageRef.current;
        setJumpBackStack((s) => (s[s.length - 1] === from ? s : [...s.slice(-9), from]));
      }
      if (!largeText) {
        scrollToPage(page, smooth);
        return;
      }
      setCurrent(page);
      setPageInput(String(page));
      if (page !== pageRef.current) {
        pageRef.current = page;
        onPageChange(page);
      }
      scrollRef.current?.scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
    },
    [largeText, numPages, onPageChange, scrollToPage],
  );

  const jumpBack = useCallback(() => {
    setJumpBackStack((s) => {
      if (!s.length) return s;
      const prev = s[s.length - 1];
      goPage(prev, true, false);
      return s.slice(0, -1);
    });
  }, [goPage]);

  /* ------------------------------------------- recall mask / occlusion */

  const canMask = isExam || highlights.length > 0 || Boolean(onSaveMaskRegion);
  const masks = useMemo(() => readingOrder(highlights), [highlights]);
  const setMask = useCallback(
    (on: boolean) => {
      setRecallMask(on);
      setUnmaskedIds(new Set());
      setStepId(null);
      if (!on) setDrawMaskMode(false);
      else if (highlights.length === 0 && onSaveMaskRegion) {
        setRegionMode(false);
        setDrawMaskMode(true);
      }
    },
    [highlights.length, onSaveMaskRegion],
  );

  const showMask = useCallback((h: Highlight) => {
    const slot = slotRefs.current[h.page_number - 1];
    const root = scrollRef.current;
    if (!slot || !root) return;
    const top = slot.offsetTop + h.rects[0].y * slot.offsetHeight;
    // Leave the page still when the box is already comfortably in view.
    if (top > root.scrollTop + 60 && top < root.scrollTop + root.clientHeight * 0.75) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    root.scrollTo({ top: Math.max(0, top - root.clientHeight * 0.35), behavior: still ? "auto" : "smooth" });
  }, []);

  // Forward: uncover the box being asked, then move to the next covered one.
  // Back: cover the one before again and return to it.
  const stepMask = useCallback(
    (dir: 1 | -1) => {
      if (!masks.length) return;
      setDrawMaskMode(false);
      const at = masks.findIndex((h) => h.id === stepId);
      if (dir === 1) {
        if (at >= 0 && !unmaskedIds.has(masks[at].id)) {
          setUnmaskedIds((prev) => new Set(prev).add(masks[at].id));
          return;
        }
        // Starting out, begin at the page being read rather than at page 1.
        const from = at >= 0 ? at + 1 : Math.max(0, masks.findIndex((h) => h.page_number >= pageRef.current));
        const next = [...masks.slice(from), ...masks.slice(0, from)].find((h) => !unmaskedIds.has(h.id));
        setStepId(next?.id ?? null);
        if (next) showMask(next);
        return;
      }
      const prev = masks[at > 0 ? at - 1 : masks.length - 1];
      setUnmaskedIds((ids) => {
        const next = new Set(ids);
        next.delete(prev.id);
        return next;
      });
      setStepId(prev.id);
      showMask(prev);
    },
    [masks, showMask, stepId, unmaskedIds],
  );

  // A jump from outside (a citation, a topic) while large text is on.
  const [appliedJump, setAppliedJump] = useState<number | null>(null);
  if (largeText && goTo && goTo.n !== appliedJump) {
    const page = numPages ? Math.min(Math.max(1, goTo.page), numPages) : Math.max(1, goTo.page);
    setAppliedJump(goTo.n);
    setCurrent(page);
    setPageInput(String(page));
  }

  // External jump requests (plan topics, citations, highlights, Paper X-Ray).
  useEffect(() => {
    if (!goTo || largeText) return;
    if (numPages) {
      const target = Math.min(Math.max(1, goTo.page), numPages);
      if (Math.abs(target - pageRef.current) > 1) {
        const from = pageRef.current;
        setJumpBackStack((s) => (s[s.length - 1] === from ? s : [...s.slice(-9), from]));
      }
      scrollToPage(target, true);
    } else pendingJump.current = goTo.page;
  }, [goTo, largeText, numPages, scrollToPage]);

  useEffect(() => {
    if (!largeText || current === pageRef.current) return;
    pageRef.current = current;
    onPageChange(current);
  }, [largeText, current, onPageChange]);

  // Time per page for "Where it got hard".
  useReadingTime(documentId, current);

  // Read aloud: the page's text from the PDF itself.
  const pageText = useCallback(async (n: number) => {
    const pdf = pdfRef.current;
    if (!pdf) return "";
    const content = await (await pdf.getPage(n)).getTextContent();
    return content.items.map((it) => ("str" in it ? it.str + (it.hasEOL ? " " : "") : "")).join("");
  }, []);

  async function exportMasks() {
    if (exporting) return;
    setExporting(true);
    try {
      const title = sessionDocs?.find((d) => d.id === documentId)?.title ?? docLabel ?? "PDF";
      const deck = await occlusionDeck({ title, highlights, index: paperIndex, crop: renderCrop, pageText });
      if (!deck) return toast("Draw a box over a label, or highlight a key phrase, to make a card.");
      const href = URL.createObjectURL(new Blob([deck.file], { type: "text/plain;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = href;
      a.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "pdf"}-occlusion-anki.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
      const parts = [deck.pictures && `${deck.pictures} picture`, deck.clozes && `${deck.clozes} cloze`].filter(Boolean).join(" and ");
      toast(`${parts} card${deck.pictures + deck.clozes === 1 ? "" : "s"} saved. In Anki: File → Import.`);
      track("export.occlusion", { pictures: deck.pictures, clozes: deck.clozes });
    } catch {
      toast("Couldn't make the cards. Try again.", "error");
    } finally {
      setExporting(false);
    }
  }
  const readAloud = useReadAloud({ pageText, numPages, onPage: (n) => goPage(n, true) });

  useEffect(() => {
    if (!largeText || !numPages) return;
    let cancel = false;
    void (async () => {
      const pdf = pdfRef.current;
      if (!pdf) return;
      const content = await (await pdf.getPage(current)).getTextContent();
      const text = content.items
        .map((it) => ("str" in it ? it.str + (it.hasEOL ? "\n" : "") : ""))
        .join("")
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      if (!cancel) setPageCopy({ n: current, text });
    })().catch(() => {
      if (!cancel) setPageCopy({ n: current, text: "" });
    });
    return () => {
      cancel = true;
    };
  }, [largeText, current, numPages]);

  // Zooming keeps the spot being read in place on screen: the point under
  // the pointer for Ctrl+scroll and pinch, the middle of the view for the
  // buttons. The anchor is taken just before the zoom changes and used once
  // the pages have re-laid out (below). zoomNow runs ahead of the state so
  // quick wheel events in a row each take a step.
  const zoomNow = useRef(1);
  const zoomAnchor = useRef<{ slot: number; fx: number; fy: number; cx: number; cy: number } | null>(null);
  const zoomTo = useCallback(
    (next: number, at?: { x: number; y: number }) => {
      if (next === zoomNow.current) return;
      zoomNow.current = next;
      const root = scrollRef.current;
      if (root && numPages) {
        const box = root.getBoundingClientRect();
        const inside = at !== undefined && at.x >= box.left && at.x <= box.right && at.y >= box.top && at.y <= box.bottom;
        const cx = at && inside ? at.x - box.left : root.clientWidth / 2;
        const cy = at && inside ? at.y - box.top : root.clientHeight / 2;
        const y = root.scrollTop + cy;
        let i = 0;
        for (let k = 0; k < numPages; k++) {
          const el = slotRefs.current[k];
          if (el && el.offsetTop <= y) i = k;
          else break;
        }
        const el = slotRefs.current[i];
        if (el) zoomAnchor.current = { slot: i, fx: (root.scrollLeft + cx - el.offsetLeft) / el.offsetWidth, fy: (y - el.offsetTop) / el.offsetHeight, cx, cy };
      }
      setZoom(next);
      if (next <= 1.15) setColFocus("full");
    },
    [numPages],
  );

  // 2-column paper focus: snap smoothly to the left column, right column, or full page.
  const focusColumn = useCallback(
    (mode: "full" | "left" | "right") => {
      setColFocus(mode);
      const root = scrollRef.current;
      const targetZoom = mode === "full" ? 1 : 1.75;
      const fx = mode === "left" ? 0.275 : mode === "right" ? 0.725 : 0.5;
      const slotIdx = Math.max(0, Math.min(numPages - 1, pageRef.current - 1));
      const el = slotRefs.current[slotIdx];
      if (!root || !el) {
        zoomTo(targetZoom);
        return;
      }
      if (zoomNow.current === targetZoom) {
        const left = Math.max(0, el.offsetLeft + fx * el.offsetWidth - root.clientWidth / 2);
        root.scrollTo({ left, behavior: "smooth" });
        return;
      }
      const cy = root.clientHeight / 2;
      const fy = Math.max(0, Math.min(1, (root.scrollTop + cy - el.offsetTop) / Math.max(1, el.offsetHeight)));
      zoomNow.current = targetZoom;
      zoomAnchor.current = { slot: slotIdx, fx, fy, cx: root.clientWidth / 2, cy };
      setZoom(targetZoom);
    },
    [numPages, zoomTo],
  );

  // Keep the reading position when zooming or resizing.
  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    zoomAnchor.current = null;
    const root = scrollRef.current;
    const el = anchor ? slotRefs.current[anchor.slot] : null;
    if (anchor && root && el) {
      root.scrollTop = el.offsetTop + anchor.fy * el.offsetHeight - anchor.cy;
      root.scrollLeft = el.offsetLeft + anchor.fx * el.offsetWidth - anchor.cx;
    } else if (numPages && !largeText) scrollToPage(pageRef.current);
    const id = requestAnimationFrame(() => requestAnimationFrame(() => (resizing.current = false)));
    return () => cancelAnimationFrame(id);
  }, [zoom, fitWidth, largeText, numPages, scrollToPage]);

  // Ctrl+scroll and trackpad pinch zoom the PDF, a step at a time like − and
  // +, instead of the whole page. A mouse wheel notch is one step; a pinch's
  // small deltas add up to one. Safari reports a pinch as gesture events.
  const wheelSum = useRef({ delta: 0, at: 0 });
  const pinchFrom = useRef(1);
  useEffect(() => {
    const el = viewerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * el.clientHeight : e.deltaY;
      const sum = wheelSum.current;
      // A pause or a change of direction starts over.
      if (e.timeStamp - sum.at > 250 || Math.sign(px) !== Math.sign(sum.delta)) sum.delta = 0;
      sum.at = e.timeStamp;
      sum.delta += px;
      if (Math.abs(sum.delta) < 40) return;
      sum.delta = 0;
      const i = ZOOMS.indexOf(zoomNow.current);
      zoomTo(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i + (px < 0 ? 1 : -1)))], { x: e.clientX, y: e.clientY });
    };
    type Gesture = Event & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      pinchFrom.current = zoomNow.current;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as Gesture;
      const want = pinchFrom.current * g.scale;
      const nearest = ZOOMS.reduce((best, z) => (Math.abs(Math.log(z / want)) < Math.abs(Math.log(best / want)) ? z : best));
      zoomTo(nearest, { x: g.clientX, y: g.clientY });
    };
    // Phones and tablets keep their own pinch zoom.
    const gestures = navigator.maxTouchPoints === 0;
    el.addEventListener("wheel", onWheel, { passive: false });
    if (gestures) {
      el.addEventListener("gesturestart", onGestureStart);
      el.addEventListener("gesturechange", onGestureChange);
    }
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
  }, [zoomTo]);

  const scrollRaf = useRef(0);
  useEffect(() => () => { if (scrollRaf.current) window.cancelAnimationFrame(scrollRaf.current); }, []);

  // rAF-throttled O(log N) binary-search page tracker — avoids layout thrashing
  // and unnecessary state updates on every scroll pixel (even on 300-page textbooks).
  const onScroll = useCallback(() => {
    if (overlayOpenRef.current.popover) setPopover(null);
    if (overlayOpenRef.current.xray) setXrayAnchor(null);
    if (largeText || scrollRaf.current) return;
    scrollRaf.current = window.requestAnimationFrame(() => {
      scrollRaf.current = 0;
      const root = scrollRef.current;
      // While the document reloads its pages are unmounted and the scroll resets
      // to the top; don't mistake that for the student scrolling to page 1.
      if (!root || !slotRefs.current[0]?.isConnected || resizing.current || numPages < 1) return;
      const line = root.scrollTop + root.clientHeight * 0.35;
      let lo = 0;
      let hi = numPages - 1;
      let best = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const el = slotRefs.current[mid];
        if (el && el.offsetTop <= line) {
          best = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }
      const inView = best + 1;
      if (inView !== pageRef.current) {
        pageRef.current = inView;
        setCurrent(inView);
        setPageInput(String(inView));
        onPageChange(inView);
      }
    });
  }, [largeText, numPages, onPageChange]);

  // Text selection → action popover.
  const onMouseUp = useCallback(() => {
    if (regionMode) return;
    requestAnimationFrame(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount) return;
      const text = sel.toString().replace(/\s+/g, " ").trim();
      if (text.length < 2) return;
      const range = sel.getRangeAt(0);
      const node = range.startContainer;
      const startEl = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
      const slot = startEl?.closest<HTMLElement>("[data-slot]");
      if (!slot) return;
      const box = slot.getBoundingClientRect();
      const rects = Array.from(range.getClientRects())
        .filter((r) => r.width > 1 && r.height > 1 && r.top >= box.top - 2 && r.bottom <= box.bottom + 2)
        .map((r) => ({
          x: (r.left - box.left) / box.width,
          y: (r.top - box.top) / box.height,
          w: r.width / box.width,
          h: r.height / box.height,
        }));
      const bounds = range.getBoundingClientRect();
      setAskText(null);
      setPopover({
        kind: "text",
        selection: { text: text.slice(0, 8000), page: Number(slot.dataset.slot), rects: mergeRects(rects) },
        x: bounds.left + bounds.width / 2,
        y: bounds.bottom,
        top: bounds.top,
      });
    });
  }, [regionMode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The browser's find can't see pages that aren't rendered yet, so
      // Ctrl/Cmd+F searches the whole PDF (and Ctrl/Cmd+Shift+F searches all files in the session).
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        openSearch(e.shiftKey && (sessionDocs?.length ?? 0) > 1 ? "all" : undefined);
        return;
      }
      // Alt+[ returns to the page you jumped from.
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === "[") {
        e.preventDefault();
        jumpBack();
        return;
      }
      if (e.key === "Escape") {
        setPopover(null);
        setXrayAnchor(null);
        setJumpPaletteOpen(false);
        setDraft(null);
        setRegionMode(false);
        setDrawMaskMode(false);
        setPanel(null);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey || !singleKeysOn()) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (e.key === "g") {
        e.preventDefault();
        setJumpPaletteOpen((v) => !v);
        return;
      }
      if (e.key === "c") {
        e.preventDefault();
        setDrawMaskMode(false);
        setRegionMode((v) => !v);
        setPopover(null);
        return;
      }
      if (e.key === "m" && canMask && !largeText) {
        e.preventDefault();
        setMask(!recallMask);
        return;
      }
      // While the mask is on: Space or n for the next box, Shift+Space or p to
      // go back. Space still presses a button that has keyboard focus.
      if (recallMask && !largeText && masks.length && (e.key === "n" || e.key === "p" || (e.key === " " && !el?.closest("button, a, summary")))) {
        e.preventDefault();
        stepMask(e.key === "p" || (e.key === " " && e.shiftKey) ? -1 : 1);
        return;
      }
      if (e.key === "j" || e.key === "k") {
        const root = scrollRef.current;
        if (!root) return;
        e.preventDefault();
        if (largeText) {
          goPage(pageRef.current + (e.key === "j" ? 1 : -1), true);
        } else {
          root.scrollBy({ top: (e.key === "j" ? 1 : -1) * Math.round(root.clientHeight * 0.55), behavior: "smooth" });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canMask, goPage, jumpBack, largeText, masks.length, openSearch, recallMask, sessionDocs, setMask, stepMask]);

  // Search: the stored page text when we have it (fast, includes OCR'd pages,
  // and supports searching across every PDF in the session), otherwise the
  // open PDF's own text layer, page by page.
  const findInDocument = useCallback(
    async (q: string, scope: "doc" | "all"): Promise<Hit[]> => {
      const needle = q.toLowerCase();
      if (scope === "all" && sessionDocs && sessionDocs.length > 1) {
        const pattern = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
        const byId = new Map(sessionDocs.map((d, idx) => [d.id, { ...d, order: d.id === documentId ? -1 : idx }]));
        const { data, error } = await createClient()
          .from("document_pages")
          .select("document_id, page_number, content")
          .in("document_id", sessionDocs.map((d) => d.id))
          .ilike("content", pattern)
          .order("page_number")
          .limit(500);
        if (!error && data) {
          const rows = (data as { document_id: string; page_number: number; content: string }[]).sort(
            (a, b) => (byId.get(a.document_id)?.order ?? 999) - (byId.get(b.document_id)?.order ?? 999) || a.page_number - b.page_number,
          );
          return rows.flatMap((r) => {
            const h = hitIn(r.page_number, r.content, needle);
            if (!h) return [];
            const meta = byId.get(r.document_id);
            return [{ ...h, docId: r.document_id, docLabel: meta?.label, docTitle: meta?.title }];
          });
        }
      }
      if (documentId) {
        const pattern = `%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
        const { data, error } = await createClient()
          .from("document_pages")
          .select("page_number, content")
          .eq("document_id", documentId)
          .ilike("content", pattern)
          .order("page_number")
          .limit(500);
        if (!error && data) {
          return (data as { page_number: number; content: string }[]).flatMap((r) => {
            const h = hitIn(r.page_number, r.content, needle);
            return h ? [{ ...h, docId: documentId, docLabel }] : [];
          });
        }
      }
      const pdf = pdfRef.current;
      if (!pdf) return [];
      const hits: Hit[] = [];
      for (let p = 1; p <= pdf.numPages && hits.length < 500; p++) {
        if (latestQuery.current !== `${scope}:${q}`) break; // a newer search started
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        const text = content.items.map((it) => ("str" in it ? it.str : "")).join(" ");
        const h = hitIn(p, text, needle);
        if (h) hits.push({ ...h, docId: documentId, docLabel });
      }
      return hits;
    },
    [docLabel, documentId, sessionDocs],
  );

  const searchTimer = useRef<number | null>(null);
  function runSearch(raw: string, scopeOverride?: "doc" | "all") {
    const scope = scopeOverride ?? searchScope;
    setQuery(raw);
    const q = raw.trim();
    latestQuery.current = `${scope}:${q}`;
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    if (q.length < 2) {
      setSearch(null);
      return;
    }
    setSearch((s) => ({ q, hits: s?.q === q && !scopeOverride ? s.hits : [], loading: true, index: 0 }));
    searchTimer.current = window.setTimeout(async () => {
      const hits = await findInDocument(q, scope);
      if (latestQuery.current !== `${scope}:${q}`) return;
      // Start from the first match at or after the page being read (in the open file).
      const from = hits.findIndex((h) => (!h.docId || h.docId === documentId) && h.page >= pageRef.current);
      const index = from === -1 ? 0 : from;
      setSearch({ q, hits, loading: false, index });
      if (hits.length) {
        const first = hits[index];
        if (!first.docId || first.docId === documentId) goPage(first.page, true);
      }
      track("reader.search", { results: hits.length, allFiles: scope === "all" });
    }, 220);
  }

  function changeSearchScope(next: "doc" | "all") {
    setSearchScope(next);
    if (query.trim().length >= 2) runSearch(query, next);
  }

  function goHit(dir: 1 | -1, to?: number) {
    if (!search?.hits.length) return;
    const index = to ?? (search.index + dir + search.hits.length) % search.hits.length;
    setSearch({ ...search, index });
    const hit = search.hits[index];
    if (hit.docId && hit.docId !== documentId && onJumpDoc) {
      onJumpDoc(hit.page, hit.docId);
    } else {
      goPage(hit.page, true, true);
    }
  }

  // Wrap search matches AND live inline paper references in the text layer.
  // Text from the PDF is escaped first: react-pdf inserts this string as HTML.
  const activeQuery = panel === "search" && search?.q ? search.q : "";
  const hasPaperRefs =
    Boolean(
      paperIndex &&
        (paperIndex.figures.size > 0 ||
          paperIndex.tables.size > 0 ||
          paperIndex.equations.size > 0 ||
          paperIndex.callouts.size > 0 ||
          paperIndex.refs.size > 0 ||
          paperIndex.footnotes.size > 0 ||
          paperIndex.authorRefs.size > 0),
    );
  const textRenderer = useMemo(() => {
    if (!activeQuery && !hasPaperRefs) return undefined;
    const re = activeQuery ? new RegExp(escapeRegExp(activeQuery), "gi") : null;
    return ({ str, pageNumber, itemIndex }: { str: string; pageNumber: number; itemIndex: number }) => {
      if (re) {
        let out = "";
        let last = 0;
        for (const m of str.matchAll(re)) {
          out += `${escapeHtml(str.slice(last, m.index))}<mark class="pdf-hit">${escapeHtml(m[0])}</mark>`;
          last = (m.index ?? 0) + m[0].length;
        }
        return out + escapeHtml(str.slice(last));
      }
      return paperIndex ? tagPaperRefsHtml(str, paperIndex, { page: pageNumber, item: itemIndex }) : escapeHtml(str);
    };
  }, [activeQuery, hasPaperRefs, paperIndex]);
  const activeHit = activeQuery && search?.hits.length ? search.hits[search.index] : null;
  const currentHitPage = activeHit && (!activeHit.docId || activeHit.docId === documentId) ? activeHit.page : null;
  const totalMatches = search?.hits.reduce((s, h) => s + h.count, 0) ?? 0;

  // Outline: use PDF bookmarks, falling back to Paper X-Ray detected headings.
  const effectiveOutline = useMemo(() => {
    if (outline && outline.length > 0) return outline;
    if (paperIndex && paperIndex.sections.length > 0) return paperIndex.sections;
    return outline;
  }, [outline, paperIndex]);

  // Contents: the section the reader is in is the last one starting at or before this page.
  const currentSection = useMemo(() => {
    if (!effectiveOutline) return -1;
    let idx = -1;
    effectiveOutline.forEach((o, i) => {
      if (o.page <= current) idx = i;
    });
    return idx;
  }, [effectiveOutline, current]);
  const currentSectionTitle = currentSection >= 0 ? effectiveOutline?.[currentSection]?.title ?? null : null;

  // Resolve a `[data-xray]` span from a pointer event (including LaTeX hyperref
  // links sitting above `.textLayer` in `.annotationLayer`!).
  const findXRayEl = useCallback((target: EventTarget | null): { el: HTMLElement; target: string; page: number } | null => {
    if (!hasPaperRefs || !(target instanceof Element)) return null;
    const direct = target.closest<HTMLElement>("[data-xray]");
    if (direct?.dataset.xray) {
      const slot = direct.closest<HTMLElement>("[data-slot]");
      return { el: direct, target: direct.dataset.xray, page: Number(slot?.dataset.slot) || pageRef.current };
    }
    // Check if pointer is over an internal annotation link overlapping a paper-ref token.
    const annLink = target.closest<HTMLElement>(".react-pdf__Page__annotations a");
    if (!annLink) return null;
    const slot = annLink.closest<HTMLElement>("[data-slot]");
    if (!slot) return null;
    const ab = annLink.getBoundingClientRect();
    for (const refEl of slot.querySelectorAll<HTMLElement>("[data-xray]")) {
      const rb = refEl.getBoundingClientRect();
      if (rb.right >= ab.left - 3 && rb.left <= ab.right + 3 && rb.bottom >= ab.top - 3 && rb.top <= ab.bottom + 3 && refEl.dataset.xray) {
        return { el: refEl, target: refEl.dataset.xray, page: Number(slot.dataset.slot) || pageRef.current };
      }
    }
    return null;
  }, [hasPaperRefs]);

  const scheduleXRayOpen = useCallback(
    (hit: { el: HTMLElement; target: string; page: number }, immediate = false) => {
      if (xrayCloseTimer.current) {
        window.clearTimeout(xrayCloseTimer.current);
        xrayCloseTimer.current = null;
      }
      if (xrayOpenTimer.current) window.clearTimeout(xrayOpenTimer.current);
      const show = () => {
        const box = hit.el.getBoundingClientRect();
        if (box.width === 0 && box.height === 0) return;
        setXrayAnchor({ target: hit.target, sourcePage: hit.page, x: box.left + box.width / 2, top: box.top, bottom: box.bottom });
      };
      if (immediate) show();
      else xrayOpenTimer.current = window.setTimeout(show, 180);
    },
    [],
  );

  const scheduleXRayClose = useCallback(() => {
    if (xrayOpenTimer.current) {
      window.clearTimeout(xrayOpenTimer.current);
      xrayOpenTimer.current = null;
    }
    if (xrayCloseTimer.current) window.clearTimeout(xrayCloseTimer.current);
    xrayCloseTimer.current = window.setTimeout(() => setXrayAnchor(null), 220);
  }, []);

  const cancelXRayClose = useCallback(() => {
    if (xrayCloseTimer.current) {
      window.clearTimeout(xrayCloseTimer.current);
      xrayCloseTimer.current = null;
    }
  }, []);

  // Region capture ("general highlight") pointer handling.
  const pointFor = (e: React.PointerEvent, slot: HTMLElement) => {
    const box = slot.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)),
      y: Math.min(1, Math.max(0, (e.clientY - box.top) / box.height)),
    };
  };

  const closePopover = useCallback(() => {
    setPopover(null);
    setDraft(null);
    setAskText(null);
    setNoteText(null);
    window.getSelection()?.removeAllRanges();
  }, []);

  function runText(action: TutorAction, message?: string) {
    if (popover?.kind !== "text") return;
    props.onTextAction(action, popover.selection, message);
    closePopover();
  }

  function runRegion(message?: string) {
    if (popover?.kind !== "region") return;
    props.onRegion(popover.capture, message);
    setRegionMode(false);
    closePopover();
  }

  const zoomIndex = ZOOMS.indexOf(zoom);
  const zoomOut = () => zoomTo(ZOOMS[Math.max(0, zoomIndex - 1)]);
  const zoomIn = () => zoomTo(ZOOMS[Math.min(ZOOMS.length - 1, zoomIndex + 1)]);

  return (
    <div ref={viewerRef} className="relative flex h-full flex-col bg-viewer" data-reader={theme}>
      {/* Toolbar (adapts to the panel's own width, not the screen's) */}
      {/* Grouped by job: Navigate · View · Study · Focus. Study tools carry
          their names whenever they're shown; what doesn't fit a narrow viewer
          (zoom, reading theme, Listen, Hard spots) folds into More. */}
      <div className="@container flex h-12 shrink-0 items-center gap-1 border-b border-ink bg-panel px-2 text-sm">
        <div role="group" aria-label="Navigate" className="flex items-center gap-0.5">
          <form
            className="flex items-center gap-1 px-1"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Math.min(Math.max(1, Number(pageInput) || 1), numPages || 1);
              goPage(n);
            }}
          >
            <input
              aria-label="Page number"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ""))}
              className="h-7 w-11 rounded-md border border-ink/30 bg-panel text-center font-mono text-xs outline-none transition focus:border-ink focus:shadow-hard-sm"
            />
            <span className="font-mono text-xs whitespace-nowrap text-muted">/ {numPages || "…"}</span>
          </form>
          <ToolButton label="Contents" text="Contents" textAt="@2xl:inline" aria-pressed={panel === "contents"} onClick={() => togglePanel("contents")}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
            </svg>
          </ToolButton>
          <ToolButton label="Search this PDF (Ctrl+F)" text="Search" textAt="@2xl:inline" aria-pressed={panel === "search"} onClick={() => togglePanel("search")}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
          </ToolButton>
        </div>
        <div className="mx-1 hidden h-5 w-px shrink-0 bg-ink/20 @md:block" />
        <div role="group" aria-label="View" className="flex items-center gap-0.5">
          <ToolButton label={largeText ? "Show PDF page" : "Clean reflow reader (Aa)"} aria-pressed={largeText} onClick={toggleLarge}>
            <span className="font-serif text-sm leading-none">Aa</span>
          </ToolButton>
          {isPaper && paperIndex?.twoCol && !largeText && (
            <div role="radiogroup" aria-label="Column focus" className="hidden items-center rounded-md border border-ink/25 p-0.5 font-mono text-[11px] @xl:flex">
              {(
                [
                  ["left", "L", "Focus left column"],
                  ["full", "Full", "Full page width"],
                  ["right", "R", "Focus right column"],
                ] as const
              ).map(([mode, lbl, tip]) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={colFocus === mode}
                  title={tip}
                  onClick={() => focusColumn(mode)}
                  className={`rounded px-1.5 py-0.5 transition ${colFocus === mode ? "bg-ink text-on-ink" : "text-muted hover:text-ink"}`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}
          <span className="hidden items-center gap-0.5 @md:flex">
            <ToolButton label="Zoom out" disabled={zoomIndex <= 0} onClick={zoomOut}>
              −
            </ToolButton>
            <button
              type="button"
              onClick={() => zoomTo(1)}
              className="h-7 min-w-11 rounded-md px-1 font-mono text-xs tabular-nums text-muted transition hover:bg-paper hover:text-ink"
              title="Fit width"
            >
              {Math.round(zoom * 100)}%
            </button>
            <ToolButton label="Zoom in" disabled={zoomIndex >= ZOOMS.length - 1} onClick={zoomIn}>
              +
            </ToolButton>
          </span>
          <span className="hidden @3xl:flex">
            <ToolButton label={`Reading theme: ${THEME_NAME[theme]} (click to change)`} onClick={cycleTheme}>
              <ThemeIcon theme={theme} />
            </ToolButton>
          </span>
        </div>
        <div className="mx-1 hidden h-5 w-px shrink-0 bg-ink/20 @md:block" />
        {/* Study tools: always named when they're shown, so a speaker isn't
            mistaken for the focus sound beside the timer. */}
        <div role="group" aria-label="Study" className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setDrawMaskMode(false);
              setRegionMode((v) => !v);
              closePopover();
            }}
            aria-pressed={regionMode}
            title="Drag over a figure, table or equation to explain, get a hint, or pin (c)"
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition duration-200 ease-fluid ${
              regionMode ? "border-ink bg-ink text-on-ink" : "border-ink hover:-translate-y-px hover:shadow-hard-sm"
            }`}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M3 7V3h4M17 3h4v4M21 17v4h-4M7 21H3v-4" />
              <rect x="8" y="8" width="8" height="8" rx="1" />
            </svg>
            <span className="hidden @md:inline">{regionMode ? "Drag to capture…" : "Capture"}</span>
          </button>
          {canMask && numPages > 0 && !largeText && (
            <button
              type="button"
              aria-pressed={recallMask}
              onClick={(e) => {
                // A mouse click shouldn't leave focus here: Space steps through the boxes.
                if (e.detail) e.currentTarget.blur();
                setMask(!recallMask);
                track("reader.recall_mask", { on: !recallMask });
              }}
              title={
                recallMask
                  ? "Leave the mask (m)"
                  : "Cover your highlights, and draw boxes over labels, steps or answers, to test yourself on the page (m)"
              }
              className={`hidden h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 text-xs font-medium transition duration-200 ease-fluid @md:flex ${
                recallMask ? "border-ink bg-brand text-ink shadow-hard-sm" : "border-ink/30 bg-panel text-ink hover:border-ink"
              }`}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
                {recallMask ? <path d="M3 3l18 18" /> : <circle cx="12" cy="12" r="3" />}
              </svg>
              <span className="hidden @lg:inline">{recallMask ? "Mask on" : "Mask"}</span>
            </button>
          )}
          <span className="hidden items-center gap-0.5 @3xl:flex">
            <ToolButton
              label={readAloud.state === "idle" ? "Read aloud from this page" : "Stop reading aloud"}
              text={readAloud.state === "idle" ? "Listen" : "Stop"}
              textAt="always"
              aria-pressed={readAloud.state !== "idle"}
              onClick={() => (readAloud.state === "idle" ? void readAloud.start(current) : readAloud.stop())}
            >
              <ListenIcon />
            </ToolButton>
            <ToolButton label="Where it got hard" text="Hard spots" textAt="always" aria-pressed={panel === "map"} onClick={() => togglePanel("map")}>
              <HardSpotsIcon />
            </ToolButton>
          </span>
          <MoreMenu>
            {(close) => (
              <>
                {canMask && !largeText && (
                  <button
                    type="button"
                    aria-pressed={recallMask}
                    onClick={() => {
                      setMask(!recallMask);
                      track("reader.recall_mask", { on: !recallMask });
                    }}
                    className="mb-1.5 flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm hover:bg-paper @md:hidden"
                  >
                    {recallMask ? "Leave the mask" : "Mask: cover and recall"}
                  </button>
                )}
                <span className="mb-1.5 flex items-center gap-1 border-b border-line pb-1.5 @md:hidden">
                  <span className="px-2 text-sm">Zoom</span>
                  <span className="ml-auto flex items-center gap-0.5">
                    <ToolButton label="Zoom out" disabled={zoomIndex <= 0} onClick={zoomOut}>
                      −
                    </ToolButton>
                    <button type="button" onClick={() => zoomTo(1)} title="Fit width" className="h-7 min-w-11 rounded-md px-1 font-mono text-xs tabular-nums text-muted hover:bg-paper">
                      {Math.round(zoom * 100)}%
                    </button>
                    <ToolButton label="Zoom in" disabled={zoomIndex >= ZOOMS.length - 1} onClick={zoomIn}>
                      +
                    </ToolButton>
                  </span>
                </span>
                <MoreItem onClick={cycleTheme} hint={THEME_NAME[theme]}>
                  <ThemeIcon theme={theme} />
                  Reading theme
                </MoreItem>
                <MoreItem
                  pressed={readAloud.state !== "idle"}
                  onClick={() => {
                    if (readAloud.state === "idle") void readAloud.start(current);
                    else readAloud.stop();
                    close();
                  }}
                >
                  <ListenIcon />
                  {readAloud.state === "idle" ? "Listen: read aloud from here" : "Stop reading aloud"}
                </MoreItem>
                <MoreItem
                  pressed={panel === "map"}
                  onClick={() => {
                    togglePanel("map");
                    close();
                  }}
                >
                  <HardSpotsIcon />
                  Hard spots: where it got hard
                </MoreItem>
              </>
            )}
          </MoreMenu>
        </div>
        <div className="min-w-0 flex-1" />
        <button
          type="button"
          onClick={() => setJumpPaletteOpen((v) => !v)}
          title="Jump to any section, figure, equation, symbol or reference (g)"
          className="hidden max-w-60 items-center gap-1.5 rounded-md border border-transparent px-2 py-1 text-xs text-muted transition hover:border-line hover:bg-paper hover:text-ink @4xl:inline-flex"
        >
          <span className="truncate">{currentSectionTitle ?? (isPaper ? "Jump in paper…" : "Jump…")}</span>
          <kbd className="shrink-0 rounded border border-ink/20 bg-paper px-1 font-mono text-[10px]">g</kbd>
        </button>
        <div className="mx-1 hidden h-5 w-px shrink-0 bg-ink/20 @md:block" />
        <div role="group" aria-label="Focus" className="flex items-center gap-0.5">
          <FocusSound />
          <FocusTimer />
          <ToolButton
            label={focusMode ? "Exit full screen (z)" : "Full screen (z)"}
            onClick={() => {
              if (!focusMode) track("reader.fullscreen");
              onToggleFocus();
            }}
          >
            {focusMode ? (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M8 3v5H3M21 8h-5V3M3 16h5v5M16 21v-5h5" />
              </svg>
            ) : (
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5" />
              </svg>
            )}
          </ToolButton>
        </div>
      </div>
      {/* Razor-thin reading progress strip */}
      {numPages > 1 && (
        <div aria-hidden className="h-[2px] w-full shrink-0 bg-line/70">
          <div
            className="h-full bg-ink transition-[width] duration-300 ease-fluid"
            style={{ width: `${Math.min(100, Math.max(0, (current / numPages) * 100))}%` }}
          />
        </div>
      )}

      {numPages > 0 && (
        <OnceTip id="pdf" className="border-b border-ink/20">
          {isPaper
            ? "Hover a citation, figure, footnote or section to peek at it, and pin what you need. Press g to jump anywhere, or select any passage to dissect it."
            : isExam
              ? "Highlight what you must know or draw boxes over a diagram's labels, then press m to cover them and Space to go through them one by one. Press g to jump to a topic."
              : "Select any sentence to ask about it. On a phone the menu sits at the bottom, and Aa shows this page in clean reflow text."}
        </OnceTip>
      )}

      {/* Pages, with the contents drawer and search bar over them */}
      <div className="relative flex min-h-0 flex-1">
        {panel === "map" && (
          <ReadingMap
            documentId={documentId}
            numPages={numPages}
            current={current}
            highlights={highlights}
            onPick={(page) => {
              goPage(page, true);
              if ((scrollRef.current?.clientWidth ?? 0) < 760) setPanel(null);
            }}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === "contents" && (
          <ContentsPanel
            outline={effectiveOutline}
            currentIndex={currentSection}
            onPick={(page) => {
              goPage(page, true, true);
              if ((scrollRef.current?.clientWidth ?? 0) < 760) setPanel(null);
            }}
            onClose={() => setPanel(null)}
          />
        )}
        {/* Jump-back breadcrumb after clicking an internal link, citation or figure jump */}
        {jumpBackStack.length > 0 && (
          <button
            type="button"
            onClick={jumpBack}
            title="Return to where you jumped from (Alt+[)"
            className="animate-pop absolute top-3 left-3 z-20 flex items-center gap-1.5 rounded-full border border-ink bg-panel px-3 py-1 text-xs font-medium shadow-hard-sm transition hover:-translate-y-px"
          >
            <span aria-hidden>←</span>
            Back to p. {jumpBackStack[jumpBackStack.length - 1]}
          </button>
        )}
      <div
        ref={scrollRef}
        onScroll={onScroll}
        onMouseUp={onMouseUp}
        onPointerOver={(e) => {
          if (regionMode || popover) return;
          const hit = findXRayEl(e.target);
          if (hit) scheduleXRayOpen(hit);
        }}
        onPointerOut={(e) => {
          if (!hasPaperRefs) return;
          const hit = findXRayEl(e.target);
          if (hit) scheduleXRayClose();
        }}
        onClick={(e) => {
          if (regionMode) return;
          const sel = window.getSelection();
          if (sel && !sel.isCollapsed) return;
          const hit = findXRayEl(e.target);
          if (hit) {
            // If they clicked a plain text-layer paper-ref (not an annotation link), open peek immediately.
            if (!(e.target instanceof Element && e.target.closest(".react-pdf__Page__annotations a"))) {
              e.stopPropagation();
              scheduleXRayOpen(hit, true);
            }
          }
        }}
        className="pdf-scroll relative min-h-0 flex-1 overflow-auto overscroll-contain"
      >
        {largeText && (
          <article data-slot={current} className="mx-auto w-full max-w-[68ch] px-6 py-9">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
              <p className="font-mono text-xs text-muted">
                Clean reader · p. {current}
                {numPages ? ` / ${numPages}` : ""}
              </p>
              <div className="flex items-center gap-1.5">
                <div className="flex items-center rounded-md border border-ink/25 bg-panel p-0.5 text-xs">
                  <button
                    type="button"
                    aria-label="Smaller text"
                    onClick={() => setCleanSize((s) => Math.max(15, s - 2))}
                    className="rounded px-2 py-0.5 font-serif text-muted hover:bg-paper hover:text-ink"
                  >
                    A−
                  </button>
                  <button
                    type="button"
                    aria-label="Larger text"
                    onClick={() => setCleanSize((s) => Math.min(25, s + 2))}
                    className="rounded px-2 py-0.5 font-serif text-muted hover:bg-paper hover:text-ink"
                  >
                    A+
                  </button>
                </div>
                <button type="button" disabled={current <= 1} onClick={() => goPage(current - 1)} className="rounded-lg border border-ink bg-panel px-3 py-1 text-xs font-medium disabled:opacity-40">
                  Prev
                </button>
                <button
                  type="button"
                  disabled={!numPages || current >= numPages}
                  onClick={() => goPage(current + 1)}
                  className="rounded-lg border border-ink bg-ink px-3 py-1 text-xs font-medium text-on-ink disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
            <div className="mt-7 space-y-5 font-serif leading-[1.78] text-ink" style={{ fontSize: `${cleanSize}px` }}>
              {pageCopy?.n === current ? (
                pageCopy.text ? (
                  reflowPdfParagraphs(pageCopy.text).map((para, i) => (
                    <p key={i} className={para.length <= 72 && /^(?:\d+(?:\.\d+)?\.?\s+[A-Z]|Abstract$|Introduction$|Conclusion|References$)/i.test(para) ? "pt-2 font-semibold tracking-tight" : ""}>
                      {para}
                    </p>
                  ))
                ) : (
                  <p className="text-sm text-muted">This page has no selectable text. Turn Clean reader off to see the page, or capture a region of it.</p>
                )
              ) : (
                <p className="text-sm text-muted">Reflowing this page…</p>
              )}
            </div>
          </article>
        )}
        <div className={largeText ? "hidden" : "contents"}>
        {loadError ? (
          <div className="flex flex-col items-center gap-3 p-8 text-center text-sm">
            <p className="text-danger">{loadError}</p>
            {/* Reloading signs a fresh link (they expire after a few hours). */}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg border border-ink bg-panel px-4 py-1.5 font-medium transition hover:-translate-y-px hover:shadow-hard-sm"
            >
              Reload
            </button>
          </div>
        ) : !source ? (
          <PdfLoadingSkeleton width={pageWidth} />
        ) : (
          <Document
            file={source}
            options={PDF_OPTIONS}
            suspense={false}
            loading={<PdfLoadingSkeleton width={pageWidth} />}
            onLoadError={(e) => {
              console.error("PDF load failed", e);
              setLoadError("Couldn't open this PDF. Check your network or reload.");
            }}
            onLoadSuccess={async (pdf) => {
              pdfRef.current = pdf;
              void pdf
                .getOutline()
                .then((raw) => resolveOutline(pdf, raw))
                .then(setOutline, () => setOutline([]));
              const first = await pdf.getPage(1);
              const vp = first.getViewport({ scale: 1 });
              setBaseAspect(vp.height / vp.width);
              setNumPages(pdf.numPages);
              // First load: open at the saved page. Reload after being hidden:
              // return to where the student was.
              const target = Math.min(Math.max(1, pendingJump.current ?? pageRef.current), pdf.numPages);
              pendingJump.current = null;
              pageRef.current = target;
              setCurrent(target);
              setPageInput(String(target));
              requestAnimationFrame(() => scrollToPage(target));
              props.onLoaded?.();
              // Background Paper X-Ray scan: zero-AI indexing of figures, tables, equations & references.
              // Lectures and textbooks get the same live figures and notes; only a very long book is skipped.
              if (isPaper || pdf.numPages <= 600) {
                indexAbortRef.current?.abort();
                const ac = new AbortController();
                indexAbortRef.current = ac;
                const proxy = pdf as unknown as PdfDocProxy;
                void buildPaperIndex(proxy, ac.signal).then((idx) => {
                  if (ac.signal.aborted) return;
                  setPaperIndex(idx);
                  if (isPaper) onPaperIndexRef.current?.(idx, (p, r) => renderPdfCrop(proxy, p, r));
                });
              }
            }}
            onItemClick={({ pageNumber }) => goPage(pageNumber, true, true)}
            externalLinkTarget="_blank"
            externalLinkRel="noopener noreferrer"
            className="flex w-max min-w-full flex-col items-center gap-4 px-6 py-6"
          >
            {Array.from({ length: numPages }, (_, i) => {
              const n = i + 1;
              const height = Math.round(pageWidth * (aspects[n] ?? baseAspect));
              const pageHighlights = highlightsByPage.get(n) ?? [];
              const pageDraft = draft?.page === n ? normalise(draft) : null;
              return (
                <div
                  key={n}
                  data-slot={n}
                  data-hit={currentHitPage === n ? "current" : undefined}
                  ref={(el) => {
                    slotRefs.current[i] = el;
                  }}
                  className={`pdf-page relative shrink-0 border border-ink bg-[#ffffff] shadow-[4px_4px_0_0_rgba(13,13,12,0.12)] ${regionMode || drawMaskMode ? "region-mode" : ""}`}
                  style={{ width: pageWidth, height, contain: isNear(n) ? "layout style" : "strict" }}
                >
                  {isNear(n) && (
                    <Page
                      pageNumber={n}
                      width={pageWidth}
                      devicePixelRatio={dpr}
                      renderAnnotationLayer
                      renderTextLayer
                      customTextRenderer={textRenderer}
                      loading={null}
                      onLoadSuccess={(p) => {
                        const vp = p.getViewport({ scale: 1 });
                        const a = vp.height / vp.width;
                        setAspects((prev) => (Math.abs((prev[n] ?? 0) - a) < 0.001 ? prev : { ...prev, [n]: a }));
                      }}
                    />
                  )}

                  {/* Saved highlights (or interactive Recall Mask occlusion cards when Mask is on) */}
                  <div className={`pointer-events-none absolute inset-0 ${recallMask ? "z-[5]" : "z-[3]"}`}>
                    {pageHighlights.flatMap((h) => {
                      const revealed = unmaskedIds.has(h.id);
                      const peeking = peekMaskId === h.id;
                      const drawn = isDrawnMask(h);
                      const asked = stepId === h.id;
                      return h.rects.map((r, j) =>
                        recallMask ? (
                          <button
                            key={`${h.id}-${j}`}
                            type="button"
                            aria-label={revealed ? "Cover this again" : "Reveal what's covered"}
                            title={
                              revealed
                                ? drawn
                                  ? "Click to mask again · right-click to delete box"
                                  : "Click to mask again"
                                : drawn
                                  ? "Hover to peek · click to reveal · right-click to delete box"
                                  : "Hover to peek · click to reveal"
                            }
                            onMouseEnter={() => setPeekMaskId(h.id)}
                            onMouseLeave={() => setPeekMaskId((cur) => (cur === h.id ? null : cur))}
                            onContextMenu={
                              drawn && props.onDeleteHighlight
                                ? (e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    props.onDeleteHighlight?.(h);
                                  }
                                : undefined
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              if (e.detail) e.currentTarget.blur();
                              setStepId(h.id);
                              setUnmaskedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(h.id)) next.delete(h.id);
                                else next.add(h.id);
                                return next;
                              });
                            }}
                            className={`pdf-recall-mask pointer-events-auto absolute cursor-pointer rounded-[3px] transition-opacity duration-150 ${
                              revealed
                                ? "border border-dashed border-ink/45 mix-blend-multiply"
                                : "border border-[#facc15]/60 bg-[#141413] shadow-[0_1px_2px_rgba(0,0,0,0.22)]"
                            } ${asked ? "outline-2 outline-offset-2 outline-brand" : ""}`}
                            style={{
                              left: `${r.x * 100}%`,
                              top: `${r.y * 100}%`,
                              width: `${r.w * 100}%`,
                              height: `${r.h * 100}%`,
                              ...(revealed
                                ? { background: h.kind === "region" ? "var(--hl-region)" : HIGHLIGHT_COLORS[colorOf(h.color)].fill }
                                : { opacity: peeking ? 0.14 : 1 } /* solid: any less and the words show through */),
                            }}
                          />
                        ) : (
                          <div
                            key={`${h.id}-${j}`}
                            className={h.kind === "region" ? "absolute rounded-sm border-[1.5px] border-dashed border-ink/70" : "absolute mix-blend-multiply"}
                            style={{
                              left: `${r.x * 100}%`,
                              top: `${r.y * 100}%`,
                              width: `${r.w * 100}%`,
                              height: `${r.h * 100}%`,
                              background: h.kind === "region" ? "var(--hl-region)" : HIGHLIGHT_COLORS[colorOf(h.color)].fill,
                            }}
                          />
                        ),
                      );
                    })}
                    {pageDraft && (
                      <div
                        className="absolute border-[1.5px] border-ink bg-ink/5 shadow-[0_0_0_9999px_rgba(13,13,12,0.18)]"
                        style={{
                          left: `${pageDraft.x * 100}%`,
                          top: `${pageDraft.y * 100}%`,
                          width: `${pageDraft.w * 100}%`,
                          height: `${pageDraft.h * 100}%`,
                        }}
                      />
                    )}
                  </div>

                  {/* Margin notes */}
                  {pageHighlights
                    .filter((h) => h.note)
                    .map((h) => (
                      <NoteMarker key={`note-${h.id}`} h={h} onUpdate={props.onUpdateHighlight} onDelete={props.onDeleteHighlight} />
                    ))}

                  {/* Region capture OR zero-AI occlusion mask drawing surface */}
                  {(regionMode || drawMaskMode) && (
                    <div
                      className="absolute inset-0 z-[6] cursor-crosshair touch-none"
                      onPointerDown={(e) => {
                        const slot = e.currentTarget.parentElement!;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        const p = pointFor(e, slot);
                        setPopover(null);
                        setDraft({ page: n, x0: p.x, y0: p.y, x1: p.x, y1: p.y });
                      }}
                      onPointerMove={(e) => {
                        if (!draft || draft.page !== n || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
                        const p = pointFor(e, e.currentTarget.parentElement!);
                        setDraft({ ...draft, x1: p.x, y1: p.y });
                      }}
                      onPointerUp={() => {
                        if (!draft || draft.page !== n) return;
                        const rect = normalise(draft);
                        // A box over one label on a diagram can be tiny; a capture can't.
                        if (drawMaskMode ? rect.w < 0.008 || rect.h < 0.005 : rect.w < 0.02 || rect.h < 0.015) return setDraft(null);
                        if (drawMaskMode && onSaveMaskRegion) {
                          setDraft(null);
                          onSaveMaskRegion(n, rect);
                          track("reader.draw_mask");
                          return;
                        }
                        const slot = slotRefs.current[n - 1];
                        if (!slot) return setDraft(null);
                        const image = cropCanvas(slot, rect);
                        if (!image) return setDraft(null);
                        const box = slot.getBoundingClientRect();
                        setPopover({
                          kind: "region",
                          capture: { page: n, rect, image },
                          x: box.left + (rect.x + rect.w / 2) * box.width,
                          y: box.top + (rect.y + rect.h) * box.height,
                          top: box.top + rect.y * box.height,
                        });
                      }}
                    />
                  )}
                </div>
              );
            })}
          </Document>
        )}
        </div>
      </div>
        <ReadAloudBar ctl={readAloud} />
        {!largeText && numPages > 2 && (
          <PaperMinimap
            numPages={numPages}
            current={current}
            highlights={highlights}
            paperIndex={paperIndex}
            onJump={(p) => goPage(p, true, true)}
          />
        )}
        {recallMask && !largeText && (
          <div className="animate-pop absolute bottom-3 left-3 z-20 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-x-2 gap-y-1.5 rounded-2xl border border-ink bg-panel px-3 py-1.5 text-xs shadow-hard-sm">
            {masks.length > 0 && !drawMaskMode ? (
              <>
                <span className="flex items-center" role="group" aria-label="Step through the covered boxes">
                  <button type="button" onClick={() => stepMask(-1)} aria-label="Previous box" title="Previous (p or Shift+Space)" className="rounded px-1.5 py-0.5 text-muted transition hover:bg-paper hover:text-ink">
                    ←
                  </button>
                  <span className="min-w-10 text-center font-mono text-[11px] tabular-nums" aria-live="polite" title="Uncovered so far">
                    {unmaskedIds.size}/{masks.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => stepMask(1)}
                    disabled={unmaskedIds.size >= masks.length}
                    title="Next (Space or n)"
                    className="rounded-full border border-ink bg-brand px-2.5 py-0.5 text-[11px] font-medium transition hover:-translate-y-px disabled:translate-y-0 disabled:border-ink/25 disabled:bg-paper disabled:text-muted"
                  >
                    {unmaskedIds.size >= masks.length ? "All done" : stepId && !unmaskedIds.has(stepId) ? "Reveal" : "Next"}
                  </button>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStepId(null);
                    setUnmaskedIds(unmaskedIds.size ? new Set() : new Set(masks.map((h) => h.id)));
                  }}
                  className="text-muted underline-offset-2 hover:text-ink hover:underline"
                >
                  {unmaskedIds.size ? "Mask all" : "Reveal all"}
                </button>
              </>
            ) : (
              <span className="font-medium">Drag a box over each label or answer</span>
            )}
            {onSaveMaskRegion && (masks.length > 0 || !drawMaskMode) && (
              <button
                type="button"
                onClick={(e) => {
                  if (e.detail) e.currentTarget.blur();
                  setRegionMode(false);
                  setDrawMaskMode((v) => !v);
                }}
                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${
                  drawMaskMode ? "border-ink bg-ink text-on-ink" : "border-ink/30 bg-paper hover:border-ink"
                }`}
              >
                {drawMaskMode ? "Done" : "+ Box"}
              </button>
            )}
            {masks.length > 0 && !drawMaskMode && (
              <button
                type="button"
                disabled={exporting}
                onClick={() => void exportMasks()}
                title="Download these as Anki cards: a picture card for each box, a cloze card for each highlight (File → Import)"
                className="text-muted underline-offset-2 hover:text-ink hover:underline disabled:opacity-50"
              >
                {exporting ? "Making cards…" : "Anki"}
              </button>
            )}
            <button type="button" onClick={() => setMask(false)} aria-label="Leave the mask" className="rounded px-1 text-muted hover:text-ink">
              ✕
            </button>
          </div>
        )}
        {isPaper && onMarkRead && paperStatus !== "read" && numPages >= 2 && current >= numPages - 1 && (
          <button
            type="button"
            onClick={onMarkRead}
            className="animate-pop absolute bottom-3 left-3 z-20 flex items-center gap-1.5 rounded-full border border-ink bg-panel px-3 py-1.5 text-xs font-medium shadow-hard-sm transition hover:-translate-y-px hover:bg-brand"
          >
            <span aria-hidden>✓</span>
            Finished paper? Mark read
          </button>
        )}
        <StickyPins
          pins={stickyPins}
          busy={busy}
          onJump={(p, targetDocId) => {
            if (targetDocId && targetDocId !== documentId && onJumpDoc) {
              onJumpDoc(p, targetDocId);
            } else {
              goPage(p, true, true);
            }
          }}
          onAsk={(pin) => {
            if (pin.image) {
              props.onRegion(
                { page: pin.page, rect: { x: 0.05, y: 0.05, w: 0.9, h: 0.4 }, image: pin.image },
                `Explain ${pin.label} on p. ${pin.page}${pin.caption ? ` (${pin.caption.slice(0, 140)})` : ""} clearly and intuitively.`,
              );
            }
          }}
          onRemove={removeStickyPin}
          onClear={clearStickyPins}
        />
        {jumpPaletteOpen && (
          <PaperJumpPalette
            outline={effectiveOutline}
            paperIndex={paperIndex}
            xray={xray}
            examSheet={examSheet}
            highlights={highlights}
            currentPage={current}
            renderCrop={renderCrop}
            onJump={(p) => goPage(p, true, true)}
            onPin={addStickyPin}
            onClose={() => setJumpPaletteOpen(false)}
          />
        )}
        {panel === "search" && (
          <SearchPanel
            inputRef={searchInput}
            query={query}
            scope={searchScope}
            fileCount={sessionDocs?.length ?? 1}
            currentDocId={documentId}
            search={search}
            totalMatches={totalMatches}
            onQuery={runSearch}
            onScope={changeSearchScope}
            onStep={(dir) => goHit(dir)}
            onPick={(i) => goHit(1, i)}
            onClose={() => setPanel(null)}
          />
        )}
      </div>

      {xrayAnchor && paperIndex && !popover && (
        <PaperXRayPeek
          anchor={xrayAnchor}
          index={paperIndex}
          renderCrop={renderCrop}
          hostRef={viewerRef}
          pinnedIds={pinnedIds}
          busy={busy}
          onEnter={cancelXRayClose}
          onLeave={scheduleXRayClose}
          onClose={() => setXrayAnchor(null)}
          onJump={(p) => goPage(p, true, true)}
          onPin={addStickyPin}
          onExplainVisual={(item: PaperVisual | PaperCallout, image: string | null) => {
            if (image && ("kind" in item && (item.kind === "figure" || item.kind === "table"))) {
              props.onRegion(
                { page: item.page, rect: item.rect, image },
                `Walk me through ${item.label} on p. ${item.page}: what it claims, how to read the axes/numbers, and whether the comparison is fair.`,
              );
            } else if (onAskPaperPrompt) {
              const text = "caption" in item ? item.caption : item.snippet;
              const isEq = "kind" in item && item.kind === "equation";
              onAskPaperPrompt(
                isEq
                  ? `Decode ${item.label} on p. ${item.page}: ${text}`
                  : `Explain ${item.label} on p. ${item.page} in plain English: ${text}`,
                // The equation decoder is the stem lens's; others ask about a different thing there.
                !isPaper || (isEq && lens !== "stem") ? "chat" : isEq ? "paper_math" : "paper_intuition",
                item.page,
              );
            }
          }}
          onAskRef={(ref: PaperRef, sourcePage: number) => {
            onAskPaperPrompt?.(
              `On p. ${sourcePage}, this paper cites "${ref.title}" (${ref.authors}${ref.year ? `, ${ref.year}` : ""}). Why is it cited here, and how does this paper build on or differ from it?`,
              "chat",
              sourcePage,
            );
          }}
          onAskNote={(note: PaperFootnote, sourcePage: number) => {
            onAskPaperPrompt?.(`${note.label} on p. ${note.page} reads: “${note.text.slice(0, 600)}” What does it add to the point it's attached to on p. ${sourcePage}?`, "chat", sourcePage);
          }}
          onAddPaper={onAddPaper}
        />
      )}

      {popover && (
        <SelectionPopover popover={popover} hostRef={viewerRef} onClose={closePopover}>
          {popover.kind === "text" ? (
            askText === null && noteText === null ? (
              <div className="flex flex-wrap items-center gap-0.5">
                <PopButton primary disabled={busy} onClick={() => setAskText("")}>
                  {isPaper || isExam ? "Ask" : "Ask a doubt"}
                </PopButton>
                {isPaper ? (
                  <>
                    <PopButton disabled={busy} onClick={() => runText("paper_intuition")} title={LENS[lens].asks.paper_intuition.hint}>
                      Intuition
                    </PopButton>
                    <PopButton disabled={busy} onClick={() => runText("paper_math")} title={LENS[lens].asks.paper_math.hint}>
                      {LENS[lens].select.math}
                    </PopButton>
                    <PopButton disabled={busy} onClick={() => runText("paper_critique")} title={LENS[lens].asks.paper_critique.hint}>
                      {LENS[lens].select.critique}
                    </PopButton>
                    <PopButton disabled={busy} onClick={() => runText("context")}>
                      Context
                    </PopButton>
                  </>
                ) : isExam ? (
                  <>
                    <PopButton disabled={busy} onClick={() => runText("exam_hint")} title="Just the next nudge or setup step — no spoilers">
                      Hint
                    </PopButton>
                    <PopButton disabled={busy} onClick={() => runText("exam_model")} title="Exam-ready structure, definitions & steps using your course notation">
                      Exam answer
                    </PopButton>
                    <PopButton disabled={busy} onClick={() => runText("exam_quiz")} title="One sharp oral check question on this passage">
                      Oral check
                    </PopButton>
                    <PopButton disabled={busy} onClick={() => runText("exam_traps")} title="Edge cases, hidden conditions & common pitfalls here">
                      Pitfalls
                    </PopButton>
                    <PopButton disabled={busy} onClick={() => runText("exam_mnemonic")} title="Quick memory hook so you don't blank in the exam">
                      Memory hook
                    </PopButton>
                  </>
                ) : (
                  <>
                    <PopButton disabled={busy} onClick={() => runText("summarize")}>
                      Summarize
                    </PopButton>
                    <PopButton disabled={busy} onClick={() => runText("context")}>
                      Context
                    </PopButton>
                    <PopButton disabled={busy} onClick={() => runText("simplify")}>
                      Simplify
                    </PopButton>
                  </>
                )}
                <span className="mx-0.5 h-4 w-px bg-line" />
                <span className="flex items-center gap-0.5 pl-1" role="group" aria-label="Highlight">
                  {COLOR_ORDER.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        props.onSaveHighlight(popover.selection, c);
                        track("reader.highlight", { color: c });
                        closePopover();
                      }}
                      title={`Highlight: ${HIGHLIGHT_COLORS[c].label}`}
                      aria-label={`Highlight as ${HIGHLIGHT_COLORS[c].label}`}
                      className="flex size-7 items-center justify-center rounded-md transition hover:bg-paper"
                    >
                      <span className="size-3.5 rounded-full border border-ink/20" style={{ background: HIGHLIGHT_COLORS[c].swatch }} />
                    </button>
                  ))}
                </span>
                {props.onPin && (
                  <PopButton
                    onClick={() => {
                      props.onPin?.(popover.selection);
                      closePopover();
                    }}
                  >
                    Pin
                  </PopButton>
                )}
                <PopButton onClick={() => setNoteText("")}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
                    <path d="M4 4h16v12H8l-4 4z" />
                  </svg>
                  Note
                </PopButton>
              </div>
            ) : noteText !== null && askText === null ? (
              <AskInput
                placeholder="Your note on this passage…"
                value={noteText}
                onChange={setNoteText}
                submitLabel="Save"
                onSubmit={() => {
                  if (!noteText.trim()) return;
                  props.onSaveHighlight(popover.selection, "yellow", noteText.trim().slice(0, 2000));
                  track("reader.note");
                  closePopover();
                }}
              />
            ) : (
              <AskInput
                placeholder="What's confusing about this?"
                value={askText ?? ""}
                onChange={setAskText}
                disabled={busy}
                onSubmit={() => runText("ask", askText ?? "")}
              />
            )
          ) : (
            <div className="w-full">
              {/* Height is reserved up front so the type field is in the first measure, before the preview decodes. */}
              {/* eslint-disable-next-line @next/next/no-img-element -- local data URL preview */}
              <img src={popover.capture.image} alt="Captured region" className="h-28 w-full rounded-md border border-line bg-paper object-contain" />
              <div className="sticky bottom-0 flex flex-wrap items-center gap-1.5 bg-panel pt-2">
                <div className="min-w-44 flex-1">
                  <AskInput
                    placeholder="Ask about this region (optional)…"
                    value={askText ?? ""}
                    onChange={setAskText}
                    disabled={busy}
                    onSubmit={() => runRegion(askText ?? undefined)}
                    submitLabel="Explain"
                  />
                </div>
                {isExam && (
                  <button
                    type="button"
                    disabled={busy}
                    title="Give ONLY a hint / first step for this captured problem — no full solution"
                    onClick={() =>
                      runRegion(
                        "Give me ONLY ONE small hint or the first setup step for this problem/region — DO NOT give the full solution or final answer. Point me at the formula or idea in my notes that unlocks it.",
                      )
                    }
                    className="h-8 shrink-0 rounded-md border border-ink/30 bg-panel px-2.5 text-xs font-medium transition hover:border-ink hover:bg-paper disabled:opacity-40"
                  >
                    Hint
                  </button>
                )}
                {onSaveMaskRegion && (
                  <button
                    type="button"
                    title="Save as a zero-AI Recall Mask blackout box over this answer or diagram"
                    onClick={() => {
                      const cap = popover.capture;
                      onSaveMaskRegion(cap.page, cap.rect);
                      setRecallMask(true);
                      setRegionMode(false);
                      closePopover();
                      track("reader.draw_mask");
                    }}
                    className="h-8 shrink-0 rounded-md border border-ink/30 bg-panel px-2.5 text-xs font-medium transition hover:border-ink hover:bg-paper"
                  >
                    Mask
                  </button>
                )}
                <button
                  type="button"
                  title="Keep this figure or formula table floating — even across tabs"
                  onClick={() => {
                    const cap = popover.capture;
                    addStickyPin({
                      id: `capture:${cap.page}:${Date.now()}`,
                      label: `Clip · p. ${cap.page}`,
                      page: cap.page,
                      image: cap.image,
                    });
                    track("paper.pin_capture");
                    setRegionMode(false);
                    closePopover();
                  }}
                  className="flex h-8 shrink-0 items-center gap-1 rounded-md border border-ink bg-panel px-2.5 text-xs font-medium transition hover:bg-paper"
                >
                  Pin
                </button>
              </div>
            </div>
          )}
        </SelectionPopover>
      )}
    </div>
  );
});

export default PdfViewer;

function PdfLoadingSkeleton({ width }: { width: number }) {
  const w = Math.min(Math.max(280, width), 760);
  const h = Math.round(w * 1.32);
  return (
    <div className="flex w-full flex-col items-center px-6 py-6" aria-label="Loading PDF" role="status">
      <div
        className="flex flex-col gap-4 border border-ink/25 bg-panel p-8 shadow-[4px_4px_0_0_rgba(13,13,12,0.08)]"
        style={{ width: w, maxWidth: "100%", height: Math.min(h, 920) }}
      >
        <div className="skeleton h-6 w-2/3 rounded" />
        <div className="skeleton h-3.5 w-1/3 rounded" />
        <div className="mt-4 space-y-2.5">
          <div className="skeleton h-3 w-full rounded" />
          <div className="skeleton h-3 w-11/12 rounded" />
          <div className="skeleton h-3 w-5/6 rounded" />
          <div className="skeleton h-3 w-full rounded" />
        </div>
        <div className="skeleton mt-4 h-36 w-full rounded-lg" />
        <div className="mt-2 space-y-2.5">
          <div className="skeleton h-3 w-full rounded" />
          <div className="skeleton h-3 w-10/12 rounded" />
          <div className="skeleton h-3 w-4/5 rounded" />
        </div>
      </div>
    </div>
  );
}

// A note pinned in the page margin, next to its passage.
function NoteMarker({
  h,
  onUpdate,
  onDelete,
}: {
  h: Highlight;
  onUpdate?: (h: Highlight, patch: { note?: string | null }) => void;
  onDelete?: (h: Highlight) => void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(h.note ?? "");
  const top = Math.max(0, Math.min(0.97, h.rects[0]?.y ?? 0));
  return (
    <div className="pdf-note absolute z-[5]" style={{ top: `${top * 100}%`, right: -30 }}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Note"
        title={h.note ?? ""}
        className="flex size-6 items-center justify-center rounded-md border border-ink bg-brand shadow-[2px_2px_0_0_var(--shadow)] transition hover:-translate-y-px"
      >
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
          <path d="M4 4h16v12H8l-4 4z" />
        </svg>
      </button>
      {open && (
        <div className="animate-pop absolute top-7 right-0 w-64 rounded-xl border border-ink bg-panel p-3 text-left shadow-hard">
          {editing ? (
            <textarea
              autoFocus
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              className="w-full resize-y rounded-md border border-ink/30 p-2 text-sm outline-none focus:border-ink"
            />
          ) : (
            <p className="text-sm leading-relaxed whitespace-pre-wrap">{h.note}</p>
          )}
          <div className="mt-2 flex justify-end gap-1.5 text-xs">
            {editing ? (
              <button
                type="button"
                onClick={() => {
                  onUpdate?.(h, { note: text.trim() || null });
                  setEditing(false);
                  setOpen(false);
                }}
                className="rounded-md bg-ink px-2.5 py-1 font-medium text-on-ink"
              >
                Save
              </button>
            ) : (
              <>
                <button type="button" onClick={() => setEditing(true)} className="rounded-md border border-ink/30 px-2.5 py-1 hover:border-ink">
                  Edit
                </button>
                <button type="button" onClick={() => onDelete?.(h)} className="rounded-md px-2.5 py-1 text-muted hover:text-danger">
                  Delete
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// Floating search bar over the pages: matches per page with a snippet each,
// Enter / Shift+Enter to step through them.
function SearchPanel({
  inputRef,
  query,
  scope,
  fileCount,
  currentDocId,
  search,
  totalMatches,
  onQuery,
  onScope,
  onStep,
  onPick,
  onClose,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>;
  query: string;
  scope: "doc" | "all";
  fileCount: number;
  currentDocId?: string;
  search: Search | null;
  totalMatches: number;
  onQuery: (v: string) => void;
  onScope: (s: "doc" | "all") => void;
  onStep: (dir: 1 | -1) => void;
  onPick: (index: number) => void;
  onClose: () => void;
}) {
  const hits = search?.hits ?? [];
  const status = !search
    ? query.trim().length === 1
      ? "2+ letters"
      : ""
    : search.loading && !hits.length
      ? "Searching…"
      : hits.length
        ? `${search.index + 1} of ${hits.length}`
        : "No matches";
  const uniqueFiles = new Set(hits.map((h) => h.docId).filter(Boolean)).size;

  return (
    <div className="animate-pop absolute top-3 right-3 z-20 flex max-h-[calc(100%-1.5rem)] w-[min(27rem,calc(100%-1.5rem))] flex-col overflow-hidden rounded-xl border border-ink bg-panel shadow-hard">
      <form
        className="flex items-center gap-1 p-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          onStep(1);
        }}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className="ml-1.5 shrink-0 text-muted">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.shiftKey) {
              e.preventDefault();
              onStep(-1);
            }
          }}
          placeholder={scope === "all" && fileCount > 1 ? `Search all ${fileCount} files…` : "Search this PDF"}
          aria-label={scope === "all" && fileCount > 1 ? `Search all ${fileCount} files` : "Search this PDF"}
          className="h-8 min-w-0 flex-1 bg-transparent px-1 text-sm outline-none"
        />
        <span aria-live="polite" className="shrink-0 px-1 font-mono text-xs whitespace-nowrap text-muted tabular-nums">
          {status}
        </span>
        <ToolButton label="Previous match (Shift+Enter)" disabled={hits.length < 2} onClick={() => onStep(-1)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
            <path d="m18 15-6-6-6 6" />
          </svg>
        </ToolButton>
        <ToolButton label="Next match (Enter)" disabled={hits.length < 2} onClick={() => onStep(1)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
            <path d="m6 9 6 6 6-6" />
          </svg>
        </ToolButton>
        <ToolButton label="Close search (Esc)" onClick={onClose}>
          <span className="text-sm">✕</span>
        </ToolButton>
      </form>
      {fileCount > 1 && (
        <div className="flex items-center justify-between gap-2 border-t border-line bg-paper/60 px-2.5 py-1.5 text-[11px]">
          <div className="inline-flex rounded-md border border-ink/20 bg-panel p-0.5">
            <button
              type="button"
              onClick={() => onScope("doc")}
              className={`rounded px-2 py-0.5 font-medium transition ${scope === "doc" ? "bg-ink text-on-ink" : "text-muted hover:text-ink"}`}
            >
              This file
            </button>
            <button
              type="button"
              onClick={() => onScope("all")}
              className={`rounded px-2 py-0.5 font-medium transition ${scope === "all" ? "bg-ink text-on-ink" : "text-muted hover:text-ink"}`}
            >
              All files ({fileCount})
            </button>
          </div>
          <span className="font-mono text-[10px] text-muted">Ctrl+Shift+F</span>
        </div>
      )}
      {hits.length > 0 && (
        <>
          <p className="border-t border-line px-3 pt-2 pb-1 font-mono text-xs tracking-wider text-muted uppercase">
            {totalMatches} {totalMatches === 1 ? "match" : "matches"} on {hits.length} {hits.length === 1 ? "page" : "pages"}
            {scope === "all" && uniqueFiles > 1 ? ` across ${uniqueFiles} files` : ""}
          </p>
          <ul className="min-h-0 overflow-y-auto px-1.5 pb-1.5">
            {hits.map((h, i) => {
              const otherFile = scope === "all" && h.docId && h.docId !== currentDocId;
              return (
                <li key={`${h.docId ?? "d"}-${h.page}`}>
                  <button
                    type="button"
                    ref={i === search!.index ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
                    onClick={() => onPick(i)}
                    title={h.docTitle ? `${h.docLabel ? `${h.docLabel} · ` : ""}${h.docTitle}` : undefined}
                    className={`flex w-full gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs transition ${i === search!.index ? "bg-paper" : "hover:bg-paper/60"}`}
                  >
                    <span className="shrink-0 font-mono text-xs text-muted">
                      {scope === "all" && h.docLabel && (
                        <span className={`mr-1 rounded px-1 py-px text-[10px] ${otherFile ? "bg-ink/10 text-ink" : "bg-brand/70 text-ink"}`}>
                          {h.docLabel}
                        </span>
                      )}
                      p. {h.page}
                    </span>
                    <span className="line-clamp-2 min-w-0 flex-1 leading-snug text-ink/80">
                      {h.before && "…"}
                      {h.before}
                      <mark className="rounded-sm bg-brand px-0.5 text-ink">{h.match}</mark>
                      {h.after}
                      {h.after && "…"}
                    </span>
                    {h.count > 1 && <span className="shrink-0 font-mono text-xs text-muted">×{h.count}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

// The PDF's own table of contents, with the section being read marked.
function ContentsPanel({
  outline,
  currentIndex,
  onPick,
  onClose,
}: {
  outline: OutlineItem[] | null;
  currentIndex: number;
  onPick: (page: number) => void;
  onClose: () => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "center" });
  }, []);

  return (
    <aside aria-label="Contents" className="animate-slide-in absolute inset-y-0 left-0 z-20 flex w-72 max-w-[85%] flex-col border-r border-ink bg-panel shadow-[6px_0_0_0_rgba(13,13,12,0.08)]">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line pr-1.5 pl-3">
        <p className="font-mono text-xs font-medium tracking-[0.12em] text-muted uppercase">Contents</p>
        <ToolButton label="Close contents" onClick={onClose}>
          <span className="text-sm">✕</span>
        </ToolButton>
      </div>
      {outline === null ? (
        <p className="p-4 text-sm text-muted">Reading the table of contents…</p>
      ) : outline.length === 0 ? (
        <p className="p-4 text-sm leading-relaxed text-muted">
          This PDF has no table of contents. Use search (Ctrl+F), or type a page number in the toolbar.
        </p>
      ) : (
        <ul ref={listRef} className="min-h-0 flex-1 overflow-y-auto py-1.5">
          {outline.map((o, i) => (
            <li key={`${i}-${o.page}`}>
              <button
                type="button"
                aria-current={i === currentIndex ? "true" : undefined}
                onClick={() => onPick(o.page)}
                className={`flex w-full items-baseline gap-2 py-1.5 pr-3 text-left transition hover:bg-paper ${
                  i === currentIndex ? "bg-paper shadow-[inset_3px_0_0_0_var(--brand)]" : ""
                }`}
                style={{ paddingLeft: 12 + Math.min(o.level, 5) * 14 }}
              >
                <span className={`min-w-0 flex-1 truncate ${o.level === 0 ? "text-sm font-medium" : "text-[13px] text-ink/80"}`} title={o.title}>
                  {o.title}
                </span>
                <span className="shrink-0 font-mono text-xs text-muted tabular-nums">{o.page}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

// `text` is a short label shown from the container width in `textAt` up
// (a full class, e.g. "@3xl:inline", so Tailwind sees it).
function ToolButton({
  label,
  text,
  textAt,
  children,
  ...rest
}: { label: string; text?: string; textAt?: string; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="flex h-7 min-w-7 shrink-0 items-center justify-center gap-1.5 rounded-md px-1.5 text-base text-ink transition duration-200 hover:bg-paper active:scale-90 disabled:opacity-30 aria-pressed:bg-ink aria-pressed:text-on-ink"
      {...rest}
    >
      {children}
      {text && <span className={`text-xs font-medium ${textAt === "always" ? "" : `hidden ${textAt ?? ""}`}`}>{text}</span>}
    </button>
  );
}

function ThemeIcon({ theme }: { theme: ReaderTheme }) {
  if (theme === "night")
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" />
      </svg>
    );
  if (theme === "sepia")
    return (
      <span aria-hidden className="flex size-5 items-center justify-center rounded bg-[#efe3c8] font-serif text-[12px] font-semibold text-[#5b4636]">
        Aa
      </span>
    );
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
    </svg>
  );
}

function ListenIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M11 5 6 9H2v6h4l5 4V5z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" />
    </svg>
  );
}

function HardSpotsIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  );
}

// The Read tools that don't fit inline when the viewer is narrow.
function MoreMenu({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div ref={root} className="relative @3xl:hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        title="More reading tools"
        className="flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium transition hover:bg-paper aria-expanded:bg-paper"
      >
        More
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div role="menu" className="animate-pop absolute top-full left-0 z-30 mt-1.5 w-56 rounded-xl border border-ink bg-panel p-1.5 shadow-hard">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function MoreItem({ pressed, hint, onClick, children }: { pressed?: boolean; hint?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition ${pressed ? "bg-ink text-on-ink" : "hover:bg-paper"}`}
    >
      {children}
      {hint && <span className="ml-auto text-xs text-muted">{hint}</span>}
    </button>
  );
}

function PopButton({ primary, children, ...rest }: { primary?: boolean; children: ReactNode } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()} // keep the text selection
      className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
        primary ? "bg-ink text-on-ink hover:opacity-85" : "hover:bg-paper"
      }`}
      {...rest}
    >
      {children}
    </button>
  );
}

function AskInput(props: {
  value: string;
  placeholder: string;
  disabled?: boolean;
  submitLabel?: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
}) {
  return (
    <form
      className="flex w-full min-w-0 max-w-72 items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!props.disabled) props.onSubmit();
      }}
    >
      <input
        autoFocus
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        placeholder={props.placeholder}
        className="h-8 min-w-0 flex-1 rounded-md border border-ink/30 bg-panel px-2 text-sm outline-none transition focus:border-ink"
      />
      <button
        disabled={props.disabled}
        className="h-8 rounded-md bg-ink px-3 text-xs font-medium text-on-ink transition hover:opacity-85 active:scale-95 disabled:opacity-40"
      >
        {props.submitLabel ?? "Ask"}
      </button>
    </form>
  );
}

// Absolute inside the reader (not a portal, not viewport-fixed). Full screen
// only paints descendants of the full-screen element, and a fixed card was
// landing past the reader once the preview grew. The field stays on screen.
function SelectionPopover({
  popover,
  hostRef,
  onClose,
  children,
}: {
  popover: Popover;
  hostRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number; maxWidth: number } | null>(null);
  // On a phone the menu is a sheet at the bottom, so the sentence stays readable.
  const sheet = useSyncExternalStore(
    (cb) => {
      const query = window.matchMedia("(max-width: 767px)");
      query.addEventListener("change", cb);
      return () => query.removeEventListener("change", cb);
    },
    () => window.matchMedia("(max-width: 767px)").matches,
    () => false,
  );

  const place = useCallback(() => {
    const el = ref.current;
    const host = hostRef.current;
    if (!el || !host) return;
    const box = host.getBoundingClientRect();
    const vv = window.visualViewport;
    const next = placePopover({
      x: popover.x,
      y: popover.y,
      top: popover.top,
      width: el.offsetWidth,
      height: el.scrollHeight,
      host: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
      // With a mouse, a selection's toolbar goes above it so it doesn't cover
      // the next line. Touch screens draw their own handles and menu there.
      prefer: popover.kind === "text" && window.matchMedia("(pointer: fine)").matches ? "above" : "below",
      view: {
        left: vv?.offsetLeft ?? 0,
        top: vv?.offsetTop ?? 0,
        right: (vv?.offsetLeft ?? 0) + (vv?.width ?? window.innerWidth),
        bottom: (vv?.offsetTop ?? 0) + (vv?.height ?? window.innerHeight),
      },
    });
    setPos((prev) =>
      prev &&
      Math.abs(prev.left - next.left) < 0.5 &&
      Math.abs(prev.top - next.top) < 0.5 &&
      prev.maxHeight === next.maxHeight &&
      prev.maxWidth === next.maxWidth
        ? prev
        : next,
    );
  }, [hostRef, popover]);

  useLayoutEffect(() => {
    place();
  }, [place]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => place());
    ro.observe(el);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", place);
    vv?.addEventListener("scroll", place);
    window.addEventListener("resize", place);
    return () => {
      ro.disconnect();
      vv?.removeEventListener("resize", place);
      vv?.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, [place]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const id = window.setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("mousedown", onDown);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Ask about this selection"
      className={
        sheet
          ? "absolute inset-x-2 bottom-2 z-50 max-h-[46%] overflow-y-auto overscroll-contain rounded-2xl border border-ink bg-panel p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-hard"
          : "animate-pop absolute z-50 overflow-y-auto overscroll-contain rounded-xl border border-ink bg-panel p-1.5 shadow-hard"
      }
      style={
        sheet
          ? undefined
          : pos
            ? { left: pos.left, top: pos.top, maxHeight: pos.maxHeight, maxWidth: pos.maxWidth }
            : { left: 0, top: 0, visibility: "hidden" }
      }
    >
      {children}
    </div>
  );
}
