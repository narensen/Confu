import "server-only";
import { lookup } from "node:dns/promises";
import { createClient as createSupabase, type SupabaseClient } from "@supabase/supabase-js";
import net from "node:net";

// Scholarly lookups for paper sessions.
//   arXiv IDs -> arXiv API (authoritative)
//   DOIs      -> Crossref (authoritative); open-access PDFs from Semantic Scholar / OpenAlex
//   PMIDs, PMCIDs -> Europe PMC; PDFs from PubMed Central's open-access bucket
//   bioRxiv, medRxiv, chemRxiv, PsyArXiv/OSF, SSRN, NBER links -> their DOI
//   search, citations -> Semantic Scholar when reachable (set SEMANTIC_SCHOLAR_API_KEY:
//                        the shared anonymous pool is often rate-limited), else arXiv + OpenAlex
//                        (set OPENALEX_API_KEY: keyless requests share a tiny per-IP daily budget).
// OpenAlex sometimes merges records wrongly (a famous paper's record can carry
// another paper's title), so its metadata is only trusted when the title matches.

export type PaperMeta = {
  title: string;
  authors: string[];
  year: number | null;
  venue: string | null;
  abstract: string | null;
  doi: string | null;
  arxiv_id: string | null;
  url: string; // landing page
  pdf_url: string | null; // open-access PDF, if known
  cited_by?: number | null;
  pmid?: string | null;
  pmcid?: string | null;
  // For citations (lib/citations.ts), when the source gives them.
  volume?: string | null;
  issue?: string | null;
  pages?: string | null;
};

const UA = `Confu/1.0 (research reading assistant${process.env.OPENALEX_MAILTO ? `; mailto:${process.env.OPENALEX_MAILTO}` : ""})`;
const TIMEOUT = 15_000;

/* ------------------------------------------------------------- identifiers */

export type Identifier =
  | { kind: "arxiv"; id: string }
  | { kind: "doi"; doi: string; pdf?: string } // pdf: where this server keeps it, tried when nothing better is known
  | { kind: "pmid"; id: string }
  | { kind: "pmcid"; id: string } // with its PMC prefix
  | { kind: "epmc"; source: string; id: string } // any other Europe PMC record, e.g. a preprint (PPR)
  | { kind: "chemrxiv"; item: string } // an article page without its DOI in the link
  | { kind: "pdf"; url: string }
  | { kind: "query"; q: string };

const ARXIV_NEW = /(\d{4}\.\d{4,5})(v\d+)?/;
const ARXIV_OLD = /([a-z-]+(?:\.[A-Z]{2})?\/\d{7})(v\d+)?/i;
const DOI = /\b(10\.\d{4,9}\/[^\s"<>]+)/i;

// OSF hosts many preprint servers; each has its own DOI prefix.
const OSF_PREFIX: Record<string, string> = { psyarxiv: "10.31234", socarxiv: "10.31235", osf: "10.31219", edarxiv: "10.35542", metaarxiv: "10.31222", lawarxiv: "10.31228" };

function hostOf(input: string): string {
  try {
    return new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

// A preprint server's or index's link or ID, turned into something the free
// scholarly databases know.
function parseServer(input: string): Identifier | null {
  const pmid = input.match(/^(?:pmid|pubmed)\s*:?\s*(\d{1,8})$/i) ?? input.match(/^(\d{7,8})$/);
  if (pmid) return { kind: "pmid", id: pmid[1] };
  const pmc = input.match(/^(?:pmcid\s*:?\s*)?(PMC\d{3,9})(?:\.\d+)?$/i) ?? input.match(/^pmcid\s*:?\s*(\d{3,9})$/i);
  if (pmc) return { kind: "pmcid", id: `PMC${pmc[1].replace(/^PMC/i, "")}` };
  const ssrnId = input.match(/^ssrn\s*:?\s*(\d{4,9})$/i);
  if (ssrnId) return { kind: "doi", doi: `10.2139/ssrn.${ssrnId[1]}` };
  const nberId = input.match(/^nber\s*:?\s*(?:working paper\s*(?:no\.?\s*)?)?w?(\d{1,6})$/i);
  if (nberId) return nber(nberId[1]);

  if (!/^(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+\//i.test(input)) return null;
  const host = hostOf(input);
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`);

  if (on("ncbi.nlm.nih.gov") || on("europepmc.org")) {
    const inPmc = input.match(/\b(PMC\d{3,9})\b/i);
    if (inPmc) return { kind: "pmcid", id: inPmc[1].toUpperCase() };
    const inPubmed = input.match(/(?:pubmed\.ncbi\.nlm\.nih\.gov|\/pubmed|\/MED)\/(\d{1,8})\b/i);
    if (inPubmed) return { kind: "pmid", id: inPubmed[1] };
    const other = input.match(/\/(?:article|abstract)\/([A-Z]{2,4})\/([A-Z0-9]+)/i);
    if (other) return { kind: "epmc", source: other[1].toUpperCase(), id: other[2].toUpperCase() };
  }
  if (on("biorxiv.org") || on("medrxiv.org")) {
    const m = input.match(/(10\.\d{4,9}\/[\d.]+\d)(v\d+)?/);
    if (m) return { kind: "doi", doi: m[1], pdf: `https://www.${on("medrxiv.org") ? "medrxiv" : "biorxiv"}.org/content/${m[1]}${m[2] ?? "v1"}.full.pdf` };
  }
  if (on("chemrxiv.org")) {
    const doi = input.match(DOI);
    if (doi) return { kind: "doi", doi: doi[1].replace(/[?#].*$/, "") };
    const item = input.match(/article-details\/([a-f0-9]{16,32})/i);
    if (item) return { kind: "chemrxiv", item: item[1] };
  }
  if (on("psyarxiv.com") || on("osf.io")) {
    const doi = input.match(/10\.\d{4,9}\/osf\.io\/([a-z0-9]{5})(?:_v\d+)?/i);
    const m = doi ? null : input.match(/osf\.io\/preprints\/(?:([a-z]+)\/)?([a-z0-9]{5})(?:_v\d+)?(?=[/?#]|$)/i) ?? input.match(/(psyarxiv)\.com\/([a-z0-9]{5})(?=[/?#]|$)/i);
    const id = (doi?.[1] ?? m?.[2])?.toLowerCase();
    if (id) return { kind: "doi", doi: doi ? doi[0] : `${OSF_PREFIX[m?.[1]?.toLowerCase() ?? "osf"] ?? OSF_PREFIX.osf}/osf.io/${id}`, pdf: `https://osf.io/${id}/download` };
  }
  if (on("ssrn.com")) {
    const m = input.match(/abstract(?:_?id)?=(\d{4,9})/i) ?? input.match(/ssrn\.(\d{4,9})/i);
    if (m) return { kind: "doi", doi: `10.2139/ssrn.${m[1]}` };
  }
  if (on("nber.org")) {
    const m = input.match(/\/(?:papers|working_papers)\/w(\d{1,6})\b/i);
    if (m) return nber(m[1]);
  }
  return null;
}

const nber = (n: string): Identifier => ({ kind: "doi", doi: `10.3386/w${n}`, pdf: `https://www.nber.org/system/files/working_papers/w${n}/w${n}.pdf` });

export function parseIdentifier(raw: string): Identifier {
  const input = raw.trim().replace(/[.,;]+$/, "");
  const arxivDoi = input.match(/10\.48550\/arxiv\.(\d{4}\.\d{4,5})/i);
  if (arxivDoi) return { kind: "arxiv", id: arxivDoi[1] };

  if (/arxiv\.org\/(abs|pdf|html)\//i.test(input) || /^arxiv:/i.test(input)) {
    const m = input.match(ARXIV_NEW) ?? input.match(ARXIV_OLD);
    if (m) return { kind: "arxiv", id: m[1] };
  }
  if (/^\d{4}\.\d{4,5}(v\d+)?$/.test(input)) return { kind: "arxiv", id: input.replace(/v\d+$/, "") };

  const server = parseServer(input);
  if (server) return server;

  const doi = input.match(DOI);
  if (doi) return { kind: "doi", doi: safeDecode(doi[1]).replace(/[)\].]+$/, "") };

  if (/^https?:\/\//i.test(input)) {
    if (/\.pdf($|[?#])/i.test(input)) return { kind: "pdf", url: input };
    return { kind: "query", q: input }; // unknown page; try it as a search
  }
  return { kind: "query", q: input };
}

function safeDecode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s; // a stray % in a pasted link
  }
}

/* ------------------------------------------------------------------ fetch */

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT) });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

const decodeXml = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const tag = (xml: string, name: string) => {
  const m = xml.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
  return m ? decodeXml(m[1]) : null;
};

/* ------------------------------------------------------------------ arXiv */

function parseArxivEntry(entry: string): PaperMeta | null {
  const idUrl = tag(entry, "id");
  const title = tag(entry, "title");
  if (!idUrl || !title || /^Error$/i.test(title)) return null;
  const id = (idUrl.match(ARXIV_NEW) ?? idUrl.match(ARXIV_OLD))?.[1] ?? null;
  if (!id) return null;
  const authors = [...entry.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((m) => decodeXml(m[1]));
  const published = tag(entry, "published");
  return {
    title,
    authors,
    year: published ? Number(published.slice(0, 4)) : null,
    venue: tag(entry, "arxiv:journal_ref") ?? "arXiv",
    abstract: tag(entry, "summary"),
    doi: tag(entry, "arxiv:doi"),
    arxiv_id: id,
    url: `https://arxiv.org/abs/${id}`,
    pdf_url: `https://arxiv.org/pdf/${id}`,
  };
}

async function arxivQuery(params: string, retry = true): Promise<PaperMeta[]> {
  try {
    const res = await fetch(`https://export.arxiv.org/api/query?${params}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(TIMEOUT) });
    // arXiv asks for one request every few seconds; wait once and retry.
    if (res.status === 429 && retry) {
      await new Promise((r) => setTimeout(r, 3500));
      return arxivQuery(params, false);
    }
    if (!res.ok) return [];
    const xml = await res.text();
    return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map((m) => parseArxivEntry(m[1])).filter((p): p is PaperMeta => Boolean(p));
  } catch {
    return [];
  }
}

export async function arxivById(id: string) {
  return (await arxivQuery(`id_list=${encodeURIComponent(id)}`))[0] ?? null;
}

/* --------------------------------------------------------------- OpenAlex */

type OAWork = {
  id: string;
  display_name: string | null;
  publication_year: number | null;
  cited_by_count: number | null;
  doi: string | null;
  authorships?: { author: { display_name: string } }[];
  primary_location?: { source?: { display_name?: string } | null; landing_page_url?: string | null } | null;
  best_oa_location?: { pdf_url?: string | null; landing_page_url?: string | null } | null;
  locations?: { landing_page_url?: string | null }[];
  abstract_inverted_index?: Record<string, number[]> | null;
};

const OA_FIELDS = "id,display_name,publication_year,cited_by_count,doi,authorships,primary_location,best_oa_location,locations,abstract_inverted_index";
const oaUrl = (path: string, params: Record<string, string> = {}) => {
  const u = new URL(`https://api.openalex.org/${path}`);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("select", OA_FIELDS);
  if (process.env.OPENALEX_MAILTO) u.searchParams.set("mailto", process.env.OPENALEX_MAILTO);
  // Without a key, every app on the same IP shares one small daily budget.
  if (process.env.OPENALEX_API_KEY) u.searchParams.set("api_key", process.env.OPENALEX_API_KEY);
  return u.toString();
};

function abstractFrom(index: Record<string, number[]> | null | undefined): string | null {
  if (!index) return null;
  const words: string[] = [];
  for (const [word, positions] of Object.entries(index)) for (const p of positions) words[p] = word;
  return words.join(" ").trim() || null;
}

function fromOpenAlex(w: OAWork): PaperMeta {
  const arxivLoc = w.locations?.find((l) => l.landing_page_url?.includes("arxiv.org"))?.landing_page_url;
  const arxiv_id = arxivLoc ? ((arxivLoc.match(ARXIV_NEW) ?? arxivLoc.match(ARXIV_OLD))?.[1] ?? null) : null;
  const doi = w.doi ? w.doi.replace(/^https?:\/\/doi\.org\//, "") : null;
  return {
    title: w.display_name ?? "Untitled",
    authors: (w.authorships ?? []).map((a) => a.author.display_name),
    year: w.publication_year,
    venue: w.primary_location?.source?.display_name ?? null,
    abstract: abstractFrom(w.abstract_inverted_index),
    doi,
    arxiv_id,
    url: arxiv_id ? `https://arxiv.org/abs/${arxiv_id}` : doi ? `https://doi.org/${doi}` : (w.primary_location?.landing_page_url ?? w.id),
    pdf_url: w.best_oa_location?.pdf_url ?? (arxiv_id ? `https://arxiv.org/pdf/${arxiv_id}` : null),
    cited_by: w.cited_by_count,
  };
}

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Every word of a (shortened or partial) title appears in the full one.
export function titleWithin(part: string, full: string) {
  const words = norm(part).split(" ").filter(Boolean);
  const all = new Set(norm(full).split(" "));
  return words.length >= 2 && words.every((w) => all.has(w));
}

export function sameTitle(a: string, b: string) {
  const x = new Set(norm(a).split(" "));
  const y = new Set(norm(b).split(" "));
  const inter = [...x].filter((t) => y.has(t)).length;
  return inter / Math.max(x.size, y.size, 1) >= 0.8;
}

// The OpenAlex record for a known paper, verified by title.
async function openAlexWorkFor(meta: { title: string; doi?: string | null }): Promise<OAWork | null> {
  if (meta.doi) {
    const w = await getJson<OAWork>(oaUrl(`works/doi:${meta.doi}`));
    if (w?.display_name && sameTitle(w.display_name, meta.title)) return w;
  }
  const found = await getJson<{ results: OAWork[] }>(oaUrl("works", { search: meta.title, per_page: "5" }));
  return (
    (found?.results ?? [])
      .filter((w) => w.display_name && sameTitle(w.display_name, meta.title))
      .sort((a, b) => (b.cited_by_count ?? 0) - (a.cited_by_count ?? 0))[0] ?? null
  );
}

/* -------------------------------------------------------- Semantic Scholar */

type S2Paper = {
  paperId: string;
  title: string | null;
  year: number | null;
  venue?: string | null;
  abstract?: string | null;
  citationCount?: number | null;
  authors?: { name: string }[];
  externalIds?: { ArXiv?: string; DOI?: string } | null;
  openAccessPdf?: { url?: string | null } | null;
};

const S2_FIELDS = "title,year,venue,abstract,citationCount,authors,externalIds,openAccessPdf";

// A Semantic Scholar key allows one request per second across all of
// Confu's servers. Each request reserves a slot in a queue shared through the
// database (take_s2_slot, migration 0016) and waits its turn, so concurrent
// users are served ~1.1 s apart instead of being refused. Without that
// migration, requests are spaced per server instance instead. Without a key
// the shared anonymous pool is used as-is, and a 429 just means "fall back".
let queue: SupabaseClient | null = null;
let localNext = 0;

// Milliseconds to wait for our slot, or null to skip Semantic Scholar now
// (queue over 15 s long: another source is faster than making someone wait).
async function s2Slot(): Promise<number | null> {
  queue ??= createSupabase(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await queue.rpc("take_s2_slot");
  if (!error && typeof data === "number") return data < 0 ? null : data;
  const wait = Math.max(0, localNext - Date.now());
  localNext = Math.max(Date.now(), localNext) + 1100;
  return wait;
}

async function s2Fetch(path: string, init: RequestInit = {}): Promise<Response | null> {
  const key = process.env.SEMANTIC_SCHOLAR_API_KEY?.trim();
  for (let attempt = 0; attempt < (key ? 2 : 1); attempt++) {
    if (key) {
      const wait = await s2Slot().catch(() => 0);
      if (wait === null) return null; // long queue: use the fallback sources
      if (wait) await new Promise((r) => setTimeout(r, wait));
    }
    try {
      const res = await fetch(`https://api.semanticscholar.org/graph/v1/${path}`, {
        ...init,
        headers: { "User-Agent": UA, ...(key ? { "x-api-key": key } : {}), ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(TIMEOUT),
      });
      if (res.status !== 429) return res;
    } catch {
      return null;
    }
  }
  return null;
}

// Semantic Scholar GET through the shared request queue (null when unavailable).
export async function s2<T>(path: string): Promise<T | null> {
  const res = await s2Fetch(path);
  return res?.ok ? ((await res.json()) as T) : null; // still limited -> callers fall back
}

function fromS2(p: S2Paper): PaperMeta {
  const arxiv_id = p.externalIds?.ArXiv ?? null;
  const doi = p.externalIds?.DOI ?? null;
  return {
    title: p.title ?? "Untitled",
    authors: (p.authors ?? []).map((a) => a.name),
    year: p.year,
    venue: p.venue || null,
    abstract: p.abstract ?? null,
    doi,
    arxiv_id,
    url: arxiv_id ? `https://arxiv.org/abs/${arxiv_id}` : doi ? `https://doi.org/${doi}` : `https://www.semanticscholar.org/paper/${p.paperId}`,
    pdf_url: p.openAccessPdf?.url || (arxiv_id ? `https://arxiv.org/pdf/${arxiv_id}` : null),
    cited_by: p.citationCount ?? null,
  };
}

const s2IdFor = (p: { arxiv_id?: string | null; doi?: string | null }) => (p.arxiv_id ? `arXiv:${p.arxiv_id}` : p.doi ? `DOI:${p.doi}` : null);

/* -------------------------------------------------------------- Europe PMC */

type EPMCResult = {
  id: string;
  pmid?: string;
  pmcid?: string;
  doi?: string;
  title?: string;
  authorString?: string;
  authorList?: { author?: { fullName?: string; firstName?: string; lastName?: string; collectiveName?: string }[] };
  pubYear?: string;
  journalInfo?: { volume?: string; issue?: string; journal?: { title?: string } };
  bookOrReportDetails?: { publisher?: string };
  pageInfo?: string;
  abstractText?: string;
  isOpenAccess?: string;
  hasPDF?: string;
  citedByCount?: number;
};

// PubMed Central's open-access articles, as files in its public bucket. The
// website itself refuses downloads from servers. Null when it isn't open access.
async function pmcPdf(pmcid: string): Promise<string | null> {
  const bucket = "https://pmc-oa-opendata.s3.amazonaws.com";
  try {
    const res = await fetch(`${bucket}/?list-type=2&prefix=${pmcid}.`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(TIMEOUT) });
    if (!res.ok) return null;
    const xml = await res.text();
    // Every version has a folder ("PMC123.2/PMC123.2.pdf"); the rest are supplements.
    const versions = [...xml.matchAll(/<Key>(PMC\d+\.(\d+)\/PMC\d+\.\2\.pdf)<\/Key>/g)].sort((a, b) => Number(b[2]) - Number(a[2]));
    return versions.length ? `${bucket}/${versions[0][1]}` : null;
  } catch {
    return null;
  }
}

async function europePmc(query: string): Promise<PaperMeta | null> {
  const params = new URLSearchParams({ query, format: "json", resultType: "core", pageSize: "1" });
  const data = await getJson<{ resultList?: { result?: EPMCResult[] } }>(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`);
  const r = data?.resultList?.result?.[0];
  if (!r?.title) return null;
  const clean = (s: string) => decodeXml(decodeXml(s).replace(/<[^>]+>/g, " "));
  const pmid = r.pmid ?? null;
  const pmcid = r.pmcid ?? null;
  const named = (r.authorList?.author ?? [])
    .map((a) => a.collectiveName ?? ([a.firstName, a.lastName].filter(Boolean).join(" ") || a.fullName || ""))
    .filter(Boolean);
  return {
    title: clean(r.title).replace(/\.$/, ""),
    authors: named.length ? named : (r.authorString ?? "").replace(/\.$/, "").split(/,\s*/).filter(Boolean),
    year: Number(r.pubYear) || null,
    venue: r.journalInfo?.journal?.title ?? r.bookOrReportDetails?.publisher ?? null,
    volume: r.journalInfo?.volume ?? null,
    issue: r.journalInfo?.issue ?? null,
    pages: r.pageInfo ?? null,
    abstract: r.abstractText ? clean(r.abstractText) : null,
    doi: r.doi ?? null,
    arxiv_id: null,
    pmid,
    pmcid,
    url: pmid ? `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` : pmcid ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/` : r.doi ? `https://doi.org/${r.doi}` : `https://europepmc.org/article/PPR/${r.id}`,
    pdf_url: pmcid ? ((await pmcPdf(pmcid)) ?? (r.isOpenAccess === "Y" && r.hasPDF === "Y" ? `https://europepmc.org/articles/${pmcid}?pdf=render` : null)) : null,
    cited_by: r.citedByCount ?? null,
  };
}

/* ---------------------------------------------------------------- Crossref */

function preprintServer(doi: string): string | null {
  const d = doi.toLowerCase();
  if (d.startsWith("10.26434/")) return "ChemRxiv";
  if (d.startsWith("10.31234/")) return "PsyArXiv";
  if (d.startsWith("10.31235/")) return "SocArXiv";
  if (d.startsWith("10.31219/")) return "OSF Preprints";
  if (d.startsWith("10.2139/ssrn")) return "SSRN Electronic Journal";
  if (d.startsWith("10.3386/w")) return "National Bureau of Economic Research";
  return null;
}

async function crossrefByDoi(doi: string): Promise<PaperMeta | null> {
  type CR = {
    message: {
      title?: string[];
      author?: { given?: string; family?: string; name?: string }[];
      issued?: { "date-parts"?: number[][] };
      "container-title"?: string[];
      abstract?: string;
      URL?: string;
      volume?: string;
      issue?: string;
      page?: string;
      publisher?: string;
      institution?: { name?: string }[];
      type?: string;
    };
  };
  const data = await getJson<CR>(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  const m = data?.message;
  if (!m?.title?.[0]) return null;
  return {
    title: decodeXml(m.title[0]),
    authors: (m.author ?? []).map((a) => a.name ?? [a.given, a.family].filter(Boolean).join(" ")),
    year: m.issued?.["date-parts"]?.[0]?.[0] ?? null,
    // Preprints and working papers have no journal; their server or institution stands in.
    venue: m["container-title"]?.[0] ? decodeXml(m["container-title"][0]) : preprintServer(doi) ?? m.institution?.[0]?.name ?? null,
    volume: m.volume ?? null,
    issue: m.issue ?? null,
    pages: m.page ?? null,
    abstract: m.abstract ? decodeXml(m.abstract.replace(/<[^>]+>/g, " ")).replace(/^abstract\s*/i, "") : null,
    doi,
    arxiv_id: null,
    url: `https://doi.org/${doi}`,
    pdf_url: null,
  };
}

/* ----------------------------------------------------------------- public */

// One DOI: who and what from Crossref, an open-access PDF from whoever has one.
async function byDoi(doi: string, pdf?: string): Promise<PaperMeta | null> {
  const p = await crossrefByDoi(doi);
  if (!p) {
    const w = await getJson<OAWork>(oaUrl(`works/doi:${doi}`));
    if (!w?.display_name) return null;
    const oa = fromOpenAlex(w);
    return { ...oa, pdf_url: oa.pdf_url ?? pdf ?? null };
  }
  // Open-access PDF and a missing abstract: Semantic Scholar, else a title-verified OpenAlex record.
  const sp = await s2<S2Paper>(`paper/DOI:${encodeURIComponent(doi)}?fields=${S2_FIELDS}`);
  const found = sp?.title && sameTitle(sp.title, p.title) ? fromS2(sp) : null;
  const extra = found ?? (await openAlexWorkFor(p).then((w) => (w ? fromOpenAlex(w) : null)));
  if (extra) {
    p.pdf_url = extra.pdf_url;
    p.abstract ??= extra.abstract;
    p.arxiv_id = extra.arxiv_id;
    p.cited_by = extra.cited_by;
    if (p.arxiv_id && !p.pdf_url) p.pdf_url = `https://arxiv.org/pdf/${p.arxiv_id}`;
  }
  // A preprint server's own copy is the version that was asked for. (medRxiv and
  // NBER often refuse servers, so an open copy found elsewhere comes first there.)
  if (pdf && (!p.pdf_url || !/medrxiv\.org|nber\.org/.test(pdf))) p.pdf_url = pdf;
  // Still nothing: biomedical papers are often free in PubMed Central.
  if (!p.pdf_url || !p.abstract) {
    const e = await europePmc(`DOI:"${doi.replace(/"/g, "")}"`);
    if (e && sameTitle(e.title, p.title)) {
      p.pdf_url ??= e.pdf_url;
      p.abstract ??= e.abstract;
      p.pmid = e.pmid;
      p.pmcid = e.pmcid;
    }
  }
  return p;
}

// Resolve an identifier to one verified paper, or search for candidates.
export async function resolvePaper(input: string): Promise<PaperMeta[]> {
  const id = parseIdentifier(input);
  if (id.kind === "arxiv") {
    const p = await arxivById(id.id);
    return p ? [p] : [];
  }
  if (id.kind === "pmid" || id.kind === "pmcid" || id.kind === "epmc") {
    const query = id.kind === "pmid" ? `EXT_ID:${id.id} AND SRC:MED` : id.kind === "pmcid" ? `PMCID:${id.id}` : `EXT_ID:${id.id} AND SRC:${id.source}`;
    const p = await europePmc(query);
    if (!p) return [];
    // Not in PubMed Central's open collection: the DOI may still have an open copy.
    if (!p.pdf_url && p.doi) p.pdf_url = (await byDoi(p.doi))?.pdf_url ?? null;
    return [p];
  }
  if (id.kind === "chemrxiv") {
    const item = await getJson<{ doi?: string; asset?: { original?: { url?: string } } }>(`https://chemrxiv.org/engage/chemrxiv/public-api/v1/items/${id.item}`);
    const p = item?.doi ? await byDoi(item.doi, item.asset?.original?.url) : null;
    return p ? [p] : [];
  }
  if (id.kind === "doi") {
    const p = await byDoi(id.doi, id.pdf);
    return p ? [p] : [];
  }
  if (id.kind === "pdf") {
    const name = decodeURIComponent(new URL(id.url).pathname.split("/").pop() ?? "paper.pdf").replace(/\.pdf$/i, "");
    return [{ title: name || "Paper", authors: [], year: null, venue: null, abstract: null, doi: null, arxiv_id: null, url: id.url, pdf_url: id.url }];
  }
  return searchPapers(id.q, 6);
}

// opts.arxiv = false skips arXiv, which allows only one request every few
// seconds: callers that search many times at once use OpenAlex instead.
export async function searchPapers(query: string, limit = 6, fromYear?: number, opts: { arxiv?: boolean } = {}): Promise<PaperMeta[]> {
  const n = Math.min(10, Math.max(1, limit));
  const q = query.slice(0, 300);

  const viaS2 = await s2<{ data?: S2Paper[] }>(
    `paper/search?query=${encodeURIComponent(q)}&limit=${n}&fields=${S2_FIELDS}${fromYear ? `&year=${fromYear}-` : ""}`,
  );
  if (viaS2?.data?.length) return viaS2.data.filter((p) => p.title).map(fromS2);

  // Fallback: arXiv (authoritative for preprints) + OpenAlex (broad), deduplicated by title.
  const terms = norm(q).split(" ").filter((t) => t.length > 2).slice(0, 8);
  const [arxiv, oa] = await Promise.all([
    terms.length && opts.arxiv !== false
      ? arxivQuery(`search_query=${encodeURIComponent(terms.map((t) => `all:${t}`).join(" AND "))}&max_results=${n}&sortBy=relevance`)
      : [],
    getJson<{ results: OAWork[] }>(oaUrl("works", { search: q, per_page: String(n), ...(fromYear ? { filter: `from_publication_date:${fromYear}-01-01` } : {}) })),
  ]);
  const merged: PaperMeta[] = [];
  for (const p of [...arxiv.filter((p) => !fromYear || (p.year ?? 0) >= fromYear), ...(oa?.results ?? []).filter((w) => w.display_name).map(fromOpenAlex)]) {
    if (!merged.some((m) => sameTitle(m.title, p.title))) merged.push(p);
  }
  return merged.slice(0, n);
}

// arXiv papers whose title or abstract uses this exact name ("DAPO", "Dr. GRPO"):
// recent papers are often known by a name that only their abstract spells out.
// OpenAlex candidates for a paper known by a short name: a relevance search
// for the name with its field, and works whose title or abstract uses the
// exact name, most cited first. Generous limits, so it's the fast path.
export async function openAlexByName(name: string, field: string): Promise<PaperMeta[]> {
  const phrase = name.replace(/["()]/g, " ").replace(/\s+/g, " ").trim();
  if (phrase.length < 3) return [];
  const [relevant, titled, mentioning] = await Promise.all([
    getJson<{ results: OAWork[] }>(oaUrl("works", { search: `${phrase} ${field}`.slice(0, 200), per_page: "8" })),
    getJson<{ results: OAWork[] }>(oaUrl("works", { filter: `title.search:"${phrase}"`, sort: "cited_by_count:desc", per_page: "8" })),
    getJson<{ results: OAWork[] }>(oaUrl("works", { filter: `title_and_abstract.search:"${phrase}"`, sort: "cited_by_count:desc", per_page: "8" })),
  ]);
  const out: PaperMeta[] = [];
  for (const w of [...(relevant?.results ?? []), ...(titled?.results ?? []), ...(mentioning?.results ?? [])]) {
    if (!w.display_name) continue;
    const p = fromOpenAlex(w);
    if (!out.some((o) => sameTitle(o.title, p.title))) out.push(p);
  }
  return out;
}

// arXiv asks for one request every three seconds: these calls queue up.
let arxivTurn = Promise.resolve();
export async function arxivByName(name: string, max = 6): Promise<PaperMeta[]> {
  const phrase = name.replace(/["()]/g, " ").replace(/\s+/g, " ").trim();
  if (phrase.length < 3) return [];
  const turn = arxivTurn;
  let release!: () => void;
  arxivTurn = new Promise((r) => (release = r));
  await turn;
  try {
    const q = `ti:"${phrase}" OR abs:"${phrase}"`;
    return await arxivQuery(`search_query=${encodeURIComponent(q)}&max_results=${max}&sortBy=relevance`);
  } finally {
    setTimeout(release, 3100);
  }
}

// Look up several arXiv papers in one request: Semantic Scholar's batch
// endpoint, else arXiv itself (one id_list call). Returns what exists.
export async function papersByArxivIds(ids: string[]): Promise<PaperMeta[]> {
  const clean = [...new Set(ids.map((i) => i.trim().replace(/^arxiv:/i, "").replace(/v\d+$/, "")).filter((i) => ARXIV_NEW.test(i) || ARXIV_OLD.test(i)))].slice(0, 20);
  if (!clean.length) return [];
  if (process.env.SEMANTIC_SCHOLAR_API_KEY) {
    try {
      const res = await s2Fetch(`paper/batch?fields=${S2_FIELDS}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ids: clean.map((i) => `ARXIV:${i}`) }),
      });
      if (res?.ok) {
        const found = ((await res.json()) as (S2Paper | null)[]).filter((p): p is S2Paper => Boolean(p?.title)).map(fromS2);
        if (found.length) return found;
      }
    } catch {}
  }
  return arxivQuery(`id_list=${clean.join(",")}&max_results=${clean.length}`);
}

// Find one specific paper by its exact title (null if nothing matches).
// General search first; then arXiv's title field and OpenAlex's title filter,
// which find exact titles that relevance ranking buries under newer work.
export async function findByTitle(title: string, opts: { arxiv?: boolean } = {}): Promise<PaperMeta | null> {
  const hit = (list: PaperMeta[]) => list.find((p) => sameTitle(p.title, title)) ?? null;
  const first = hit(await searchPapers(title, 4, undefined, opts).catch(() => []));
  if (first) return first;
  const words = norm(title).split(" ").filter((t) => t.length > 2).slice(0, 10);
  const [arxiv, oa] = await Promise.all([
    words.length && opts.arxiv !== false
      ? arxivQuery(`search_query=${encodeURIComponent(words.map((w) => `ti:${w}`).join(" AND "))}&max_results=5`).catch(() => [])
      : [],
    getJson<{ results: OAWork[] }>(oaUrl("works", { filter: `title.search:${title.replace(/[,:]/g, " ")}`, per_page: "5" })),
  ]);
  return hit([...arxiv, ...(oa?.results ?? []).filter((w) => w.display_name).map(fromOpenAlex)]);
}

export async function findCitingPapers(
  paper: { title: string; doi?: string | null; arxiv_id?: string | null },
  query?: string,
  limit = 6,
): Promise<{ source: string; total: number | null; citing: PaperMeta[]; note?: string }> {
  const n = Math.min(10, Math.max(1, limit));
  const terms = query ? norm(query).split(" ").filter((t) => t.length > 2) : [];
  const matches = (p: PaperMeta) => !terms.length || terms.some((t) => norm(`${p.title} ${p.abstract ?? ""}`).includes(t));

  // Semantic Scholar: find the paper, then its citations.
  let s2Id = s2IdFor(paper);
  if (!s2Id) {
    const m = await s2<{ data?: S2Paper[] }>(`paper/search/match?query=${encodeURIComponent(paper.title)}&fields=title`);
    const hit = m?.data?.[0];
    if (hit?.title && sameTitle(hit.title, paper.title)) s2Id = hit.paperId;
  }
  if (s2Id) {
    const [info, cites] = await Promise.all([
      s2<S2Paper>(`paper/${encodeURIComponent(s2Id)}?fields=citationCount`),
      s2<{ data?: { citingPaper: S2Paper }[] }>(`paper/${encodeURIComponent(s2Id)}/citations?limit=100&fields=${S2_FIELDS}`),
    ]);
    if (cites?.data) {
      const citing = cites.data.map((c) => c.citingPaper).filter((p) => p.title).map(fromS2).filter(matches);
      citing.sort((a, b) => (b.cited_by ?? 0) - (a.cited_by ?? 0));
      return { source: "Semantic Scholar", total: info?.citationCount ?? null, citing: citing.slice(0, n) };
    }
  }

  // Fallback: OpenAlex's citation graph, located by DOI (arXiv DOI for preprints).
  const doi = paper.doi ?? (paper.arxiv_id ? `10.48550/arxiv.${paper.arxiv_id}` : null);
  const w = doi ? await getJson<OAWork>(oaUrl(`works/doi:${doi}`)) : await openAlexWorkFor(paper);
  if (!w) return { source: "none", total: null, citing: [], note: "Couldn't find this paper's citation record." };
  const params: Record<string, string> = {
    filter: `cites:${w.id.replace("https://openalex.org/", "")}`,
    per_page: String(n),
    sort: "cited_by_count:desc",
  };
  if (query) params.search = query.slice(0, 200);
  const found = await getJson<{ results: OAWork[] }>(oaUrl("works", params));
  return {
    source: "OpenAlex",
    total: w.cited_by_count,
    citing: (found?.results ?? []).filter((x) => x.display_name).map(fromOpenAlex),
    note: "Citation data from OpenAlex can be incomplete or noisy; verify important claims.",
  };
}

/* --------------------------------------------- safe fetching of PDF links */

const MAX_PDF_BYTES = 50 * 1024 * 1024;

function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith("::ffff:")) return isPrivateAddress(v6.slice(7));
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe8") || v6.startsWith("fe9") || v6.startsWith("fea") || v6.startsWith("feb");
}

async function assertPublic(url: URL) {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http(s) links are supported.");
  if (url.username || url.password) throw new Error("Links with credentials aren't supported.");
  if (url.port && url.port !== "80" && url.port !== "443") throw new Error("Unsupported port.");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address))) throw new Error("That address isn't allowed.");
}

// Fetch a public URL: http(s) only, public addresses only (checked on every
// redirect), and size-capped.
async function fetchPublic(raw: string, opts: { accept: string; what: string; maxBytes: number; timeout: number }): Promise<Uint8Array> {
  const tooBig = `The ${opts.what} is larger than ${Math.round(opts.maxBytes / 1024 / 1024)} MB.`;
  let url = new URL(raw);
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(url);
    const res = await fetch(url, { redirect: "manual", headers: { "User-Agent": UA, Accept: opts.accept }, signal: AbortSignal.timeout(opts.timeout) });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      if (!next) break;
      url = new URL(next, url);
      continue;
    }
    if (!res.ok || !res.body) throw new Error(`The ${opts.what} link returned ${res.status}.`);
    if (Number(res.headers.get("content-length") ?? 0) > opts.maxBytes) throw new Error(tooBig);

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > opts.maxBytes) {
        await reader.cancel();
        throw new Error(tooBig);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const c of chunks) {
      bytes.set(c, offset);
      offset += c.byteLength;
    }
    return bytes;
  }
  throw new Error("Too many redirects.");
}

// A PDF, verified to really be one.
export async function fetchPublicPdf(raw: string): Promise<Uint8Array> {
  const bytes = await fetchPublic(raw, { accept: "application/pdf", what: "PDF", maxBytes: MAX_PDF_BYTES, timeout: 30_000 });
  if (String.fromCharCode(...bytes.slice(0, 5)) !== "%PDF-") throw new Error("That link didn't return a PDF (it may be behind a paywall).");
  return bytes;
}

// A calendar (.ics), verified to really be one, so this can't be used to read other pages.
export async function fetchPublicCalendar(raw: string): Promise<string> {
  const bytes = await fetchPublic(raw, { accept: "text/calendar, text/plain;q=0.5", what: "calendar", maxBytes: 3 * 1024 * 1024, timeout: 15_000 });
  const text = new TextDecoder().decode(bytes);
  if (!/^\s*BEGIN:VCALENDAR/i.test(text)) throw new Error("That link isn't a calendar. Look for a link ending in .ics, or one called “Calendar feed” or “Subscribe”.");
  return text;
}

// Compact form for the model's tool results.
export function forModel(p: PaperMeta) {
  return {
    title: p.title,
    authors: p.authors.slice(0, 4).join(", ") + (p.authors.length > 4 ? " et al." : ""),
    year: p.year,
    venue: p.venue,
    citations: p.cited_by ?? undefined,
    arxiv: p.arxiv_id ?? undefined,
    doi: p.doi ?? undefined,
    pmid: p.pmid ?? undefined,
    url: p.url,
    abstract: p.abstract ? p.abstract.slice(0, 500) + (p.abstract.length > 500 ? "…" : "") : undefined,
  };
}
