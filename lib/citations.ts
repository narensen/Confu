// Citations in the styles different fields ask for, from what Confu knows about
// a paper. All local. lib/bibtex.ts still writes the BibTeX (and its keys, which
// related-work drafts cite with); this adds the rest.
//
// Titles are left as published: turning one into sentence case would lower-case
// names and acronyms it can't recognise.

import { toBibtex, type BibPaper } from "@/lib/bibtex";

export const CITE_STYLES = [
  { id: "apa", label: "APA 7", hint: "Psychology, education, social sciences", ext: "txt", type: "text/plain" },
  { id: "mla", label: "MLA 9", hint: "Literature, languages, arts", ext: "txt", type: "text/plain" },
  { id: "chicago", label: "Chicago", hint: "History, humanities (bibliography style)", ext: "txt", type: "text/plain" },
  { id: "vancouver", label: "Vancouver", hint: "Medicine, nursing, life sciences", ext: "txt", type: "text/plain" },
  { id: "ama", label: "AMA 11", hint: "Medicine, pharmacy, health", ext: "txt", type: "text/plain" },
  { id: "ieee", label: "IEEE", hint: "Engineering, computer science", ext: "txt", type: "text/plain" },
  { id: "bibtex", label: "BibTeX", hint: "LaTeX and Overleaf", ext: "bib", type: "application/x-bibtex" },
  { id: "ris", label: "RIS", hint: "Zotero, EndNote, Mendeley", ext: "ris", type: "application/x-research-info-systems" },
] as const;

export type CiteStyle = (typeof CITE_STYLES)[number]["id"];

export const isCiteStyle = (v: unknown): v is CiteStyle => CITE_STYLES.some((s) => s.id === v);

// Numbered styles keep the order of the papers; the others go by name.
const NUMBERED = new Set<CiteStyle>(["vancouver", "ama", "ieee"]);

/* ---------------------------------------------------------------- names */

type Name = { family: string; given: string; group: boolean };

const GROUP =
  /\b(group|collaborati(?:on|ve)|consortium|organi[sz]ation|team|committee|commission|court|institutes?|universit(?:y|ies)|association|council|ministry|department|society|network|investigators|agency|bureau|centre|center|foundation|initiative|project|bank|fund|board|congress|parliament|government)\b/i;
const PARTICLE = /^(van|von|der|den|de|del|della|di|da|dos|du|la|le|ter|ten|bin|ibn|al|el)$/i;
const SUFFIX = /^(jr|sr|ii|iii|iv)\.?$/i;

export function parseName(raw: string): Name {
  const name = raw.replace(/\s+/g, " ").trim();
  if (GROUP.test(name)) return { family: name, given: "", group: true };
  if (name.includes(",")) {
    const [family, ...given] = name.split(",");
    return { family: family.trim(), given: given.join(" ").trim(), group: false };
  }
  const parts = name.split(" ");
  if (parts.length === 1) return { family: name, given: "", group: false };
  let suffix = "";
  if (parts.length > 2 && SUFFIX.test(parts[parts.length - 1])) suffix = ` ${parts.pop()}`;
  // "Horby P", "Lim WS": PubMed's short form.
  const last = parts[parts.length - 1];
  if (/^[A-Z]{1,3}$/.test(last) && !/^[A-Z.]+$/.test(parts[0])) {
    return { family: parts.slice(0, -1).join(" ") + suffix, given: [...last].join(" "), group: false };
  }
  let i = parts.length - 1;
  while (i > 1 && PARTICLE.test(parts[i - 1])) i--;
  return { family: parts.slice(i).join(" ") + suffix, given: parts.slice(0, i).join(" "), group: false };
}

const initialsOf = (given: string) =>
  given
    .split(/\s+/)
    .filter(Boolean)
    // "Jean-Pierre" is J.-P.
    .map((w) =>
      w
        .split("-")
        .map((x) => x.replace(/^[^\p{L}]+/u, "")[0]?.toUpperCase())
        .filter(Boolean)
        .map((c) => `${c}.`)
        .join("-"),
    )
    .filter(Boolean);

const familyFirst = (n: Name) => (n.given ? `${n.family}, ${n.given}` : n.family);
const givenFirst = (n: Name) => (n.given ? `${n.given} ${n.family}` : n.family);
const apaName = (n: Name) => (n.given ? `${n.family}, ${initialsOf(n.given).join(" ")}` : n.family);
const ieeeName = (n: Name) => (n.given ? `${initialsOf(n.given).join(" ")} ${n.family}` : n.family);
const vancouverName = (n: Name) => (n.given ? `${n.family} ${initialsOf(n.given).join("").replace(/[.-]/g, "")}` : n.family);

const and = (list: string[], word: string) => (list.length < 2 ? (list[0] ?? "") : list.length === 2 ? `${list[0]} ${word} ${list[1]}` : `${list.slice(0, -1).join(", ")}, ${word} ${list[list.length - 1]}`);

/* --------------------------------------------------------------- styles */

// Italics travel as two private-use characters, so a title with * or _ in it is safe.
const I0 = "\uE000";
const I1 = "\uE001";
const it = (s: string) => `${I0}${s}${I1}`;
const stop = (s: string) => (/[.?!]\uE001?$/.test(s) ? s : `${s}.`);
// A title inside quotes already ending in ? or ! takes no extra mark.
const quoted = (title: string, mark: string) => `“${title.replace(/“|”/g, "'")}${/[?!]$/.test(title) ? "" : mark}”`;

type Parts = { title: string; names: Name[]; year: string; venue: string | null; volume: string | null; issue: string | null; pages: string | null; arxiv: string | null; doi: string | null; link: string | null; pmid: string | null };

function partsOf(p: BibPaper): Parts {
  const venue = p.venue?.trim() || null;
  // An arXiv preprint that later came out in a journal is cited as the journal article.
  const arxiv = p.arxiv_id && (!venue || /arxiv/i.test(venue)) ? p.arxiv_id : null;
  const doi = p.doi ? p.doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "") : arxiv ? `10.48550/arXiv.${arxiv}` : null;
  return {
    title: p.title.replace(/\s+/g, " ").trim().replace(/\.$/, ""),
    names: (p.authors ?? []).filter((a) => a.trim()).map(parseName),
    year: p.year ? String(p.year) : "",
    venue,
    volume: p.volume?.trim() || null,
    issue: p.issue?.trim() || null,
    pages: p.pages?.trim().replace(/\s*[-–]+\s*/g, "–") || null,
    arxiv,
    doi,
    link: doi ? `https://doi.org/${doi}` : p.url || (p.arxiv_id ? `https://arxiv.org/abs/${p.arxiv_id}` : null),
    pmid: p.pmid ?? null,
  };
}

function apa(p: Parts): string {
  const n = p.names.map(apaName);
  const who = n.length > 20 ? `${n.slice(0, 19).join(", ")}, . . . ${n[n.length - 1]}` : n.length === 2 ? `${n[0]}, & ${n[1]}` : and(n, "&");
  const date = `(${p.year || "n.d."}).`;
  const lead = who ? `${stop(who)} ${date}` : "";
  // Preprints: the title is in italics and the number goes after it.
  if (p.arxiv) return [lead || `${it(p.title)} (arXiv:${p.arxiv}). ${date}`, lead && `${it(p.title)} (arXiv:${p.arxiv}).`, "arXiv.", p.link].filter(Boolean).join(" ");
  const source = p.venue ? `${it(p.venue)}${p.volume ? `, ${it(p.volume)}` : ""}${p.issue ? `${p.volume ? "" : ", "}(${p.issue})` : ""}${p.pages ? `, ${p.pages}` : ""}.` : "";
  const title = stop(p.venue ? p.title : it(p.title));
  return [lead || `${title} ${date}`, lead && title, source, p.link].filter(Boolean).join(" ");
}

function mla(p: Parts): string {
  const [a, b] = p.names;
  const who = !a ? "" : p.names.length === 1 ? familyFirst(a) : p.names.length === 2 ? `${familyFirst(a)}, and ${givenFirst(b)}` : `${familyFirst(a)}, et al`;
  const range = p.pages ? `${/[–,]/.test(p.pages) ? "pp." : "p."} ${p.pages}` : null;
  const source = [it(p.arxiv ? "arXiv" : (p.venue ?? "")), p.volume && `vol. ${p.volume}`, p.issue && `no. ${p.issue}`, p.year, range, p.arxiv && !p.doi ? `arXiv:${p.arxiv}` : null, p.link?.replace(/^https?:\/\/(?=doi\.org)/, "")];
  return [who && stop(who), quoted(p.title, "."), stop(source.filter((x) => x && x !== it("")).join(", "))].filter(Boolean).join(" ");
}

function chicago(p: Parts): string {
  const n = p.names;
  // 18th edition: more than six authors are cut to three and "et al."
  const shown = n.length > 6 ? n.slice(0, 3) : n;
  const names = shown.map((x, i) => (i === 0 ? familyFirst(x) : givenFirst(x)));
  const who = n.length > 6 ? `${names.join(", ")}, et al` : names.length === 2 ? `${names[0]}, and ${names[1]}` : and(names, "and");
  const lead = [who && stop(who), quoted(p.title, ".")].filter(Boolean).join(" ");
  if (p.arxiv) return [lead, `Preprint, arXiv${p.year ? `, ${p.year}` : ""}.`, p.link && stop(p.link)].filter(Boolean).join(" ");
  const date = p.year ? (p.volume || p.issue ? ` (${p.year})` : `, ${p.year}`) : "";
  const source = p.venue ? `${it(p.venue)}${p.volume ? ` ${p.volume}` : ""}${p.issue ? `, no. ${p.issue}` : ""}${date}${p.pages ? `: ${p.pages}` : ""}.` : p.year ? `${p.year}.` : "";
  return [lead, source, p.link && stop(p.link)].filter(Boolean).join(" ");
}

function vancouver(p: Parts, ama: boolean): string {
  const n = p.names.map(vancouverName);
  // Over six authors: Vancouver keeps six, AMA keeps three.
  const who = n.length > 6 ? `${n.slice(0, ama ? 3 : 6).join(", ")}, et al` : n.join(", ");
  const venue = p.arxiv ? "arXiv" : p.venue;
  const where = `${p.volume ?? ""}${p.issue ? `(${p.issue})` : ""}${p.pages ? `:${p.pages.replace(/–/g, "-")}` : ""}`;
  const source = venue ? `${ama ? it(venue) : venue}.` : "";
  const date = p.year ? `${p.year}${where ? `;${where}` : ""}.` : where ? `${where}.` : "";
  const end = p.doi ? (ama ? `doi:${p.doi}` : `doi: ${p.doi}`) : p.link;
  return [who && stop(who), stop(p.title), source, date, end, !ama && p.pmid ? `PMID: ${p.pmid}.` : ""]
    .filter(Boolean)
    .join(" ")
    .replace(/(doi: \S+) PMID/, "$1. PMID");
}

function ieee(p: Parts): string {
  const n = p.names.map(ieeeName);
  const who = n.length > 6 ? `${n[0]} et al.` : and(n, "and");
  const source = p.arxiv
    ? [`arXiv:${p.arxiv}`]
    : [p.venue && it(p.venue), p.volume && `vol. ${p.volume}`, p.issue && `no. ${p.issue}`, p.pages && `${/[–,]/.test(p.pages) ? "pp." : "p."} ${p.pages}`];
  const rest = [...source, p.year, p.doi && !p.arxiv ? `doi: ${p.doi}` : null].filter(Boolean).join(", ");
  return `${who ? `${who}, ` : ""}${quoted(p.title, ",")}${rest ? ` ${rest}.` : ""}${!p.doi && !p.arxiv && p.link ? ` [Online]. Available: ${p.link}` : ""}`;
}

function ris(b: BibPaper): string {
  const p = partsOf(b);
  const [start, end] = (p.pages ?? "").split("–");
  const lines: [string, string | null | undefined][] = [
    ["TY", p.arxiv || !p.venue ? "UNPB" : /bureau of economic research/i.test(p.venue) ? "RPRT" : "JOUR"],
    ...p.names.map((n): [string, string] => ["AU", familyFirst(n)]),
    ["TI", p.title],
    ["JO", p.arxiv ? "arXiv" : p.venue],
    ["VL", p.volume],
    ["IS", p.issue],
    ["SP", start],
    ["EP", end],
    ["PY", p.year],
    ["DO", p.doi],
    ["AN", p.pmid],
    ["UR", p.link],
  ];
  // Two spaces, a hyphen and a space: the format is strict about it.
  return `${lines
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}  - ${v}`)
    .join("\r\n")}\r\nER  - \r\n`;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export type Citation = { text: string; html: string };

function rendered(raw: string): Citation {
  return {
    text: raw.replace(/[\uE000\uE001]/g, ""),
    html: escapeHtml(raw).replace(/\uE000/g, "<i>").replace(/\uE001/g, "</i>"),
  };
}

// One paper in one style. html keeps the italics for pasting into Word or Docs.
export function cite(p: BibPaper, style: CiteStyle): Citation {
  switch (style) {
    case "bibtex": {
      const text = toBibtex([p]);
      return { text, html: `<pre>${escapeHtml(text)}</pre>` };
    }
    case "ris": {
      const text = ris(p);
      return { text, html: `<pre>${escapeHtml(text)}</pre>` };
    }
    case "apa":
      return rendered(apa(partsOf(p)));
    case "mla":
      return rendered(mla(partsOf(p)));
    case "chicago":
      return rendered(chicago(partsOf(p)));
    case "ieee":
      return rendered(ieee(partsOf(p)));
    default:
      return rendered(vancouver(partsOf(p), style === "ama"));
  }
}

// A whole reference list: numbered, or in alphabetical order, as the style asks.
export function citeAll(papers: BibPaper[], style: CiteStyle): Citation {
  if (style === "bibtex") {
    const text = `${toBibtex(papers)}\n`;
    return { text, html: `<pre>${escapeHtml(text)}</pre>` };
  }
  const list = papers.map((p) => cite(p, style));
  if (style === "ris") return { text: list.map((c) => c.text).join("\r\n"), html: list.map((c) => c.html).join("\n") };
  if (NUMBERED.has(style)) {
    const mark = (i: number) => (style === "ieee" ? `[${i + 1}]` : `${i + 1}.`);
    return { text: list.map((c, i) => `${mark(i)} ${c.text}`).join("\n"), html: list.map((c, i) => `<p>${mark(i)} ${c.html}</p>`).join("\n") };
  }
  list.sort((a, b) => a.text.replace(/^[“"]/, "").localeCompare(b.text.replace(/^[“"]/, "")));
  return { text: list.map((c) => c.text).join("\n\n"), html: list.map((c) => `<p>${c.html}</p>`).join("\n") };
}
