// The five reading lenses. A paper on sepsis, a Supreme Court opinion and a
// transformer paper need different questions asked of them, so the X-Ray brief,
// the chat's quick requests and the cram sheet all take their wording from here.
//
// Everything runs on the device with no AI: detectDiscipline() scores the title,
// the abstract and a little text. A choice the student makes is kept on
// documents.meta.lens and always wins. No tables, no migration.

export const LENSES = ["stem", "biomed", "law", "social_econ", "humanities"] as const;
export type Lens = (typeof LENSES)[number];

export function isLens(v: unknown): v is Lens {
  return typeof v === "string" && (LENSES as readonly string[]).includes(v);
}

export type PaperActionId = "paper_intuition" | "paper_math" | "paper_critique" | "paper_feynman" | "paper_followups";
export type ExamActionId = "exam_hint" | "exam_model" | "exam_quiz" | "exam_traps" | "exam_mnemonic";

type Ask = { label: string; hint: string };

export type LensSpec = {
  name: string; // in the lens menu
  fields: string; // which majors it's for
  // Paper X-Ray: the brief's three rows, the glossary tab and the critique.
  brief: { lead: string; problem: string; method: string; evidence: string };
  glossary: { tab: string; title: string; about: string; empty: string; build: string; math: boolean };
  critique: { heading: string };
  callouts: string; // what the Elements tab calls numbered boxes
  roles: Record<"problem" | "method" | "results" | "discussion" | "other", string>;
  // The five paper requests keep their ids (so stored chats still read right);
  // only what they're called and asked for changes.
  asks: Record<PaperActionId, Ask>;
  starters: Record<"paper_intuition" | "paper_math" | "paper_critique", { title: string; sub: string }>;
  // The selection menu's shorter names.
  select: { math: string; critique: string };
  // Exam prep.
  cram: { cards: string; card: string; cardsHint: string; traps: string };
};

const FOLLOWUPS: Ask = { label: "Follow-ups", hint: "Find newer papers building on or challenging this" };

export const LENS: Record<Lens, LensSpec> = {
  stem: {
    name: "STEM & Engineering",
    fields: "CS, maths, physics, chemistry, engineering",
    brief: { lead: "Core bet", problem: "Problem", method: "Mechanism", evidence: "Evidence" },
    glossary: {
      tab: "Notation",
      title: "Symbol & Notation Decoder",
      about: "Every key symbol and variable in plain English, with the page where it's defined.",
      empty: "No heavy mathematical notation was found in this paper. You can still select any equation or term in the PDF and press Math.",
      build: "Build notation cheat sheet",
      math: true,
    },
    critique: { heading: "Reviewer #2" },
    callouts: "Theorems & boxes",
    roles: { problem: "Problem", method: "Method", results: "Results", discussion: "Limits", other: "Section" },
    asks: {
      paper_intuition: { label: "Intuition", hint: "Plain-English mental model + toy example" },
      paper_math: { label: "Decode math", hint: "Symbols, units & step-by-step derivation" },
      paper_critique: { label: "Reviewer #2", hint: "Probe assumptions, baselines & gaps" },
      paper_feynman: { label: "Test me", hint: "One sharp mechanism question to check understanding" },
      paper_followups: FOLLOWUPS,
    },
    starters: {
      paper_intuition: { title: "Give me the deep intuition", sub: "The core idea in plain English, a concrete toy example, and what breaks without it" },
      paper_math: { title: "Decode the math on this page", sub: "Translate every symbol, track units and shapes, and walk through the equations step by step" },
      paper_critique: { title: "Play Reviewer #2", sub: "Surface hidden assumptions, weak baselines and missing controls" },
    },
    select: { math: "Math", critique: "Critique" },
    cram: { cards: "Formulas & Theorems", card: "Formula", cardsHint: "formulas, theorems and definitions", traps: "Pitfalls" },
  },
  biomed: {
    name: "Medicine & Life sciences",
    fields: "Medicine, nursing, biology, pharmacy, public health",
    brief: { lead: "Bottom line", problem: "Clinical question", method: "PICO & design", evidence: "Findings & safety" },
    glossary: {
      tab: "Terms",
      title: "Biomarkers & Terms",
      about: "Drugs, biomarkers, scales, endpoints and abbreviations in plain English, with the page where each is introduced.",
      empty: "No specialist terms were found in this paper. You can still select any passage in the PDF and press PICO.",
      build: "Build the term list",
      math: false,
    },
    critique: { heading: "Bias & confounders" },
    callouts: "Boxes & panels",
    roles: { problem: "Question", method: "Design", results: "Findings", discussion: "Limits", other: "Section" },
    asks: {
      paper_intuition: { label: "Mechanism", hint: "The physiology or pathway behind it, in plain English" },
      paper_math: { label: "Extract PICO", hint: "Population, intervention, comparator, outcomes, n, effect size, CI, p" },
      paper_critique: { label: "Check bias", hint: "Randomisation, blinding, confounding, endpoints & funding" },
      paper_feynman: { label: "Test me", hint: "One sharp clinical question to check understanding" },
      paper_followups: { label: "Follow-ups", hint: "Later trials, reviews and guidelines that build on or challenge this" },
    },
    starters: {
      paper_intuition: { title: "Explain the mechanism", sub: "The physiology or pathway in plain English, and what goes wrong when it fails" },
      paper_math: { title: "Extract the PICO", sub: "Population, intervention, comparator, outcomes, sample size, effect sizes with CIs" },
      paper_critique: { title: "Check it for bias", sub: "Randomisation, blinding, confounders, surrogate endpoints and loss to follow-up" },
    },
    select: { math: "PICO", critique: "Check bias" },
    cram: { cards: "Pathways, Drugs & Criteria", card: "Fact", cardsHint: "pathways, drugs, criteria and normal values", traps: "Red flags & mix-ups" },
  },
  law: {
    name: "Law & Policy",
    fields: "Law, public policy, international relations",
    brief: { lead: "In short", problem: "Facts & posture", method: "Issue & holding", evidence: "Reasoning & dissent" },
    glossary: {
      tab: "Authorities",
      title: "Statutes, Cases & Terms",
      about: "The statutes, precedents, tests and terms of art this turns on, with the page where each comes up.",
      empty: "No statutes or terms of art were found here. You can still select any passage in the PDF and press IRAC.",
      build: "Build the table of authorities",
      math: false,
    },
    critique: { heading: "Counter-arguments" },
    callouts: "Sections & cases",
    roles: { problem: "Facts", method: "Rule", results: "Holding", discussion: "Dissent", other: "Part" },
    asks: {
      paper_intuition: { label: "Plain English", hint: "What the court or author decided, and why it matters" },
      paper_math: { label: "Case brief (IRAC)", hint: "Issue, rule, application, conclusion, with pages" },
      paper_critique: { label: "Cross-examine", hint: "The strongest counter-arguments, dissent & distinguishing facts" },
      paper_feynman: { label: "Cold call", hint: "One Socratic question, like being called on in class" },
      paper_followups: { label: "Later authority", hint: "Later scholarship that follows, limits or criticises this" },
    },
    starters: {
      paper_intuition: { title: "Put it in plain English", sub: "What was decided, on what ground, and what changes because of it" },
      paper_math: { title: "Brief this case (IRAC)", sub: "Facts, issue, rule, application and conclusion, each with its page" },
      paper_critique: { title: "Cross-examine the reasoning", sub: "The strongest counter-arguments, the dissent, and facts that would distinguish it" },
    },
    select: { math: "IRAC", critique: "Counter" },
    cram: { cards: "Legal Rules & Cases", card: "Rule", cardsHint: "rules, tests, elements and leading cases", traps: "Exam traps" },
  },
  social_econ: {
    name: "Economics & Social science",
    fields: "Economics, business, psychology, sociology, politics",
    brief: { lead: "Headline result", problem: "Research question", method: "Data & identification", evidence: "Main estimates" },
    glossary: {
      tab: "Variables",
      title: "Variable Glossary",
      about: "What each variable, instrument and measure stands for, with the page where it's defined.",
      empty: "No variables were found in this paper. You can still select any passage in the PDF and press ID strategy.",
      build: "Build the variable glossary",
      math: true,
    },
    critique: { heading: "Threats to validity" },
    callouts: "Propositions & panels",
    roles: { problem: "Question", method: "Strategy", results: "Estimates", discussion: "Validity", other: "Section" },
    asks: {
      paper_intuition: { label: "Intuition", hint: "The economic or behavioural story in plain English" },
      paper_math: { label: "ID & regressions", hint: "Identification (IV, DiD, RDD, RCT), the specification & how to read the tables" },
      paper_critique: { label: "Threats to validity", hint: "Selection, omitted variables, pre-trends & external validity" },
      paper_feynman: { label: "Test me", hint: "One sharp counterfactual question to check understanding" },
      paper_followups: FOLLOWUPS,
    },
    starters: {
      paper_intuition: { title: "Tell me the story", sub: "The incentive or behaviour behind the result, with a concrete everyday example" },
      paper_math: { title: "Unpack the identification", sub: "Where the variation comes from, the regression, and how to read the main table" },
      paper_critique: { title: "Find the threats to validity", sub: "Selection, omitted variables, pre-trends, spillovers and who it generalises to" },
    },
    select: { math: "ID strategy", critique: "Threats" },
    cram: { cards: "Models & Ratios", card: "Model", cardsHint: "models, ratios, theories and definitions", traps: "Common mix-ups" },
  },
  humanities: {
    name: "Humanities & Arts",
    fields: "History, philosophy, literature, languages, art",
    brief: { lead: "Thesis in short", problem: "Stakes & context", method: "Central argument", evidence: "Evidence & thinkers" },
    glossary: {
      tab: "Concepts",
      title: "Key Concepts & Thinkers",
      about: "The concepts, people and works this argument leans on, with the page where each comes up.",
      empty: "No key concepts were found here. You can still select any passage in the PDF and press Argument.",
      build: "Build the concept list",
      math: false,
    },
    critique: { heading: "Counter-readings" },
    callouts: "Plates & exhibits",
    roles: { problem: "Context", method: "Argument", results: "Evidence", discussion: "Tensions", other: "Section" },
    asks: {
      paper_intuition: { label: "Unpack it", hint: "What the author is saying, in plain words" },
      paper_math: { label: "Argument map", hint: "Premises, inferences, evidence & conclusion, with pages" },
      paper_critique: { label: "Counter-thesis", hint: "The strongest opposing reading & what the text leaves out" },
      paper_feynman: { label: "Seminar question", hint: "One open question to test your reading" },
      paper_followups: { label: "Follow-ups", hint: "Later scholarship that extends or disputes this" },
    },
    starters: {
      paper_intuition: { title: "Unpack this passage", sub: "What the author means, who they're answering, and why it mattered then" },
      paper_math: { title: "Map the argument", sub: "Premises, inferences and evidence, laid out step by step with pages" },
      paper_critique: { title: "Give me the counter-thesis", sub: "The strongest opposing reading, and whose voice is missing" },
    },
    select: { math: "Argument", critique: "Counter" },
    cram: { cards: "Key Terms, Thinkers & Dates", card: "Key term", cardsHint: "terms, thinkers, works and dates", traps: "Common misreadings" },
  },
};

/* ------------------------------------------------------------ detection */

// Weighted signals. Each pattern counts a few times at most, so one word
// repeated down a page can't outvote everything else.
const SIGNALS: Record<Lens, [RegExp, number][]> = {
  stem: [
    [/\b(neural|transformers?|deep learning|machine learning|reinforcement learning|language models?|LLMs?|gradient|backpropagation|benchmarks?|datasets?|algorithms?|compiler|operating systems?)\b/gi, 2],
    [/\b(theorem|lemma|corollary|eigenvalues?|matrix|matrices|calculus|differential equations?|topology|integrals?|linear algebra)\b/gi, 2],
    [/\b(quantum|electric|electromagnetic|thermodynamics?|entropy|circuits?|voltage|semiconductors?|photons?|gravitational|relativity|fluid|stress[- ]strain|finite element|kinematics?)\b/gi, 2],
    [/\b(catalysts?|catalysis|reaction mechanisms?|synthesis of|organic chemistry|spectroscop\w+|polymers?|stoichiometr\w+|nucleophil\w+)\b/gi, 2],
    [/\b(engineering|robotics?|control systems?|signal processing|software|computation\w*)\b/gi, 1.5],
  ],
  biomed: [
    [/\b(patients?|clinical|randomi[sz]ed|placebo|double[- ]blind|cohort|hazard ratio|odds ratio|adverse events?|mortality|morbidity)\b/gi, 2],
    [/\b(disease|cancer|tumou?rs?|diabetes|sepsis|hypertension|infection|vaccines?|therap(?:y|ies)|treatments?|diagnos[ie]s|symptoms?|syndrome)\b/gi, 2],
    [/\b(cells?|proteins?|genes?|genom\w+|RNA|DNA|enzymes?|receptors?|pathways?|metabolism|mitochondri\w+|immune|antibod\w+|CRISPR|bacteri\w+|virus(?:es)?)\b/gi, 1.5],
    [/\b(anatomy|physiology|pharmacolog\w*|nursing|histology|patholog\w+|cardiac|renal|hepatic|pulmonary|neurons?|muscles?|dose|dosage)\b/gi, 2],
  ],
  law: [
    [/\b(plaintiffs?|defendants?|petitioners?|respondents?|appell(?:ant|ee|ate)s?|certiorari|amicus|dissent(?:ing)?|concurring|per curiam)\b/gi, 3],
    [/\b(supreme court|court of appeals?|high court|district court|tribunal|justice [A-Z][a-z]+|judgment|jurisdiction|holding)\b/gi, 2.5],
    [/\b(statutes?|statutory|constitution(?:al)?|amendment|due process|equal protection|tort|contract law|negligence|liability|precedent|legislation|U\.S\.C\.|F\.\s?[23]d|S\.\s?Ct\.)(?=\W|$)/gi, 2],
    [/\b[A-Z][\w.'&-]+ v\.? [A-Z][\w.'&-]+/g, 4],
    [/§\s?\d+/g, 2],
    [/\b(human rights|treaty|treaties|international law|criminal law|legal)\b/gi, 1.5],
  ],
  social_econ: [
    [/\b(econom\w+|monetary|fiscal|inflation|GDP|labou?r markets?|wages?|employment|minimum wage|trade policy|tariffs?|welfare|poverty|inequality|households?|firms?)\b/gi, 2],
    [/\b(difference[- ]in[- ]differences?|instrumental variables?|regression discontinuity|identification strategy|fixed effects|endogene\w+|natural experiment|panel data|elasticit(?:y|ies))\b/gi, 3],
    [/\b(finance|financial|accounting|asset pricing|stocks?|investors?|marketing|management|supply chain|corporate|balance sheet|game theory|auctions?)\b/gi, 1.5],
    [/\b(psycholog\w+|cognitive bias|behaviou?ral|survey respondents|participants|sociolog\w+|social capital|political science|voters?|elections?|self[- ]report)\b/gi, 1.5],
  ],
  humanities: [
    [/\b(philosoph\w+|metaphysic\w*|epistemolog\w+|ethics|aesthetics?|phenomenolog\w+|hermeneutic\w*|dialectic\w*|ontology)\b/gi, 2],
    [/\b(novels?|poems?|poetry|poets?|literary|literature and|narrative|rhetoric|metaphor|Shakespeare\w*|modernism|romanticism|postcolonial\w*|feminis[mt])\b/gi, 2],
    [/\b(histor(?:y of|ians?|iograph\w+)|medieval|renaissance|empire|colonial\w*|revolution|nineteenth century|eighteenth century|antiquity|archiv(?:e|al))\b/gi, 1.75],
    [/\b(paintings?|sculptures?|architecture of|theolog\w+|religio\w+|linguistic\w*|translation studies|musicolog\w+|Kant|Hegel|Plato|Aristotle|Nietzsche|Foucault|Marx|Arendt|Benjamin)\b/g, 2],
  ],
};

type DetectMeta = { venue?: string | null; arxiv_id?: string | null; doi?: string | null; pmid?: string | null; pmcid?: string | null } | null | undefined;

function count(re: RegExp, text: string, cap: number): number {
  let n = 0;
  for (const _ of text.matchAll(re)) {
    void _;
    if (++n >= cap) break;
  }
  return n;
}

// Which lens suits this document. Weak or tied evidence keeps "stem", which is
// what every brief was written with before lenses existed.
export function detectDiscipline(title: string, textSample = "", meta?: DetectMeta): Lens {
  const score: Record<Lens, number> = { stem: 0, biomed: 0, law: 0, social_econ: 0, humanities: 0 };
  const body = textSample.slice(0, 12_000);
  const venue = meta?.venue ?? "";

  for (const lens of LENSES) {
    for (const [re, w] of SIGNALS[lens]) {
      // The title says the most about a document; the venue is next.
      score[lens] += count(re, title, 2) * w * 3 + count(re, venue, 1) * w * 1.5 + count(re, body, 5) * w * 0.5;
    }
  }

  // Where it was published is strong evidence on its own.
  if (meta?.pmid || meta?.pmcid || /^10\.(1101|1056|1001\/jama|1016\/s0140)/i.test(meta?.doi ?? "")) score.biomed += 6;
  if (/\b(lancet|jama|bmj|n(?:ew)? engl(?:and)? j(?:ournal of)? med\w*|nursing|biorxiv|medrxiv|clinical|cell|plos medicine|pubmed)\b/i.test(venue)) score.biomed += 6;
  if (/\b(law review|l\. rev\.|law journal|supreme court|harvard law|yale law)\b/i.test(venue)) score.law += 8;
  if (/\b(nber|econometrica|econom\w+|journal of finance|psychological|sociolog\w+|political science|psyarxiv|management science)\b/i.test(venue)) score.social_econ += 6;
  if (/\b(philosoph\w+|history|literary|humanities|modern language|theology)\b/i.test(venue)) score.humanities += 6;
  if (/\b(neurips|icml|iclr|cvpr|acl|ieee|acm|physical review|chemical society|chemrxiv|applied mechanics)\b/i.test(venue)) score.stem += 6;
  if (meta?.arxiv_id) score.stem += 3;
  if (/^10\.(26434|1021|1103|1109|1145)\//.test(meta?.doi ?? "")) score.stem += 5;
  if (/^10\.3386\//.test(meta?.doi ?? "")) score.social_econ += 8;
  if (/^10\.31234\//.test(meta?.doi ?? "")) score.social_econ += 6;

  let best: Lens = "stem";
  for (const lens of LENSES) if (score[lens] > score[best]) best = lens;
  return score[best] >= 3 ? best : "stem";
}

type LensDoc = {
  title: string;
  meta: {
    lens?: unknown;
    abstract?: string | null;
    xray?: { lens?: unknown; tldr?: string } | null;
    exam_sheet?: { lens?: unknown; summary?: string } | null;
  } & NonNullable<DetectMeta>;
};

// The lens in use: the student's choice, else what the last brief was written
// with, else a guess from what's known about the document.
export function docLens(doc: LensDoc): Lens {
  const { meta } = doc;
  if (isLens(meta.lens)) return meta.lens;
  if (isLens(meta.xray?.lens)) return meta.xray.lens;
  if (isLens(meta.exam_sheet?.lens)) return meta.exam_sheet.lens;
  return detectDiscipline(doc.title, [meta.abstract, meta.xray?.tldr, meta.exam_sheet?.summary].filter(Boolean).join("\n"), meta);
}
