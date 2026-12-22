"use client";

import type { OutlineItem, Rect } from "@/lib/types";

// Client-side Paper X-Ray Indexer.
// Scans a loaded pdf.js document incrementally in the background to index:
//   - Figures & Tables (with caption + smart crop Rect)
//   - Numbered Equations (with crop Rect)
//   - Theorems, Lemmas, Definitions, Algorithms
//   - Bibliography / References (numbered [14] and Author-Year)
//   - Fallback section headings (when a PDF has no embedded outline)
// Zero AI, zero network, cached per document.

type PdfTextItem = { str: string; width?: number; height?: number; transform?: number[]; hasEOL?: boolean };
type PdfViewport = { width: number; height: number };
export type PdfPageProxy = {
  getViewport: (opts: { scale: number }) => PdfViewport;
  getTextContent: () => Promise<{ items: unknown[] }>;
  render: (opts: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }) => { promise: Promise<void> };
  cleanup?: () => void;
};
export type PdfDocProxy = {
  numPages: number;
  getPage: (n: number) => Promise<PdfPageProxy>;
};

export type PaperVisual = {
  id: string; // e.g. "figure:2", "table:1", "equation:4"
  kind: "figure" | "table" | "equation";
  num: string;
  label: string; // "Figure 2", "Table 1", "Eq. (4)"
  page: number;
  caption: string;
  rect: Rect;
};

export type PaperCallout = {
  id: string; // e.g. "callout:theorem:1"
  subtype: string; // "Theorem", "Lemma", "Algorithm", ...
  num: string;
  label: string;
  page: number;
  snippet: string;
  rect: Rect;
};

export type PaperRef = {
  key: string; // "14" or "vaswani:2017"
  num: string | null; // "14" for numbered refs
  raw: string;
  title: string;
  authors: string;
  year: string | null;
  arxivId: string | null;
  doi: string | null;
  page: number;
};

export type PaperIndex = {
  figures: Map<string, PaperVisual>;
  tables: Map<string, PaperVisual>;
  equations: Map<string, PaperVisual>;
  callouts: Map<string, PaperCallout>;
  refs: Map<string, PaperRef>; // by ref number "14"
  authorRefs: Map<string, PaperRef[]>; // by "surname:year"
  allRefs: PaperRef[];
  sections: OutlineItem[];
  pageCount: number;
  twoCol: boolean;
};

export function emptyPaperIndex(pageCount = 0): PaperIndex {
  return {
    figures: new Map(),
    tables: new Map(),
    equations: new Map(),
    callouts: new Map(),
    refs: new Map(),
    authorRefs: new Map(),
    allRefs: [],
    sections: [],
    pageCount,
    twoCol: false,
  };
}

type Col = "full" | "left" | "right";
type Line = {
  page: number;
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  col: Col;
  fontSize: number;
};

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const clampRect = (r: Rect): Rect => {
  const x = clamp01(r.x);
  const y = clamp01(r.y);
  return { x, y, w: Math.max(0.05, Math.min(1 - x, r.w)), h: Math.max(0.04, Math.min(1 - y, r.h)) };
};

// Reconstruct clean visual lines on one page, handling 1-column and 2-column
// academic layouts cleanly.
async function extractPageLines(page: PdfPageProxy, pageNumber: number): Promise<{ lines: Line[]; twoCol: boolean }> {
  const vp = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  type Span = { str: string; x: number; y: number; w: number; h: number; fontSize: number };
  const spans: Span[] = [];

  for (const raw of content.items) {
    const it = raw as PdfTextItem;
    if (typeof it?.str !== "string" || !it.str.trim() || !Array.isArray(it.transform) || it.transform.length < 6) continue;
    const [a, , , d, tx, ty] = it.transform;
    const fontSize = Math.max(Math.abs(d), Math.abs(a), 7);
    const x = tx / vp.width;
    const h = fontSize / vp.height;
    const y = 1 - ty / vp.height - h * 0.85;
    const w = Math.max(0, (it.width ?? it.str.length * fontSize * 0.48) / vp.width);
    if (y < -0.05 || y > 1.05) continue;
    spans.push({ str: it.str, x, y, w, h, fontSize });
  }
  if (!spans.length) return { lines: [], twoCol: false };

  // Detect 2-column layout: substantial text strictly left of 0.49 and right of 0.51,
  // with few spans crossing the center gutter (0.485..0.515).
  let leftOnly = 0;
  let rightOnly = 0;
  let crossing = 0;
  for (const s of spans) {
    if (s.y < 0.08 || s.y > 0.93 || s.str.trim().length < 3) continue;
    if (s.x + s.w <= 0.505) leftOnly++;
    else if (s.x >= 0.495) rightOnly++;
    else if (s.w > 0.06) crossing++;
  }
  const twoCol = leftOnly >= 12 && rightOnly >= 12 && crossing < Math.min(leftOnly, rightOnly) * 0.45;

  const groupBucket = (bucket: Span[], col: Col): Line[] => {
    const sorted = [...bucket].sort((a, b) => a.y - b.y || a.x - b.x);
    const out: Line[] = [];
    let cur: Span[] = [];
    let curY = 0;

    const flush = () => {
      if (!cur.length) return;
      cur.sort((a, b) => a.x - b.x);
      let text = "";
      let prevRight = -1;
      let minX = 1;
      let maxR = 0;
      let minY = 1;
      let maxB = 0;
      let sizeSum = 0;
      for (const s of cur) {
        if (prevRight >= 0) {
          const gap = s.x - prevRight;
          if (gap > 0.003 && !text.endsWith(" ") && !s.str.startsWith(" ")) text += " ";
        }
        text += s.str;
        prevRight = Math.max(prevRight, s.x + s.w);
        minX = Math.min(minX, s.x);
        maxR = Math.max(maxR, s.x + s.w);
        minY = Math.min(minY, s.y);
        maxB = Math.max(maxB, s.y + s.h);
        sizeSum += s.fontSize;
      }
      const cleaned = text.replace(/\s+/g, " ").trim();
      if (cleaned) {
        out.push({
          page: pageNumber,
          text: cleaned,
          x: clamp01(minX),
          y: clamp01(minY),
          w: clamp01(maxR - minX),
          h: Math.max(0.01, maxB - minY),
          col,
          fontSize: sizeSum / cur.length,
        });
      }
      cur = [];
    };

    for (const s of sorted) {
      if (!cur.length) {
        cur = [s];
        curY = s.y;
      } else if (Math.abs(s.y - curY) <= Math.max(0.008, s.h * 0.55)) {
        cur.push(s);
      } else {
        flush();
        cur = [s];
        curY = s.y;
      }
    }
    flush();
    return out;
  };

  if (!twoCol) {
    return { lines: groupBucket(spans, "full"), twoCol: false };
  }

  // Split spans into full-width bands (title/abstract/wide figures/tables) and columns.
  // First group by y across full width to spot lines that genuinely span across the center gutter.
  const roughFull = groupBucket(spans, "full");
  const fullYs = new Set<number>();
  for (const l of roughFull) {
    if (l.x < 0.42 && l.x + l.w > 0.58) {
      // Distinguish real wide text from two columns at the same y by checking internal gap around 0.5.
      const rowSpans = spans.filter((s) => Math.abs(s.y - l.y) <= 0.012).sort((a, b) => a.x - b.x);
      let maxCenterGap = 0;
      for (let i = 0; i < rowSpans.length - 1; i++) {
        const a = rowSpans[i];
        const b = rowSpans[i + 1];
        if (a.x + a.w <= 0.54 && b.x >= 0.46) maxCenterGap = Math.max(maxCenterGap, b.x - (a.x + a.w));
      }
      if (maxCenterGap < 0.022) fullYs.add(Math.round(l.y * 100));
    }
  }

  const topFull: Span[] = [];
  const left: Span[] = [];
  const right: Span[] = [];
  const bottomFull: Span[] = [];
  for (const s of spans) {
    const isFullRow = fullYs.has(Math.round(s.y * 100));
    if (isFullRow) {
      if (s.y < 0.5) topFull.push(s);
      else bottomFull.push(s);
    } else if (s.x + s.w * 0.5 < 0.5) {
      left.push(s);
    } else {
      right.push(s);
    }
  }

  const lines = [
    ...groupBucket(topFull, "full"),
    ...groupBucket(left, "left"),
    ...groupBucket(right, "right"),
    ...groupBucket(bottomFull, "full"),
  ];
  return { lines, twoCol: true };
}

const FIG_CAP = /^(?:Figure|Fig\.?)\s*(\d+[a-z]?)\s*[:.\-–—]?\s*(.*)$/i;
const TAB_CAP = /^(?:Table|Tab\.?)\s*(\d+[a-z]?|[IVX]+)\s*[:.\-–—]?\s*(.*)$/i;
const CALLOUT_RE = /^(Theorem|Lemma|Proposition|Corollary|Definition|Algorithm)\s+(\d+(?:\.\d+)?)\b[.:]?\s*(.*)$/i;
const EQ_NUM_RE = /\(\s*(\d{1,3}(?:\.\d{1,2})?|[A-Z]\.\d{1,2})\s*\)$/;
const MATH_HINT = /[=∑∫∈→←≤≥≠≈×·±∞∂∇λαβγδεθλμσφψωπσ^_]|(?:\b(?:log|exp|min|max|arg|lim|sum|softmax|KL|loss|Pr|Var)\b)/i;
const SEC_HEADING = /^(\d{1,2}(?:\.\d{1,2})?|[A-G](?:\.\d{1,2})?)\s+([A-Z][A-Za-z0-9\-:,/()&' ]{2,72})$/;
const REF_HEADING = /^(?:\d{1,2}\.?\s+)?(references|bibliography|works cited)$/i;
const APPENDIX_HEADING = /^(?:appendix\b|[A-G]\.?\s+(?:appendix|proof|additional|supplementary|experimental))/i;

function colBounds(col: Col, line: Line): { x: number; w: number } {
  if (col === "left" && line.x + line.w <= 0.52) return { x: 0.03, w: 0.475 };
  if (col === "right" && line.x >= 0.48) return { x: 0.495, w: 0.475 };
  return { x: 0.04, w: 0.92 };
}

// Check if a line looks like normal body prose (long line, not a caption/label).
const looksLikeProseLine = (l: Line) => l.text.length >= 46 && /[a-z]{3,}\s+[a-z]{3,}/.test(l.text) && !FIG_CAP.test(l.text) && !TAB_CAP.test(l.text);

function computeFigureRect(lines: Line[], captionIdx: number, captionEndIdx: number): Rect {
  const cap = lines[captionIdx];
  const capEnd = lines[captionEndIdx];
  const col = cap.col;
  const { x, w } = colBounds(col, cap);
  // Look upward in the same column for where prose ends above the graphic.
  let topY = Math.max(0.035, cap.y - 0.36);
  const above = lines.filter((l) => l.col === col && l.y + l.h < cap.y - 0.015).sort((a, b) => b.y - a.y);
  let consecutiveProse = 0;
  for (const l of above) {
    if (cap.y - l.y > 0.52) break;
    if (looksLikeProseLine(l)) {
      consecutiveProse++;
      if (consecutiveProse >= 2 || cap.y - l.y > 0.14) {
        topY = Math.min(cap.y - 0.12, l.y + l.h + 0.008);
        break;
      }
    } else {
      consecutiveProse = 0;
    }
  }
  const bottomY = Math.min(0.97, capEnd.y + capEnd.h + 0.016);
  // Ensure at least a solid visual slice above the caption.
  if (cap.y - topY < 0.12) topY = Math.max(0.035, cap.y - 0.28);
  return clampRect({ x, y: topY, w, h: bottomY - topY });
}

function computeTableRect(lines: Line[], captionIdx: number, captionEndIdx: number): Rect {
  const cap = lines[captionIdx];
  const capEnd = lines[captionEndIdx];
  const col = cap.col;
  const { x, w } = colBounds(col, cap);

  // Tables in CS/ML/IEEE usually put caption ABOVE the table; check if tabular
  // lines sit below vs above.
  const below = lines.filter((l) => l.col === col && l.y > capEnd.y + 0.004 && l.y < capEnd.y + 0.42).sort((a, b) => a.y - b.y);
  let belowTabular = 0;
  let tableBottom = Math.min(0.96, capEnd.y + 0.28);
  let proseStreak = 0;
  for (const l of below) {
    if (looksLikeProseLine(l) && !/\d+\.\d+/.test(l.text)) {
      proseStreak++;
      if (proseStreak >= 2) {
        tableBottom = Math.max(capEnd.y + 0.12, l.y - 0.012);
        break;
      }
    } else {
      proseStreak = 0;
      belowTabular++;
      tableBottom = Math.min(0.96, l.y + l.h + 0.02);
    }
  }

  if (belowTabular >= 2) {
    const topY = Math.max(0.03, cap.y - 0.012);
    return clampRect({ x, y: topY, w, h: Math.min(0.46, Math.max(0.16, tableBottom - topY)) });
  }
  // Caption below table fallback
  return computeFigureRect(lines, captionIdx, captionEndIdx);
}

// Split bibliography text on real sentence boundaries, ignoring author initials
// ("A. Vaswani", "J.-P. Morgan") and common academic abbreviations ("et al.",
// "Proc.", "vol.", "pp.", "vs.", "e.g.").
const ABBREV_TAIL = /(?:^|[\s,(\-])(?:[A-Z]|et al|Jr|Sr|Dr|Prof|Inc|Ltd|Vol|No|pp|Proc|Conf|Trans|Int|Symp|Univ|Dept|Tech|Rep|vs|e\.g|i\.e|al)\.$/i;

function splitRefSentences(text: string): string[] {
  const surnameFirst = /^[A-Z][a-zA-Z\-']+,\s+[A-Z]\./.test(text);
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length - 2; i++) {
    const ch = text[i];
    if (
      (ch === "." || ch === "?" || ch === "!") &&
      text[i + 1] === " " &&
      (/[A-Z0-9"“]/.test(text[i + 2]) || /^(?:arXiv|doi|https?:)/i.test(text.slice(i + 2, i + 10)))
    ) {
      const piece = text.slice(start, i + 1).trim();
      if (ch === "." && ABBREV_TAIL.test(piece)) {
        // Exception: "Shao, Z., ..., and Guo, D. Title of the paper..." where a
        // Surname-first author list ends with an initial right before the title.
        const nextChunk = text.slice(i + 2, i + 36);
        const looksLikeLastAuthorInitial =
          surnameFirst &&
          out.length === 0 &&
          /[A-Za-z\-']+,\s*(?:[A-Z]\.\s*){1,3}$/.test(piece) &&
          !/^(?:[A-Z][a-zA-Z\-']+(?:,|\.)|[A-Z]\.|and\s|&\s)/.test(nextChunk);
        if (!looksLikeLastAuthorInitial) continue;
      }
      const clean = piece.replace(/\.$/, "").trim();
      if (clean) out.push(clean);
      start = i + 2;
    }
  }
  const rest = text.slice(start).replace(/\.$/, "").trim();
  if (rest) out.push(rest);
  return out;
}

// Parse a single bibliography entry string into structured display metadata.
function parseRefEntry(raw: string, num: string | null, page: number): PaperRef {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  const body = cleaned.replace(/^\[\d{1,3}\]\s*/, "").replace(/^\d{1,3}\.\s+/, "");
  const arxivId = body.match(/arXiv:\s*(\d{4}\.\d{4,5})/i)?.[1] ?? body.match(/arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5})/i)?.[1] ?? null;
  const doi = body.match(/\b(10\.\d{4,9}\/[^\s"<>]+[^\s"<>.,;)])/)?.[1] ?? null;
  const yearMatches = [...body.matchAll(/\b((?:19|20)\d{2})[a-z]?\b/g)];
  const year = yearMatches[0]?.[1] ?? null;

  // Heuristic author / title split across APA, IEEE, NeurIPS, ICML, ICLR, ACL, Nature formats:
  let authors = "";
  let title = "";
  const quoted = body.match(/[“"]([^”"]{8,260})[”"]/);
  if (quoted && (quoted.index ?? 0) > 2) {
    title = quoted[1].replace(/[.,]+$/, "").trim();
    authors = body.slice(0, quoted.index).replace(/[,.\s]+$/, "").trim();
  } else {
    // Try splitting after "(YYYY)." or "YYYY." (APA / NeurIPS / ICML / ACL), allowing long author lists.
    const yearBreak = body.match(/^(.{3,420}?)\s*\(((?:19|20)\d{2})[a-z]?\)[.,]?\s+(.+)$/) ??
      body.match(/^(.{3,300}?)[.,]\s+((?:19|20)\d{2})[a-z]?[.,]\s+(.+)$/);
    if (yearBreak) {
      authors = yearBreak[1].replace(/[,.\s]+$/, "").trim();
      const afterYear = splitRefSentences(yearBreak[3].trim());
      title = (afterYear[0] ?? yearBreak[3]).slice(0, 240).trim();
    } else {
      const segs = splitRefSentences(body);
      if (segs.length >= 2) {
        authors = segs[0];
        title = segs[1];
      } else {
        title = body.slice(0, 180);
      }
    }
  }
  title = title.replace(/^["“”'\s]+|["“”'\s.,]+$/g, "").trim();

  // First surname for author-year matching.
  const firstAuthor = authors.split(/,| and | & /i)[0]?.trim() ?? "";
  const words = firstAuthor.replace(/[^A-Za-z\-'\s]/g, "").trim().split(/\s+/).filter(Boolean);
  const surname = (authors.includes(",") ? words[0] : words[words.length - 1])?.toLowerCase() ?? "";
  const key = num ?? (surname && year ? `${surname}:${year}` : cleaned.slice(0, 40).toLowerCase());

  return {
    key,
    num,
    raw: cleaned,
    title: title || cleaned.slice(0, 180),
    authors: authors.slice(0, 160),
    year,
    arxivId,
    doi,
    page,
  };
}

function parseBibliography(refLines: Line[]): { refs: Map<string, PaperRef>; authorRefs: Map<string, PaperRef[]>; allRefs: PaperRef[] } {
  const refs = new Map<string, PaperRef>();
  const authorRefs = new Map<string, PaperRef[]>();
  const allRefs: PaperRef[] = [];
  if (!refLines.length) return { refs, authorRefs, allRefs };

  const addEntry = (raw: string, num: string | null, page: number) => {
    if (raw.trim().length < 18) return;
    const entry = parseRefEntry(raw, num, page);
    allRefs.push(entry);
    if (num && !refs.has(num)) refs.set(num, entry);
    // Also index by surname:year for author-year citations!
    if (entry.year && entry.authors) {
      const firstPart = entry.authors.split(/,| and | & /i)[0]?.trim() ?? "";
      const toks = firstPart.replace(/[^A-Za-z\-'\s]/g, "").trim().split(/\s+/).filter(Boolean);
      const candidates = new Set<string>();
      if (toks[0] && toks[0].length >= 2) candidates.add(toks[0].toLowerCase());
      if (toks[toks.length - 1] && toks[toks.length - 1].length >= 2) candidates.add(toks[toks.length - 1].toLowerCase());
      for (const s of candidates) {
        const refKey = `${s}:${entry.year}`;
        const existing: PaperRef[] = authorRefs.get(refKey) ?? [];
        if (!existing.includes(entry)) existing.push(entry);
        authorRefs.set(refKey, existing);
      }
    }
  };

  // Detect bracket-numbered references: [1] ...
  const bracketStarts = refLines.filter((l) => /^\[\d{1,3}\]\s*/.test(l.text)).length;
  if (bracketStarts >= 3) {
    let curNum: string | null = null;
    let curPage = refLines[0].page;
    let buf: string[] = [];
    for (const l of refLines) {
      const m = l.text.match(/^\[(\d{1,3})\]\s*(.*)$/);
      if (m) {
        if (curNum) addEntry(buf.join(" "), curNum, curPage);
        curNum = m[1];
        curPage = l.page;
        buf = [m[2]];
      } else if (curNum) {
        buf.push(l.text);
      }
    }
    if (curNum) addEntry(buf.join(" "), curNum, curPage);
    return { refs, authorRefs, allRefs };
  }

  // Detect dot-numbered references: 1. ...
  const dotStarts = refLines.filter((l) => /^\d{1,3}\.\s+[A-Z]/.test(l.text)).length;
  if (dotStarts >= 3) {
    let curNum: string | null = null;
    let curPage = refLines[0].page;
    let buf: string[] = [];
    for (const l of refLines) {
      const m = l.text.match(/^(\d{1,3})\.\s+(.*)$/);
      const n = m ? Number(m[1]) : 0;
      if (m && n >= 1 && n <= 400 && (!curNum || n === Number(curNum) + 1 || n <= Number(curNum) + 3)) {
        if (curNum) addEntry(buf.join(" "), curNum, curPage);
        curNum = m[1];
        curPage = l.page;
        buf = [m[2]];
      } else if (curNum) {
        buf.push(l.text);
      }
    }
    if (curNum) addEntry(buf.join(" "), curNum, curPage);
    return { refs, authorRefs, allRefs };
  }

  // Unnumbered (Author-Year: NeurIPS, ICML, ICLR, ACL, APA):
  // Split using hanging indent per (page, col) OR new-entry vertical gap + Author pattern.
  const minXByCol = new Map<string, number>();
  for (const l of refLines) {
    const k = `${l.page}:${l.col}`;
    const prev = minXByCol.get(k);
    if (prev === undefined || l.x < prev) minXByCol.set(k, l.x);
  }
  const hasHangingIndent = refLines.some((l) => l.x - (minXByCol.get(`${l.page}:${l.col}`) ?? l.x) >= 0.012);

  let buf: string[] = [];
  let curPage = refLines[0].page;
  let prevLine: Line | null = null;

  for (const l of refLines) {
    // Skip lone page numbers in footers.
    if (/^\d{1,3}$/.test(l.text)) continue;
    const base = minXByCol.get(`${l.page}:${l.col}`) ?? l.x;
    const isFlush = l.x - base < 0.009;
    const gap = prevLine && prevLine.page === l.page && prevLine.col === l.col ? l.y - (prevLine.y + prevLine.h) : 0;
    const startsLikeAuthor = /^[A-Z][A-Za-z\-']+,\s+[A-Z]\.|^[A-Z][a-zA-Z\-']+\s+[A-Z]\.?\s+[A-Z]/.test(l.text);
    const prevEnded = !prevLine || /[.?!)]$/.test(prevLine.text) || /\b(?:19|20)\d{2}[a-z]?\.?$/.test(prevLine.text);
    const isNew = buf.length > 0 && ((hasHangingIndent && isFlush && (gap > 0.004 || prevEnded)) || (!hasHangingIndent && (gap > 0.012 || (startsLikeAuthor && prevEnded))));
    if (isNew) {
      addEntry(buf.join(" "), null, curPage);
      buf = [l.text];
      curPage = l.page;
    } else {
      if (!buf.length) curPage = l.page;
      buf.push(l.text);
    }
    prevLine = l;
  }
  if (buf.length) addEntry(buf.join(" "), null, curPage);
  return { refs, authorRefs, allRefs };
}

// Incrementally build the PaperIndex for a PDF without blocking the UI thread.
export async function buildPaperIndex(pdf: PdfDocProxy, signal?: AbortSignal): Promise<PaperIndex> {
  const index = emptyPaperIndex(pdf.numPages);
  const maxScan = Math.min(pdf.numPages, 90);
  const allLines: Line[] = [];
  let twoColPages = 0;
  let scannedPages = 0;

  for (let p = 1; p <= maxScan; p++) {
    if (signal?.aborted) return index;
    try {
      const page = await pdf.getPage(p);
      const { lines, twoCol } = await extractPageLines(page, p);
      scannedPages++;
      if (twoCol) twoColPages++;
      allLines.push(...lines);
      // Detect median body font size on this page for heading heuristics.
      const sizes = lines.map((l) => l.fontSize).sort((a, b) => a - b);
      const bodySize = sizes[Math.floor(sizes.length * 0.5)] || 10;

      // Scan page lines for figures, tables, equations, callouts and section headings.
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];

        // Figure caption
        const fm = l.text.match(FIG_CAP);
        if (fm && l.text.length >= 10) {
          const num = fm[1].toLowerCase();
          if (!index.figures.has(num)) {
            let end = i;
            const capParts = [l.text];
            while (end + 1 < lines.length && end - i < 4) {
              const nxt = lines[end + 1];
              if (nxt.col !== l.col || nxt.y - (lines[end].y + lines[end].h) > 0.022 || FIG_CAP.test(nxt.text) || TAB_CAP.test(nxt.text)) break;
              capParts.push(nxt.text);
              end++;
            }
            index.figures.set(num, {
              id: `figure:${num}`,
              kind: "figure",
              num: fm[1],
              label: `Figure ${fm[1]}`,
              page: p,
              caption: capParts.join(" ").slice(0, 420),
              rect: computeFigureRect(lines, i, end),
            });
          }
          continue;
        }

        // Table caption
        const tm = l.text.match(TAB_CAP);
        if (tm && l.text.length >= 9) {
          const num = tm[1].toLowerCase();
          if (!index.tables.has(num)) {
            let end = i;
            const capParts = [l.text];
            while (end + 1 < lines.length && end - i < 4) {
              const nxt = lines[end + 1];
              if (nxt.col !== l.col || nxt.y - (lines[end].y + lines[end].h) > 0.022 || FIG_CAP.test(nxt.text) || TAB_CAP.test(nxt.text)) break;
              capParts.push(nxt.text);
              end++;
            }
            index.tables.set(num, {
              id: `table:${num}`,
              kind: "table",
              num: tm[1],
              label: `Table ${tm[1]}`,
              page: p,
              caption: capParts.join(" ").slice(0, 420),
              rect: computeTableRect(lines, i, end),
            });
          }
          continue;
        }

        // Theorem / Lemma / Definition / Algorithm
        const cm = l.text.match(CALLOUT_RE);
        if (cm && l.text.length < 150) {
          const subtype = cm[1][0].toUpperCase() + cm[1].slice(1).toLowerCase();
          const num = cm[2];
          const key = `${subtype.toLowerCase()}:${num.toLowerCase()}`;
          if (!index.callouts.has(key)) {
            const snippetParts = [l.text];
            let end = i;
            while (end + 1 < lines.length && end - i < 5) {
              const nxt = lines[end + 1];
              if (nxt.col !== l.col || nxt.y - (lines[end].y + lines[end].h) > 0.026) break;
              snippetParts.push(nxt.text);
              end++;
            }
            const { x, w } = colBounds(l.col, l);
            const y0 = Math.max(0.03, l.y - 0.01);
            const y1 = Math.min(0.97, lines[end].y + lines[end].h + 0.015);
            index.callouts.set(key, {
              id: `callout:${key}`,
              subtype,
              num,
              label: `${subtype} ${num}`,
              page: p,
              snippet: snippetParts.join(" ").slice(0, 420),
              rect: clampRect({ x, y: y0, w, h: Math.max(0.08, y1 - y0) }),
            });
          }
        }

        // Numbered equation: right-edge "(1)", "(2)", "(A.1)"
        const em = l.text.match(EQ_NUM_RE);
        if (em && l.y > 0.05 && l.y < 0.94) {
          const eqNum = em[1];
          const asInt = Number(eqNum);
          const looksLikeYear = !Number.isNaN(asInt) && asInt >= 1900 && asInt <= 2099;
          const rightEdge = l.x + l.w;
          const atMargin = l.col === "left" ? rightEdge >= 0.39 && rightEdge <= 0.52 : rightEdge >= 0.72;
          const bodyBefore = l.text.slice(0, l.text.length - em[0].length).trim();
          const nearMath =
            MATH_HINT.test(bodyBefore) ||
            bodyBefore.length === 0 ||
            (bodyBefore.length < 75 && !/[a-z]{4,}\s+[a-z]{4,}\s+[a-z]{4,}/.test(bodyBefore));
          if (!looksLikeYear && atMargin && nearMath && !index.equations.has(eqNum.toLowerCase())) {
            const { x, w } = colBounds(l.col, l);
            // Expand tightly to capture multi-line display math right above/below.
            let y0 = l.y - 0.048;
            let y1 = l.y + l.h + 0.048;
            const prev = lines[i - 1];
            if (prev && prev.col === l.col && l.y - prev.y < 0.075 && !looksLikeProseLine(prev)) y0 = Math.min(y0, prev.y - 0.018);
            const next = lines[i + 1];
            if (next && next.col === l.col && next.y - l.y < 0.075 && !looksLikeProseLine(next)) y1 = Math.max(y1, next.y + next.h + 0.018);
            index.equations.set(eqNum.toLowerCase(), {
              id: `equation:${eqNum.toLowerCase()}`,
              kind: "equation",
              num: eqNum,
              label: `Eq. (${eqNum})`,
              page: p,
              caption: bodyBefore.slice(0, 200) || `Equation (${eqNum})`,
              rect: clampRect({ x, y: y0, w, h: Math.max(0.085, y1 - y0) }),
            });
          }
        }

        // Fallback section heading detection (skip once inside References, and avoid table rows)
        if (l.text.length <= 78 && l.y > 0.05 && l.y < 0.93) {
          if (REF_HEADING.test(l.text) && p >= 2) {
            if (!index.sections.some((s) => /^references$/i.test(s.title))) {
              index.sections.push({ title: "References", page: p, level: 0 });
            }
          } else if (!index.sections.some((s) => /^references$/i.test(s.title))) {
            const sm = l.text.match(SEC_HEADING);
            const secMajor = sm ? Number(sm[1].split(".")[0]) : NaN;
            const plausibleNum = sm && (Number.isNaN(secMajor) || (secMajor >= 1 && secMajor <= 20));
            const looksLikeData = sm && /\d+\.\d+/.test(sm[2]);
            if (sm && plausibleNum && !looksLikeData && l.fontSize >= bodySize * 0.98 && (l.fontSize >= bodySize * 1.04 || /^\d+(?:\.\d+)?$/.test(sm[1]))) {
              const title = `${sm[1]} ${sm[2].trim()}`;
              const level = sm[1].includes(".") ? 1 : 0;
              if (!index.sections.some((s) => s.title === title) && index.sections.length < 40) {
                index.sections.push({ title, page: p, level });
              }
            }
          }
        }
      }
    } catch {
      // Skip unreadable page without failing the whole index.
    }

    // Yield every 3 pages so scrolling and painting stay 60fps silky.
    if (p % 3 === 0) await new Promise((r) => setTimeout(r, 0));
  }

  if (signal?.aborted) return index;
  index.twoCol = scannedPages > 0 && twoColPages / scannedPages >= 0.35;

  // Locate the References section and parse bibliography entries.
  let refStart = -1;
  for (let i = 0; i < allLines.length; i++) {
    if (allLines[i].page >= 2 && REF_HEADING.test(allLines[i].text)) {
      refStart = i + 1;
    }
  }
  if (refStart >= 0) {
    const refLines: Line[] = [];
    for (let i = refStart; i < allLines.length; i++) {
      const l = allLines[i];
      if (l.page > allLines[refStart - 1].page && APPENDIX_HEADING.test(l.text)) break;
      refLines.push(l);
    }
    const parsed = parseBibliography(refLines);
    index.refs = parsed.refs;
    index.authorRefs = parsed.authorRefs;
    index.allRefs = parsed.allRefs;
  }

  return index;
}

/* ----------------------------------------------------- on-demand cropper */

// Renders a crisp cropped snapshot of a page region straight from the loaded
// pdf.js document, cached in memory so repeated hovers are 0ms instant.
const cropCache = new WeakMap<PdfDocProxy, Map<string, string>>();
const renderQueues = new WeakMap<PdfDocProxy, Promise<unknown>>();

export async function renderPdfCrop(pdf: PdfDocProxy, pageNumber: number, rect: Rect): Promise<string | null> {
  let cache = cropCache.get(pdf);
  if (!cache) {
    cache = new Map();
    cropCache.set(pdf, cache);
  }
  const key = `${pageNumber}:${rect.x.toFixed(3)},${rect.y.toFixed(3)},${rect.w.toFixed(3)},${rect.h.toFixed(3)}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const prev = renderQueues.get(pdf) ?? Promise.resolve();
  const job = prev
    .catch(() => {})
    .then(async () => {
      const again = cache!.get(key);
      if (again) return again;
      const page = await pdf.getPage(pageNumber);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(2.2, Math.max(1.5, 1300 / Math.max(1, base.width)));
      const vp = page.getViewport({ scale });

      const full = document.createElement("canvas");
      full.width = Math.max(1, Math.round(vp.width));
      full.height = Math.max(1, Math.round(vp.height));
      const fctx = full.getContext("2d");
      if (!fctx) return null;
      fctx.fillStyle = "#ffffff";
      fctx.fillRect(0, 0, full.width, full.height);
      await page.render({ canvasContext: fctx, viewport: vp }).promise;

      const sx = Math.round(rect.x * full.width);
      const sy = Math.round(rect.y * full.height);
      const sw = Math.max(20, Math.round(rect.w * full.width));
      const sh = Math.max(20, Math.round(rect.h * full.height));

      const out = document.createElement("canvas");
      out.width = sw;
      out.height = sh;
      const octx = out.getContext("2d");
      if (!octx) return null;
      octx.fillStyle = "#ffffff";
      octx.fillRect(0, 0, sw, sh);
      octx.drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);

      const url = out.toDataURL("image/jpeg", 0.9);
      if (cache!.size > 60) {
        const first = cache!.keys().next().value;
        if (first) cache!.delete(first);
      }
      cache!.set(key, url);
      return url;
    });

  renderQueues.set(pdf, job);
  return job;
}

/* ------------------------------------------ inline reference token tagging */

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// Combined matcher for inline paper references inside a single PDF text span.
// Only wraps tokens that actually exist in `index`, so there are zero false underlines.
const INLINE_REF_RE =
  /\b(?:Figures?|Figs?\.?)\s*(\d+[a-z]?)\b|\b(?:Tables?|Tabs?\.?)\s*(\d+[a-z]?|[IVX]+)\b|\b(?:Equations?|Eqs?\.?)\s*(?:\((\d{1,3}(?:\.\d{1,2})?|[A-Z]\.\d{1,2})\)|(\d{1,3}(?:\.\d{1,2})?|[A-Z]\.\d{1,2})\b)|\b(Theorem|Lemma|Proposition|Corollary|Definition|Algorithm)\s+(\d+(?:\.\d+)?)\b|\[(\d{1,3}(?:\s*[,–\-]\s*\d{1,3})*)\]|\b([A-Z][a-zA-Z\-']+)\s+(?:(?:et\s+al\.?|and\s+[A-Z][a-zA-Z\-']+|&\s+[A-Z][a-zA-Z\-']+),?\s*)?(?:\(((?:19|20)\d{2})[a-z]?\)|((?:19|20)\d{2})[a-z]?\b)/g;

export function parseRefNumbers(spec: string): string[] {
  const out: string[] = [];
  for (const part of spec.split(",")) {
    const range = part.trim().match(/^(\d{1,3})\s*[–\-]\s*(\d{1,3})$/);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (b >= a && b - a <= 10) {
        for (let n = a; n <= b; n++) out.push(String(n));
      }
    } else if (/^\d{1,3}$/.test(part.trim())) {
      out.push(part.trim());
    }
  }
  return out;
}

export function tagPaperRefsHtml(str: string, index: PaperIndex): string {
  let out = "";
  let last = 0;
  INLINE_REF_RE.lastIndex = 0;

  for (const m of str.matchAll(INLINE_REF_RE)) {
    const start = m.index ?? 0;
    const raw = m[0];
    let target: string | null = null;

    if (m[1]) {
      const k = m[1].toLowerCase();
      if (index.figures.has(k)) target = `figure:${k}`;
    } else if (m[2]) {
      const k = m[2].toLowerCase();
      if (index.tables.has(k)) target = `table:${k}`;
    } else if (m[3] || m[4]) {
      const k = (m[3] ?? m[4]).toLowerCase();
      if (index.equations.has(k)) target = `equation:${k}`;
    } else if (m[5] && m[6]) {
      const k = `${m[5].toLowerCase()}:${m[6].toLowerCase()}`;
      if (index.callouts.has(k)) target = `callout:${k}`;
    } else if (m[7]) {
      const nums = parseRefNumbers(m[7]).filter((n) => index.refs.has(n));
      if (nums.length) target = `ref:${nums.join(",")}`;
    } else if (m[8] && (m[9] || m[10])) {
      const k = `${m[8].toLowerCase()}:${m[9] ?? m[10]}`;
      if (index.authorRefs.has(k)) target = `author:${k}`;
    }

    if (!target) continue;
    out += escapeHtml(str.slice(last, start));
    out += `<span class="paper-ref" data-xray="${escapeHtml(target)}">${escapeHtml(raw)}</span>`;
    last = start + raw.length;
  }

  return out + escapeHtml(str.slice(last));
}
