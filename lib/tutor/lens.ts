import "server-only";
import type { Lens } from "@/lib/discipline";
import type { PaperActionId } from "@/lib/discipline";

// What each reading lens asks the model for. The JSON shapes never change
// (tldr / problem / method / evidence, sections, notation, questions; topics /
// formulas / traps), so briefs and cram sheets cached before lenses still
// read: only what goes into each field does.

type PaperLensPrompt = {
  reader: string;
  tldr: string;
  problem: string;
  method: string;
  evidence: string;
  roles: string; // how to use the five section roles
  notation: string; // the "symbol" and "meaning" fields
  notationRule: string;
  questions: string;
  questionsRule: string;
};

const PLAIN_TERM = "Write \"symbol\" as plain text, never LaTeX.";

export const XRAY_PROMPT: Record<Lens, PaperLensPrompt> = {
  stem: {
    reader: "an elite scientist or engineer",
    tldr: "2 crisp sentences: what the paper bets on (the core idea) and its headline result with real numbers if present.",
    problem: "1 concrete sentence on the bottleneck or gap this paper solves.",
    method: "1–2 concrete sentences on the core mechanism, derivation, synthesis or algorithm: how it actually works, not vague buzzwords.",
    evidence: "1–2 concrete sentences on the key experiments, measurements, benchmarks or proofs and the headline numbers.",
    roles: "problem = motivation or background, method = the mechanism or setup, results = experiments or proofs, discussion = limits",
    notation: '"symbol": "LaTeX symbol WITHOUT $ delimiters, e.g. \\\\hat{A}_i or k_B or \\\\Delta G", "meaning": "concise plain-English definition with units if given (under 18 words)"',
    notationRule: "5–14 of the paper's most important mathematical symbols, physical quantities, variables or acronyms (omit trivial ones like i, n, x unless central). Keep \"symbol\" valid LaTeX without $ signs.",
    questions: "1–2 specific sentences questioning an assumption, baseline, control, cost, error bar or generalization limit in THIS paper",
    questionsRule: "3–4 sharp Reviewer #2 questions specific to THIS paper: what a careful researcher should scrutinise while reading.",
  },
  biomed: {
    reader: "a clinician-scientist who teaches evidence appraisal",
    tldr: "2 crisp sentences: the clinical or biological bottom line, and the primary result with its effect size and confidence interval if present.",
    problem: "1 concrete sentence stating the clinical or biological question and why current practice or knowledge leaves it open.",
    method: "1–2 sentences giving the study design (e.g. double-blind RCT, cohort, case-control, meta-analysis, in vivo) and its PICO: population with n, intervention or exposure, comparator, primary outcome. For bench work: the model system, the manipulation and the readout.",
    evidence: "1–2 sentences on the primary outcome with effect size, 95% CI and p-value exactly as reported, then the main safety finding or adverse events. Say so if safety isn't reported in these pages.",
    roles: "problem = background and question, method = design and participants, results = outcomes and safety, discussion = limits and practice",
    notation: '"symbol": "biomarker, drug, scale, endpoint, gene or abbreviation as written, e.g. HbA1c, NNT, HR, MMSE", "meaning": "what it is or measures, in plain English, with the direction or cut-off used here (under 20 words)"',
    notationRule: `5–14 biomarkers, drugs, scales, endpoints, genes and abbreviations a student must know to read this paper. ${PLAIN_TERM}`,
    questions: "1–2 specific sentences on a source of bias, a confounder, a surrogate endpoint, missing blinding, loss to follow-up, subgroup claims, funding or external validity in THIS study",
    questionsRule: "3–4 concerns about bias, confounding or applicability specific to THIS study, the kind raised in a journal club.",
  },
  law: {
    reader: "a senior law clerk writing a bench memo",
    tldr: "2 crisp sentences: what was decided or argued, on what ground, and who it affects.",
    problem: "1–2 sentences on the material facts and the procedural posture (who sued whom, what the courts below held). For an article or policy paper: the legal problem and the state of the law.",
    method: "1–2 sentences stating the issue as a question and the holding as a rule that could be applied to another case. For an article: the thesis and the rule it proposes.",
    evidence: "1–2 sentences on the reasoning that carries the holding (text, precedent, policy), then the strongest point of any dissent or concurrence. Say so if no separate opinion appears in these pages.",
    roles: "problem = facts and procedure, method = issue and rule, results = holding and application, discussion = dissent, concurrence or critique",
    notation: '"symbol": "statute, constitutional provision, precedent, test or term of art as written, e.g. 42 U.S.C. § 1983, strict scrutiny, Marbury v. Madison", "meaning": "what it provides or stands for, and how it is used here (under 24 words)"',
    notationRule: `5–14 authorities, tests and terms of art this turns on. Use only ones named in the pages. ${PLAIN_TERM}`,
    questions: "1–2 specific sentences putting the strongest counter-argument to a step in the reasoning, or a fact that would distinguish the case",
    questionsRule: "3–4 counter-arguments or distinguishing facts specific to THIS text, as opposing counsel would put them.",
  },
  social_econ: {
    reader: "an applied economist who referees for a top field journal",
    tldr: "2 crisp sentences: the question's answer in plain words, and the headline estimate with its units and precision if present.",
    problem: "1 concrete sentence on the causal, descriptive or theoretical question and why it was hard to answer before.",
    method: "1–2 sentences on the data (source, sample, period, n) and the identification strategy, named precisely (RCT, IV, difference-in-differences, RDD, matching, structural model, survey, experiment): where the variation comes from.",
    evidence: "1–2 sentences on the main estimates with magnitude, units and standard errors or significance as reported, and one line on how large that is in practice.",
    roles: "problem = question and literature, method = data and identification, results = estimates and robustness, discussion = mechanisms, validity and policy",
    notation: '"symbol": "variable, instrument, parameter or measure as written; LaTeX WITHOUT $ delimiters for symbols (e.g. \\\\beta_1), plain words inside \\\\text{} for named variables (e.g. \\\\text{Treat} \\\\times \\\\text{Post})", "meaning": "what it measures, its unit, and its role: outcome, treatment, instrument or control (under 20 words)"',
    notationRule: "5–14 of the variables, instruments, parameters and measures needed to read the main tables. Keep \"symbol\" valid LaTeX without $ signs.",
    questions: "1–2 specific sentences on a threat to internal or external validity in THIS design: selection, omitted variables, parallel trends, exclusion restriction, spillovers, measurement or multiple testing",
    questionsRule: "3–4 threats to validity specific to THIS paper's design, as a seminar audience would raise them.",
  },
  humanities: {
    reader: "a humanities professor preparing a graduate seminar",
    tldr: "2 crisp sentences: the author's central thesis in plain words, and what it overturns or adds.",
    problem: "1–2 sentences on the stakes and context: the debate, period or text it enters, and whom it answers.",
    method: "1–2 sentences on the central argument: the main steps that lead to the thesis, and the approach (close reading, archival, conceptual analysis, comparison).",
    evidence: "1–2 sentences on the strongest evidence used (passages, sources, works, cases) and the thinkers it leans on or argues against, by name.",
    roles: "problem = context and debate, method = argument, results = evidence and readings, discussion = tensions and implications",
    notation: '"symbol": "key concept, thinker, work, movement or date as written, e.g. aura, Michel Foucault, 1789", "meaning": "what the author means by it or uses it for, in plain English (under 24 words)"',
    notationRule: `5–14 concepts, thinkers, works and dates this argument leans on. ${PLAIN_TERM}`,
    questions: "1–2 specific sentences offering a rival reading, a counter-example, an unexamined assumption or a missing voice in THIS text",
    questionsRule: "3–4 counter-readings specific to THIS text that a good seminar would argue about.",
  },
};

type CramLensPrompt = { cards: string; cardShape: string; cardsRule: string; topics: string; traps: string; trapsRule: string };

export const CRAM_PROMPT: Record<Lens, CramLensPrompt> = {
  stem: {
    cards: "concept, theorem, law, reaction or formula name (the cue on an active-recall card)",
    cardShape: '"latex": "optional valid LaTeX equation WITHOUT $ delimiters, e.g. P(A|B) = \\\\frac{P(B|A)P(A)}{P(B)}, or null if conceptual", "answer": "concise definition, conditions, units or key takeaway (under 25 words — the hidden answer)"',
    cardsRule: "must-know definitions, theorems, laws, reactions or equations directly from these pages. Give conditions and units where the pages do.",
    topics: "what you must understand, derive, or apply",
    traps: "what students commonly confuse, misapply, or forget in this material",
    trapsRule: "specific edge cases, subtle conditions, sign or unit slips, or easy mix-ups directly from THIS material",
  },
  biomed: {
    cards: "pathway, drug, enzyme, structure, sign, diagnostic criterion or normal range (the cue on an active-recall card)",
    cardShape: '"latex": null unless the pages give an equation (then valid LaTeX WITHOUT $ delimiters, e.g. CO = HR \\\\times SV), "answer": "mechanism, steps, criteria, cut-off, indication, side effect or innervation (under 30 words — the hidden answer)"',
    cardsRule: "must-know pathways, drug mechanisms and side effects, structures, diagnostic criteria and normal values directly from these pages. Never add a dose, cut-off or criterion the pages don't give.",
    topics: "what you must recognise, explain, or act on clinically",
    traps: "what students commonly confuse here: look-alike drugs, similar presentations, opposite effects, wrong side or level",
    trapsRule: "specific red flags, look-alikes, contraindications or easy mix-ups directly from THIS material",
  },
  law: {
    cards: "rule, test, element, doctrine, statute or leading case (the cue on an active-recall card)",
    cardShape: '"latex": null, "answer": "the rule or holding stated so it could be applied: elements, exceptions and the authority (under 35 words — the hidden answer)"',
    cardsRule: "must-know rules, multi-part tests, elements, exceptions and leading cases directly from these pages. Name the authority only if the pages do.",
    topics: "the rule you must state and the facts that trigger it",
    traps: "what students commonly miss: an element left out, an exception, the wrong standard, dicta read as holding",
    trapsRule: "specific exceptions, burdens, jurisdiction splits or issue-spotting mistakes directly from THIS material",
  },
  social_econ: {
    cards: "model, ratio, theory, effect, study or key term (the cue on an active-recall card)",
    cardShape: '"latex": "optional valid LaTeX equation WITHOUT $ delimiters, e.g. ROE = \\\\frac{NI}{E}, or null if conceptual", "answer": "definition, assumptions, direction of effect, or how to interpret it (under 28 words — the hidden answer)"',
    cardsRule: "must-know models with their assumptions, ratios, theories, named studies and definitions directly from these pages.",
    topics: "what you must explain, compute, or evaluate",
    traps: "what students commonly confuse: a shift against a movement along a curve, stock against flow, correlation against cause, the wrong denominator",
    trapsRule: "specific assumptions, interpretation errors or easy mix-ups directly from THIS material",
  },
  humanities: {
    cards: "key term, thinker, work, movement, event or date (the cue on an active-recall card)",
    cardShape: '"latex": null, "answer": "what it means or argues, who and when, and why it matters here (under 30 words — the hidden answer)"',
    cardsRule: "must-know terms, thinkers and their positions, works, movements and dates directly from these pages. Never add a date or attribution the pages don't give.",
    topics: "what you must be able to argue, compare, or place in context",
    traps: "what students commonly misread: two thinkers swapped, a position overstated, chronology, a term used in its everyday sense",
    trapsRule: "specific misreadings, false contrasts or chronology slips directly from THIS material",
  },
};

// How the tutor thinks in a paper session: replaces the maths-and-benchmarks
// framing where that isn't what the paper is.
export const COREAD: Record<Lens, { intuition: string; review: string }> = {
  stem: {
    intuition:
      "Lead with the crisp mental model: what problem forced this design, what the key idea is, and what breaks if you remove it. For dense math, translate every symbol into plain English and walk through a tiny concrete example with simple numbers before restating the formal expression.",
    review: "Spot hidden assumptions, unstated costs, missing controls or ablations, weak baselines, variance and error bars, and where the results stop generalising.",
  },
  biomed: {
    intuition:
      "Lead with the clinical or biological picture: what goes wrong in the body or cell, what the intervention or finding changes, and what that means for a patient. Turn relative effects into absolute ones and a number needed to treat when the excerpts give the figures.",
    review: "Weigh randomisation, allocation concealment, blinding, confounding, surrogate endpoints, loss to follow-up, multiplicity, funding, and whether the patients resemble those in practice. This is for study, not advice about anyone's care.",
  },
  law: {
    intuition:
      "Lead with what was decided and why it matters in plain English, then state the rule precisely enough to apply it to new facts. Keep facts, issue, rule, application and conclusion apart. Quote the operative words of a test when they're in the excerpts.",
    review: "Separate holding from dicta, test each step against precedent and text, put the dissent's or opposing counsel's best case, and say which facts would distinguish it. This is for study, not legal advice.",
  },
  social_econ: {
    intuition:
      "Lead with the story: who faces which incentive or pressure, what changes, and what we'd expect to see. Then say where the identifying variation comes from, and read coefficients in real units and as a share of the mean.",
    review: "Press on selection, omitted variables, parallel trends, the exclusion restriction, spillovers, measurement, multiple testing, replication and who the result generalises to. Keep correlation and cause apart.",
  },
  humanities: {
    intuition:
      "Lead with what the author is claiming in plain words and whom they are answering, then unpack the passage closely: key terms in the sense used here, the move being made, and its context. Quote short phrases from the excerpts rather than paraphrasing everything.",
    review: "Look for unstated premises, evidence that cuts the other way, rival readings, anachronism, and whose voice is missing. Several readings can stand: say what would favour each.",
  },
};

type Ask = (target: { passage: boolean; name: string }) => string;

const on = (t: { passage: boolean; name: string }, other: string) => (t.passage ? "this passage" : other);

// The paper requests whose meaning changes with the lens. Everything not here
// uses the STEM wording in paper-prompts.ts.
export const LENS_ASKS: Partial<Record<Lens, Partial<Record<PaperActionId, Ask>>>> = {
  biomed: {
    paper_intuition: (t) =>
      `Explain the mechanism behind ${on(t, `what I'm reading in ${t.name}`)}: the normal physiology or pathway first, what the disease, drug or manipulation changes, and what a clinician or experimenter would then see. Use one concrete patient or experiment as the example.`,
    paper_math: (t) =>
      `Extract the PICO and study design from ${on(t, t.name)}. Use a compact table with a page for each row: population (with n and key inclusion criteria), intervention or exposure, comparator, primary outcome, study design, main result (effect size, 95% CI, p-value) and safety. Write "not in the pages I can see" for anything missing. Then give the absolute effect and the number needed to treat if the figures allow it, showing the arithmetic, and one sentence on what it means.`,
    paper_critique: (t) =>
      `Appraise ${on(t, t.name)} for bias, as in a journal club: randomisation and allocation, blinding, confounding, choice of endpoint, loss to follow-up, subgroup or multiple testing, funding, and who the findings apply to. Skip any that aren't a concern here. Cite exact pages. End with the one thing to check before trusting it.`,
    paper_feynman: (t) =>
      `Test whether I genuinely understand ${t.name}${t.passage ? " (specifically the selected idea)" : ""}. Don't explain it yet: ask me ONE pointed question about the mechanism, the design, or what I'd do for a given patient, and wait for my answer.`,
  },
  law: {
    paper_intuition: (t) =>
      `Put ${on(t, `what I'm reading in ${t.name}`)} in plain English: what was decided or argued, on what ground, who wins and loses by it, and what would have come out differently if one key fact changed.`,
    paper_math: (t) =>
      `Brief ${on(t, t.name)} in IRAC form, citing a page for each part: Facts and procedural posture; Issue (as a question); Rule (stated so it could be applied to new facts, with its source); Application (the reasoning that carries it); Conclusion (the disposition); then Concurrence and Dissent in a line each if they're in the pages. If this is an article rather than a case, give its problem, thesis, authorities and proposal instead. Never fill in a part you can't see.`,
    paper_critique: (t) =>
      `Cross-examine ${on(t, t.name)}: give the strongest counter-arguments on text, precedent and policy, the dissent's best point if there is one, what is dicta, and the facts that would distinguish it. Cite exact pages. End with the hardest question opposing counsel would ask.`,
    paper_feynman: (t) =>
      `Cold-call me on ${t.name}${t.passage ? " (specifically the selected part)" : ""}, Socratic style. Ask ONE question: state the holding, or change one fact and ask whether the result still stands. Don't answer it yourself; wait for me.`,
    paper_followups: (t) =>
      `Find later scholarship that follows, limits or criticises ${t.name}. Use your paper search and citing-paper tools if available; if external search is off (cite-only mode), tell me how to turn it off in Sources. The tools search scholarly articles, not case-law databases: say that later cases need a citator such as CourtListener, Westlaw or Lexis.`,
  },
  social_econ: {
    paper_intuition: (t) =>
      `Give me the intuition for ${on(t, `what I'm reading in ${t.name}`)}: who faces which incentive or pressure, what changes, what we'd expect to see and why it isn't obvious, with one everyday example.`,
    paper_math: (t) =>
      `Unpack the identification and regressions in ${on(t, t.name)}: the question as a comparison, the data, where the identifying variation comes from (name the design: RCT, IV, DiD, RDD, matching, structural or survey), the main specification with every term defined, and how to read the key coefficient in real units with its standard error. State the assumption it all rests on. Cite pages, and say what you can't see.`,
    paper_critique: (t) =>
      `Find the threats to validity in ${on(t, t.name)}: selection, omitted variables, pre-trends or the exclusion restriction, measurement, spillovers, multiple testing, and external validity. Skip any that don't apply. For each, say which way the bias would run and what robustness check in the paper addresses it, with pages. End with the question you'd ask in the seminar.`,
  },
  humanities: {
    paper_intuition: (t) =>
      `Unpack ${on(t, `what I'm reading in ${t.name}`)}: what the author is saying in plain words, the key terms in the sense used here, whom they're answering, and why it mattered in its context.`,
    paper_math: (t) =>
      `Map the argument of ${on(t, t.name)}: the thesis, then each premise or step in order with the evidence offered for it and its page, then the conclusion. Mark any step that is assumed rather than argued.`,
    paper_critique: (t) =>
      `Give me the counter-thesis to ${on(t, t.name)}: the strongest rival reading, the evidence that cuts against it, unstated premises, and voices or sources left out. Cite exact pages. End with one question worth arguing about in a seminar.`,
    paper_feynman: (t) =>
      `Ask me ONE open seminar question about ${t.name}${t.passage ? " (specifically the selected passage)" : ""} that can't be answered by summary, and wait for my answer. Then push back on my reading.`,
  },
};

// Words that pull the right pages for a request, by lens.
export const LENS_QUERY: Record<Lens, { math: string; critique: string; intuition: string }> = {
  stem: { math: "equation theorem lemma proof notation definition", critique: "limitation assumption control baseline experiment evaluation error", intuition: "method mechanism contribution intuition" },
  biomed: { math: "patients randomized primary outcome confidence interval intervention placebo methods participants", critique: "limitations bias confounding blinding follow-up adverse events funding", intuition: "mechanism pathway background physiology" },
  law: { math: "held issue rule question presented facts petitioner respondent judgment", critique: "dissent concurring however argument precedent limits", intuition: "held because reason decision" },
  social_econ: { math: "identification regression specification data sample estimate standard errors instrument", critique: "robustness threats validity selection limitations assumption", intuition: "model mechanism incentive contribution" },
  humanities: { math: "argue thesis therefore claim conclusion", critique: "however objection critics against contrary", intuition: "context meaning concept introduction" },
};
