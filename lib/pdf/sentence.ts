import type { Rect } from "@/lib/types";

export type ExtractedSentence = {
  /** Deterministic key for toggling the same sentence in multi-pick mode. */
  key: string;
  page: number;
  text: string;
  rects: Rect[];
  /** Viewport bounding box of the sentence for popover positioning. */
  bounds: { left: number; top: number; right: number; bottom: number; width: number; height: number };
};

type TextSeg = {
  node: Text;
  text: string;
  start: number;
  end: number;
  rect: DOMRect;
};

const ABBREVIATIONS = new Set([
  "eg",
  "ie",
  "etc",
  "vs",
  "al",
  "fig",
  "figs",
  "eq",
  "eqs",
  "sec",
  "secs",
  "ch",
  "ref",
  "refs",
  "no",
  "nos",
  "dr",
  "prof",
  "mr",
  "mrs",
  "ms",
  "st",
  "jr",
  "sr",
  "inc",
  "ltd",
  "co",
  "pp",
  "p",
  "vol",
  "vols",
  "ed",
  "eds",
  "approx",
  "resp",
  "cf",
  "dept",
  "est",
  "jan",
  "feb",
  "mar",
  "apr",
  "jun",
  "jul",
  "aug",
  "sep",
  "sept",
  "oct",
  "nov",
  "dec",
  "thm",
  "lem",
  "prop",
  "cor",
  "def",
  "rem",
  "ex",
  "app",
  "tab",
  "alg",
]);

/** Merge per-span client rects into clean per-line boxes. */
export function mergeRects(rects: Rect[]): Rect[] {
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

type CaretHit = { node: Text; offset: number };

function caretAtPoint(x: number, y: number): CaretHit | null {
  type DocWithCaret = Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
  };
  let rawNode: Node | null = null;
  let rawOffset = 0;

  const doc = document as DocWithCaret;
  if (typeof doc.caretPositionFromPoint === "function") {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      rawNode = pos.offsetNode;
      rawOffset = pos.offset;
    }
  } else if (typeof document.caretRangeFromPoint === "function") {
    const range = document.caretRangeFromPoint(x, y);
    if (range) {
      rawNode = range.startContainer;
      rawOffset = range.startOffset;
    }
  }
  if (!rawNode) return null;

  if (rawNode.nodeType === Node.TEXT_NODE) {
    return { node: rawNode as Text, offset: rawOffset };
  }
  if (rawNode.nodeType === Node.ELEMENT_NODE) {
    const el = rawNode as Element;
    const child = el.childNodes[Math.min(rawOffset, Math.max(0, el.childNodes.length - 1))];
    if (child?.nodeType === Node.TEXT_NODE) {
      return { node: child as Text, offset: 0 };
    }
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const first = walker.nextNode() as Text | null;
    if (first) return { node: first, offset: 0 };
  }
  return null;
}

function pointNearTextNode(node: Text, offset: number, x: number, y: number): boolean {
  const len = node.data.length;
  if (len === 0) return false;
  const probe = document.createRange();
  const start = Math.max(0, Math.min(len - 1, offset > 0 ? offset - 1 : 0));
  const end = Math.min(len, Math.max(start + 1, offset + 1));
  probe.setStart(node, start);
  probe.setEnd(node, end);
  const rects = probe.getClientRects();
  const padX = 12;
  const padY = 8;
  for (const r of Array.from(rects)) {
    if (r.width === 0 && r.height === 0) continue;
    if (x >= r.left - padX && x <= r.right + padX && y >= r.top - padY && y <= r.bottom + padY) {
      return true;
    }
  }
  // Fallback to full text node rect if caret landed on a space/edge
  probe.selectNodeContents(node);
  const fullRect = probe.getBoundingClientRect();
  return (
    fullRect.width > 0 &&
    fullRect.height > 0 &&
    x >= fullRect.left - padX &&
    x <= fullRect.right + padX &&
    y >= fullRect.top - padY &&
    y <= fullRect.bottom + padY
  );
}

function textNodeRect(node: Text, probe: Range): DOMRect {
  const parent = node.parentElement;
  if (parent && parent.childNodes.length === 1) {
    return parent.getBoundingClientRect();
  }
  probe.selectNodeContents(node);
  return probe.getBoundingClientRect();
}

function separatorBetween(prevText: string, prevRect: DOMRect, currText: string, currRect: DOMRect): string {
  const lineH = Math.max(8, Math.min(prevRect.height || 12, currRect.height || 12));
  const sameLine = Math.abs(currRect.top - prevRect.top) <= lineH * 0.55;

  if (sameLine) {
    const gapX = currRect.left - prevRect.right;
    // Wide horizontal jump on the same row (e.g., table column or two-column header)
    if (gapX > Math.max(lineH * 3, 44)) return "\n\n";
    if (gapX > 1.5 && !/\s$/.test(prevText) && !/^\s/.test(currText)) return " ";
    return "";
  }

  // Upward jump: usually switching from bottom of column 1 to top of column 2
  if (currRect.top < prevRect.top - lineH * 1.5) {
    const trimmedPrev = prevText.trimEnd();
    if (/[.!?:。！？]$/.test(trimmedPrev)) return "\n\n";
    return !/\s$/.test(prevText) && !/^\s/.test(currText) ? " " : "";
  }

  // Normal downward advance to a new line
  const gapY = currRect.top - prevRect.bottom;
  const sizeRatio = Math.max(prevRect.height || 1, currRect.height || 1) / Math.max(1, Math.min(prevRect.height || 1, currRect.height || 1));

  // Heading <-> body font size change
  if (sizeRatio > 1.38 && prevText.trim().length > 1 && currText.trim().length > 1) return "\n\n";
  // Paragraph vertical gap
  if (gapY > lineH * 0.72) return "\n\n";
  // Bullet or numbered list item on a new line
  if (gapY > lineH * 0.12 && /^(?:[•▪◦‣–—*-]|\(?\d+[.)])\s+/.test(currText.trimStart())) return "\n\n";

  // Hyphenated word wrap across lines
  if (prevText.trimEnd().endsWith("-") && /^[a-z]/.test(currText.trimStart())) return "";
  if (!/\s$/.test(prevText) && !/^\s/.test(currText)) return " ";
  return "";
}

function isSentenceEnd(text: string, idx: number): { end: number } | null {
  const ch = text[idx];
  if (ch === "。" || ch === "！" || ch === "？") {
    let end = idx + 1;
    while (end < text.length && /[」』”’")\]》】]/.test(text[end])) end++;
    return { end };
  }
  if (ch !== "." && ch !== "!" && ch !== "?") return null;

  // Skip closing quotes / brackets after punctuation
  let end = idx + 1;
  while (end < text.length && /["'”’)\]]/.test(text[end])) end++;

  // Must be at paragraph end or followed by whitespace (or footnote digit + whitespace)
  const atEnd = end >= text.length;
  const nextIsSpace = !atEnd && /\s/.test(text[end]);
  let footnoteEnd = end;
  if (!atEnd && !nextIsSpace && /\d/.test(text[end])) {
    while (footnoteEnd < text.length && /\d/.test(text[footnoteEnd])) footnoteEnd++;
    if (footnoteEnd >= text.length || /\s/.test(text[footnoteEnd])) {
      end = footnoteEnd;
    } else {
      return null;
    }
  } else if (!atEnd && !nextIsSpace) {
    return null;
  }

  if (ch === "!" || ch === "?") return { end };

  // Period checks: guard against ellipses, decimals, abbreviations, and initials
  if (!atEnd && (text[idx - 1] === "." || text[idx + 1] === ".")) return null;
  if (/\d/.test(text[idx - 1] ?? "") && /\d/.test(text[idx + 1] ?? "")) return null;

  // Dotted abbreviations like e.g., i.e., U.S., Ph.D.
  if (idx >= 2 && text[idx - 2] === "." && /[A-Za-z]/.test(text[idx - 1] ?? "")) return null;

  // Word immediately before the period
  let wStart = idx;
  while (wStart > 0 && /[A-Za-z]/.test(text[wStart - 1])) wStart--;
  const word = text.slice(wStart, idx);
  if (word && ABBREVIATIONS.has(word.toLowerCase())) return null;

  // Single uppercase initial (e.g. "J. Smith" or "A. Introduction")
  if (word.length === 1 && /[A-Z]/.test(word)) {
    const prevCh = wStart > 0 ? text[wStart - 1] : " ";
    if (/\s|\(|\[|\.|,|-/.test(prevCh)) return null;
  }

  return { end };
}

function findSentenceBounds(full: string, clickPos: number): { start: number; end: number } {
  // 1. Constrain to the enclosing paragraph (delimited by "\n\n")
  let paraStart = full.lastIndexOf("\n\n", Math.max(0, clickPos - 1));
  paraStart = paraStart === -1 ? 0 : paraStart + 2;
  let paraEnd = full.indexOf("\n\n", clickPos);
  if (paraEnd === -1) paraEnd = full.length;

  const para = full.slice(paraStart, paraEnd);
  const relClick = Math.max(0, Math.min(para.length, clickPos - paraStart));

  // 2. Collect sentence split points inside the paragraph
  const splits: number[] = [];
  for (let i = 0; i < para.length; i++) {
    const hit = isSentenceEnd(para, i);
    if (hit) {
      splits.push(hit.end);
      i = hit.end - 1;
    }
  }

  // 3. Pick the sentence interval [sStart, sEnd] containing relClick
  let sStart = 0;
  let sEnd = para.length;
  for (const endPos of splits) {
    if (relClick < endPos) {
      sEnd = endPos;
      break;
    }
    // If click landed on whitespace right after this sentence's punctuation,
    // advance start to the next sentence unless there are no non-space chars left.
    let nextNonSpace = endPos;
    while (nextNonSpace < para.length && /\s/.test(para[nextNonSpace])) nextNonSpace++;
    if (nextNonSpace >= para.length) {
      sEnd = endPos;
      break;
    }
    if (relClick < nextNonSpace) {
      // Clicked in the space right between sentences -> pick the sentence to the left
      sEnd = endPos;
      break;
    }
    sStart = nextNonSpace;
  }

  // 4. Trim whitespace
  while (sStart < sEnd && /\s/.test(para[sStart])) sStart++;
  while (sEnd > sStart && /\s/.test(para[sEnd - 1])) sEnd--;

  // 5. Fallback cap for giant unpunctuated blocks (slides, tables, OCR dumps)
  if (sEnd - sStart > 650) {
    let winStart = Math.max(sStart, relClick - 260);
    let winEnd = Math.min(sEnd, relClick + 260);
    while (winStart > sStart && !/\s/.test(para[winStart - 1])) winStart--;
    while (winEnd < sEnd && !/\s/.test(para[winEnd])) winEnd++;
    sStart = winStart;
    sEnd = winEnd;
    while (sStart < sEnd && /\s/.test(para[sStart])) sStart++;
    while (sEnd > sStart && /\s/.test(para[sEnd - 1])) sEnd--;
  }

  return { start: paraStart + sStart, end: paraStart + sEnd };
}

/**
 * Given a click at viewport coordinates (clientX, clientY) inside a PDF page slot,
 * extract the full sentence under the pointer along with its normalized highlight rects.
 */
export function extractSentenceAtPoint(slotEl: HTMLElement, clientX: number, clientY: number): ExtractedSentence | null {
  const page = Number(slotEl.dataset.slot);
  if (!Number.isFinite(page) || page < 1) return null;

  const textLayer = slotEl.querySelector<HTMLElement>(".react-pdf__Page__textContent");
  if (!textLayer) return null;

  const hit = caretAtPoint(clientX, clientY);
  if (!hit || !textLayer.contains(hit.node)) return null;
  if (!pointNearTextNode(hit.node, hit.offset, clientX, clientY)) return null;

  // Walk all visible text nodes in DOM order and assemble a virtual page string
  const walker = document.createTreeWalker(textLayer, NodeFilter.SHOW_TEXT);
  const probe = document.createRange();
  const segs: TextSeg[] = [];
  let full = "";
  let clickedSegIndex = -1;

  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    if (!n.data.length) continue;
    const rect = textNodeRect(n, probe);
    if (rect.width <= 0 && rect.height <= 0) continue;

    if (segs.length > 0) {
      const prev = segs[segs.length - 1];
      full += separatorBetween(prev.text, prev.rect, n.data, rect);
    }

    const start = full.length;
    full += n.data;
    const end = full.length;

    if (n === hit.node) clickedSegIndex = segs.length;
    segs.push({ node: n, text: n.data, start, end, rect });
  }

  if (clickedSegIndex === -1 || segs.length === 0) return null;

  const clickedSeg = segs[clickedSegIndex];
  const clickPos = clickedSeg.start + Math.max(0, Math.min(clickedSeg.text.length, hit.offset));

  let { start: sentStart, end: sentEnd } = findSentenceBounds(full, clickPos);
  let rawText = full.slice(sentStart, sentEnd).replace(/\s+/g, " ").trim();

  // If sentence bounds yielded < 2 chars, fall back to the clicked text segment
  if (rawText.length < 2) {
    sentStart = clickedSeg.start;
    sentEnd = clickedSeg.end;
    rawText = clickedSeg.text.replace(/\s+/g, " ").trim();
    if (rawText.length < 2) return null;
  }

  // Map [sentStart, sentEnd] back to DOM Text nodes
  const firstSeg = segs.find((s) => s.end > sentStart);
  let lastSeg: TextSeg | undefined;
  for (let i = segs.length - 1; i >= 0; i--) {
    if (segs[i].start < sentEnd) {
      lastSeg = segs[i];
      break;
    }
  }
  if (!firstSeg || !lastSeg) return null;

  const range = document.createRange();
  const startOffset = Math.max(0, Math.min(firstSeg.node.data.length, sentStart - firstSeg.start));
  const endOffset = Math.max(0, Math.min(lastSeg.node.data.length, sentEnd - lastSeg.start));
  range.setStart(firstSeg.node, startOffset);
  range.setEnd(lastSeg.node, endOffset);

  const box = slotEl.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return null;

  const clientRects = Array.from(range.getClientRects()).filter(
    (r) => r.width > 1 && r.height > 1 && r.top >= box.top - 2 && r.bottom <= box.bottom + 2,
  );
  if (clientRects.length === 0) return null;

  const rects = mergeRects(
    clientRects.map((r) => ({
      x: (r.left - box.left) / box.width,
      y: (r.top - box.top) / box.height,
      w: r.width / box.width,
      h: r.height / box.height,
    })),
  );
  if (rects.length === 0) return null;

  // Compute tight screen bounds across all client rects
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const r of clientRects) {
    if (r.left < left) left = r.left;
    if (r.top < top) top = r.top;
    if (r.right > right) right = r.right;
    if (r.bottom > bottom) bottom = r.bottom;
  }

  // Clean up hyphenated line breaks in the returned sentence text
  const cleanText = rawText.replace(/([a-z])-\s+([a-z])/g, "$1$2").slice(0, 8000);
  const anchor = rects[0];
  const key = `${page}:${Math.round(anchor.y * 500)}:${Math.round(anchor.x * 500)}:${cleanText.slice(0, 48)}`;

  return {
    key,
    page,
    text: cleanText,
    rects,
    bounds: { left, top, right, bottom, width: right - left, height: bottom - top },
  };
}
