// PDF image occlusion, made in the browser: the boxes a student drew over
// labels, answers or steps become Anki cards. Each card shows the figure with
// every box covered and one of them asked for; the back uncovers that one.
// Pictures travel inside the file as data URLs, so there's nothing else to import.
import { clozeField, splitCloze } from "@/lib/cloze";
import type { PaperIndex } from "@/lib/pdf/paper-index";
import type { Highlight, Rect } from "@/lib/types";

// A box drawn to hide something: a region with nothing saved about it.
export const isDrawnMask = (h: Highlight) => h.kind === "region" && !h.selected_text && !h.vlm_description && !h.note;

// The order boxes are read in: page, then top to bottom, then left to right.
// Boxes on roughly the same line count as one row.
export function readingOrder(highlights: Highlight[]): Highlight[] {
  const at = (h: Highlight) => h.rects[0] ?? { x: 0, y: 0, w: 0, h: 0 };
  return highlights
    .filter((h) => h.rects.length)
    .sort((a, b) => a.page_number - b.page_number || Math.round(at(a).y * 60) - Math.round(at(b).y * 60) || at(a).x - at(b).x);
}

const MAX_CARDS = 120;

const inside = (r: Rect, box: Rect) => {
  const x = r.x + r.w / 2;
  const y = r.y + r.h / 2;
  return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
};

function around(rects: Rect[]): Rect {
  const x0 = Math.max(0, Math.min(...rects.map((r) => r.x)) - 0.08);
  const y0 = Math.max(0, Math.min(...rects.map((r) => r.y)) - 0.06);
  const x1 = Math.min(1, Math.max(...rects.map((r) => r.x + r.w)) + 0.08);
  const y1 = Math.min(1, Math.max(...rects.map((r) => r.y + r.h)) + 0.06);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't draw that page"));
    img.src = src;
  });

function draw(img: HTMLImageElement, frame: Rect, hidden: Rect[], asked: Rect[], open: boolean): string {
  const scale = Math.min(1, 1000 / img.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.width * scale);
  canvas.height = Math.round(img.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn't draw that page");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const box = (r: Rect) =>
    [((r.x - frame.x) / frame.w) * canvas.width, ((r.y - frame.y) / frame.h) * canvas.height, (r.w / frame.w) * canvas.width, (r.h / frame.h) * canvas.height] as const;
  ctx.fillStyle = "#141413";
  for (const r of hidden) ctx.fillRect(...box(r));
  for (const r of asked) {
    const [x, y, w, h] = box(r);
    if (!open) {
      ctx.fillStyle = "#ffc22e";
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = "#141413";
      ctx.font = `600 ${Math.max(11, Math.min(26, h * 0.7))}px sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("?", x + w / 2, y + h / 2);
    }
    ctx.strokeStyle = "#141413";
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
  }
  return canvas.toDataURL("image/jpeg", 0.82);
}

const cell = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\s+/g, " ").trim();

// The Anki import file (File → Import), or null when there's nothing to ask.
export async function occlusionDeck(input: {
  title: string;
  highlights: Highlight[];
  index: PaperIndex | null;
  crop: (page: number, rect: Rect) => Promise<string | null>;
  pageText: (page: number) => Promise<string>;
}): Promise<{ file: string; pictures: number; clozes: number } | null> {
  const rows: string[] = [];
  const ordered = readingOrder(input.highlights);
  const slug = input.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "pdf";
  const where = (page: number) => `<br><small>${cell(input.title)} · p. ${page}</small>`;

  // Boxes over the same figure share a picture; the rest of a page's boxes share one.
  const groups = new Map<string, { page: number; frame: Rect | null; label: string; masks: Highlight[] }>();
  for (const h of ordered.filter(isDrawnMask).slice(0, MAX_CARDS)) {
    const figures = input.index ? [...input.index.figures.values(), ...input.index.tables.values(), ...input.index.callouts.values()] : [];
    const fig = figures.find((f) => f.page === h.page_number && inside(h.rects[0], f.rect));
    const key = fig ? fig.id : `page:${h.page_number}`;
    const group = groups.get(key) ?? { page: h.page_number, frame: fig?.rect ?? null, label: fig?.label ?? "", masks: [] };
    group.masks.push(h);
    groups.set(key, group);
  }
  let pictures = 0;
  for (const g of groups.values()) {
    const all = g.masks.flatMap((m) => m.rects);
    const near = around(all);
    // Never cut a box that hangs over the figure's edge.
    const frame = g.frame
      ? (() => {
          const x = Math.min(g.frame.x, near.x);
          const y = Math.min(g.frame.y, near.y);
          return { x, y, w: Math.max(g.frame.x + g.frame.w, near.x + near.w) - x, h: Math.max(g.frame.y + g.frame.h, near.y + near.h) - y };
        })()
      : near;
    const src = await input.crop(g.page, frame);
    if (!src) continue;
    const img = await loadImage(src);
    for (const m of g.masks) {
      const others = g.masks.filter((o) => o !== m).flatMap((o) => o.rects);
      const front = draw(img, frame, others, m.rects, false);
      const back = draw(img, frame, others, m.rects, true);
      const ask = g.label ? `What's under the marked box in ${cell(g.label)}?` : "What's under the marked box?";
      rows.push(`Basic\t${ask}<br><img src="${front}">${where(g.page)}\t<img src="${back}">${where(g.page)}\tconfu::${slug} confu::image-occlusion`);
      pictures++;
    }
  }

  let clozes = 0;
  const texts = new Map<number, string>();
  for (const h of ordered.filter((x) => x.kind === "text" && x.selected_text)) {
    if (!texts.has(h.page_number)) texts.set(h.page_number, await input.pageText(h.page_number).catch(() => ""));
    const cloze = splitCloze(texts.get(h.page_number) ?? "", h.selected_text ?? "");
    if (!cloze) continue;
    const extra = [h.note ? cell(h.note) : "", `<small>${cell(input.title)} · p. ${h.page_number}</small>`].filter(Boolean).join("<br>");
    rows.push(`Cloze\t${clozeField(cloze, cell)}\t${extra}\tconfu::${slug} confu::cloze`);
    clozes++;
  }
  if (!rows.length) return null;
  return { file: ["#separator:tab", "#html:true", "#notetype column:1", "#tags column:4", ...rows].join("\n"), pictures, clozes };
}
