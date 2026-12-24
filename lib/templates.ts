// Goal templates: ready-made starting points with free, checked sources
// (videos have transcripts, papers have open PDFs; web pages the student
// prints to PDF, which keeps their diagrams).
// Starting one creates a session with these sources and the goal filled in;
// the plan is then made for the student's own level, deadline and hours.

import type { PackContent, PackSource } from "@/lib/packs";
import type { Level } from "@/lib/types";

export const CATEGORIES = [
  "Medicine & Biology",
  "Law & Policy",
  "Economics & Finance",
  "Chemistry & Engineering",
  "Psychology & Humanities",
  "CS & Math",
] as const;
export type Category = (typeof CATEGORIES)[number];

export type Template = {
  slug: string;
  category: Category;
  title: string;
  tagline: string;
  description: string; // for the template's page and search results
  kind: "study" | "paper" | "exam";
  level: Level;
  weeks: number;
  minutesPerDay: number;
  goal: string; // filled into the goal box
  outline: { phase: string; topics: string[] }[];
  sources: PackSource[];
  tags: string[];
};

const yt = (id: string, title: string): PackSource => ({ kind: "youtube", title, url: `https://www.youtube.com/watch?v=${id}` });
const web = (url: string, title: string): PackSource => ({ kind: "web", title, url });
const arxiv = (id: string, title: string, authors: string[], year: number): PackSource => ({
  kind: "paper",
  title,
  url: `https://arxiv.org/abs/${id}`,
  pdf_url: `https://arxiv.org/pdf/${id}`,
  arxiv_id: id,
  authors,
  year,
  doi: null,
  venue: "arXiv",
  abstract: null,
});

// A paper that isn't on arXiv: open access, or a court opinion in the public domain.
const paper = (p: { title: string; url: string; pdf: string; authors: string[]; year: number; venue: string; doi?: string }): PackSource => ({
  kind: "paper",
  title: p.title,
  url: p.url,
  pdf_url: p.pdf,
  arxiv_id: null,
  authors: p.authors,
  year: p.year,
  doi: p.doi ?? null,
  venue: p.venue,
  abstract: null,
});
const plos = (journal: "plosmedicine" | "plosbiology", doi: string, title: string, authors: string[], year: number, venue: string) =>
  paper({ title, authors, year, venue, doi, url: `https://doi.org/${doi}`, pdf: `https://journals.plos.org/${journal}/article/file?id=${doi}&type=printable` });
// U.S. Reports, from the Library of Congress.
const usReports = (volume: number, page: number, title: string, year: number) => {
  const v = String(volume).padStart(3, "0");
  const id = `usrep${v}${String(page).padStart(3, "0")}`;
  return paper({
    title: `${title}, ${volume} U.S. ${page} (${year})`,
    authors: ["Supreme Court of the United States"],
    year,
    venue: "U.S. Reports",
    url: `https://www.loc.gov/item/${id}/`,
    pdf: `https://tile.loc.gov/storage-services/service/ll/usrep/usrep${v}/${id}/${id}.pdf`,
  });
};

export const TEMPLATES: Template[] = [
  {
    slug: "heart-and-circulation",
    category: "Medicine & Biology",
    title: "The heart and circulation",
    tagline: "Follow a drop of blood round the body, then explain every pressure on the way.",
    description:
      "Learn cardiovascular anatomy and physiology: the chambers and valves, the conduction system and ECG, the cardiac cycle, vessels and blood pressure, with CrashCourse lectures and OpenStax Anatomy & Physiology 2e.",
    kind: "study",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Explain how the heart pumps and how blood pressure is controlled: name the chambers, valves and great vessels from an unlabelled diagram, trace the conduction system, and relate each part of an ECG to what the heart is doing.",
    outline: [
      { phase: "Anatomy", topics: ["Chambers, valves and great vessels", "Coronary circulation"] },
      { phase: "The beat", topics: ["Conduction and the ECG", "The cardiac cycle", "Cardiac output"] },
      { phase: "Vessels", topics: ["Arteries, capillaries and veins", "Blood pressure and its control"] },
    ],
    sources: [
      yt("X9ZZ6tcxArI", "The heart, part 1: under pressure (CrashCourse)"),
      yt("FLBMwcvOaEo", "The heart, part 2: heart throbs (CrashCourse)"),
      web("https://openstax.org/books/anatomy-and-physiology-2e/pages/19-1-heart-anatomy", "Heart anatomy (OpenStax Anatomy & Physiology 2e)"),
      web("https://openstax.org/books/anatomy-and-physiology-2e/pages/19-2-cardiac-muscle-and-electrical-activity", "Cardiac muscle and electrical activity (OpenStax)"),
      yt("v43ej5lCeBo", "Blood vessels, part 1: form and function (CrashCourse)"),
      yt("ZVklPwGALpI", "Blood vessels, part 2 (CrashCourse)"),
    ],
    tags: ["Medicine", "Physiology", "Beginner"],
  },
  {
    slug: "nervous-system-exam",
    category: "Medicine & Biology",
    title: "Nervous system exam",
    tagline: "Neurons, action potentials and synapses, ready for an exam.",
    description:
      "Revise the nervous system for a first-year anatomy or physiology exam: neurons and glia, the action potential, synapses, and the central and peripheral divisions, from CrashCourse and OpenStax Anatomy & Physiology 2e.",
    kind: "exam",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Be ready for an exam on the nervous system: label a neuron, draw and explain an action potential with its ion movements, describe what happens at a synapse, and sort the central, peripheral, somatic and autonomic divisions.",
    outline: [
      { phase: "Cells and signals", topics: ["Neurons and glia", "Resting potential", "The action potential"] },
      { phase: "Synapses", topics: ["Transmission step by step", "Excitatory and inhibitory signals"] },
      { phase: "Divisions", topics: ["Brain and spinal cord", "Peripheral and autonomic"] },
    ],
    sources: [
      yt("qPix_X-9t7E", "The nervous system, part 1 (CrashCourse)"),
      yt("OZG8M_ldA1M", "The nervous system, part 2: action potentials (CrashCourse)"),
      web("https://openstax.org/books/anatomy-and-physiology-2e/pages/12-4-the-action-potential", "The action potential (OpenStax)"),
      yt("VitFvNvRIIY", "The nervous system, part 3: synapses (CrashCourse)"),
      yt("q8NtmDrb_qo", "Central nervous system (CrashCourse)"),
      yt("QY9NTVh-Awo", "Peripheral nervous system (CrashCourse)"),
    ],
    tags: ["Medicine", "Exam"],
  },
  {
    slug: "read-a-clinical-trial",
    category: "Medicine & Biology",
    title: "How to read a clinical trial",
    tagline: "Judge a trial or review by its methods, not its abstract.",
    description:
      "Learn critical appraisal with open-access papers: a real multicentre randomised trial, the PRISMA 2020 reporting guideline for systematic reviews, and Ioannidis on why so many published findings turn out false.",
    kind: "paper",
    level: "intermediate",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Read a clinical trial critically: pull out its PICO, check randomisation, blinding and follow-up, read the effect size with its confidence interval, and say how far the result should change practice.",
    outline: [
      { phase: "A trial", topics: ["PICO and design", "Bias and blinding", "Reading the results table"] },
      { phase: "The evidence as a whole", topics: ["Systematic reviews", "Why findings fail to hold up"] },
    ],
    sources: [
      plos("plosmedicine", "10.1371/journal.pmed.1000345", "Effectiveness of Chest Physiotherapy in Infants Hospitalized with Acute Bronchiolitis: A Multicenter, Randomized, Controlled Trial", ["Vincent Gajdos"], 2010, "PLOS Medicine"),
      plos("plosmedicine", "10.1371/journal.pmed.0020124", "Why Most Published Research Findings Are False", ["John P. A. Ioannidis"], 2005, "PLOS Medicine"),
      plos("plosmedicine", "10.1371/journal.pmed.1003583", "The PRISMA 2020 statement: An updated guideline for reporting systematic reviews", ["Matthew J. Page"], 2021, "PLOS Medicine"),
    ],
    tags: ["Medicine", "Papers"],
  },
  {
    slug: "landmark-supreme-court-cases",
    category: "Law & Policy",
    title: "Landmark Supreme Court cases",
    tagline: "Five opinions every constitutional law course comes back to.",
    description:
      "Read and brief landmark US Supreme Court opinions in full, from the U.S. Reports: Marbury v. Madison, McCulloch v. Maryland, Youngstown, Brown v. Board of Education and Miranda v. Arizona.",
    kind: "paper",
    level: "intermediate",
    weeks: 3,
    minutesPerDay: 45,
    goal: "Brief five landmark cases from the opinions themselves: state the facts, issue, holding and reasoning of each, take the dissent seriously, and explain how each one is still used.",
    outline: [
      { phase: "Who decides", topics: ["Marbury: judicial review", "McCulloch: implied powers"] },
      { phase: "Limits on power", topics: ["Youngstown: the President and Congress"] },
      { phase: "Rights", topics: ["Brown: equal protection", "Miranda: self-incrimination"] },
    ],
    sources: [
      web("https://www.archives.gov/milestone-documents/marbury-v-madison", "Marbury v. Madison (National Archives)"),
      usReports(17, 316, "McCulloch v. Maryland", 1819),
      usReports(343, 579, "Youngstown Sheet & Tube Co. v. Sawyer", 1952),
      usReports(347, 483, "Brown v. Board of Education", 1954),
      usReports(384, 436, "Miranda v. Arizona", 1966),
    ],
    tags: ["Law", "Cases"],
  },
  {
    slug: "us-constitution-and-courts",
    category: "Law & Policy",
    title: "The US Constitution and the courts",
    tagline: "How the branches check each other, and who has the last word.",
    description:
      "Understand separation of powers, federalism, judicial review and civil liberties with CrashCourse Government, OpenStax American Government 3e and the text of the Constitution itself.",
    kind: "study",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Explain how the US Constitution divides power and how courts enforce it: separation of powers, federalism, judicial review and free speech, with the clause or case behind each.",
    outline: [
      { phase: "Structure", topics: ["Separation of powers", "Federalism"] },
      { phase: "The courts", topics: ["How the court system fits together", "Judicial review", "How judges decide"] },
      { phase: "Liberties", topics: ["Civil rights and liberties", "Freedom of speech"] },
    ],
    sources: [
      web("https://www.archives.gov/founding-docs/constitution-transcript", "The Constitution of the United States (National Archives)"),
      yt("0bf3CwYCxXw", "Separation of powers and checks and balances (CrashCourse)"),
      yt("J0gosGXSgsI", "Federalism (CrashCourse)"),
      yt("IGyx5UEwgtA", "Structure of the court system (CrashCourse)"),
      yt("mWYFwl93uCM", "Judicial review (CrashCourse)"),
      web("https://openstax.org/books/american-government-3e/pages/13-introduction", "The courts (OpenStax American Government 3e)"),
      yt("Zeeq0qaEaLw", "Freedom of speech (CrashCourse)"),
    ],
    tags: ["Law", "Policy", "Beginner"],
  },
  {
    slug: "microeconomics-foundations",
    category: "Economics & Finance",
    title: "Microeconomics foundations",
    tagline: "Supply, demand, elasticity and market power, until the graphs are second nature.",
    description:
      "A first course in microeconomics: supply and demand, elasticity, price controls, costs and profit, monopoly and game theory, with CrashCourse Economics and OpenStax Principles of Microeconomics 3e.",
    kind: "study",
    level: "beginner",
    weeks: 3,
    minutesPerDay: 40,
    goal: "Think like a microeconomist: predict how a shock moves price and quantity, use elasticity to say who bears a tax, and explain why monopolies and externalities make markets fail.",
    outline: [
      { phase: "Markets", topics: ["Supply and demand", "Elasticity", "Price controls and subsidies"] },
      { phase: "Firms", topics: ["Revenue, cost and profit", "Monopoly", "Oligopoly and game theory"] },
      { phase: "When markets fail", topics: ["Externalities and taxes"] },
    ],
    sources: [
      yt("g9aDizJpd_s", "Supply and demand (CrashCourse)"),
      web("https://openstax.org/books/principles-microeconomics-3e/pages/3-1-demand-supply-and-equilibrium-in-markets-for-goods-and-services", "Demand, supply and equilibrium (OpenStax Microeconomics 3e)"),
      web("https://openstax.org/books/principles-microeconomics-3e/pages/5-1-price-elasticity-of-demand-and-price-elasticity-of-supply", "Price elasticity (OpenStax)"),
      yt("01lKDkYSFDg", "Price controls and subsidies (CrashCourse)"),
      yt("UWImfFax8Ew", "Revenue, profits and price (CrashCourse)"),
      yt("Sb_-wfmJnHA", "Monopolies and anti-competitive markets (CrashCourse)"),
      yt("PCcVODWm-oY", "Game theory and oligopoly (CrashCourse)"),
      yt("13JOGWzY8kE", "Market failures, taxes and subsidies (CrashCourse)"),
    ],
    tags: ["Economics", "Beginner"],
  },
  {
    slug: "causal-inference-for-economists",
    category: "Economics & Finance",
    title: "Causal inference for economists",
    tagline: "What makes an estimate causal, from difference-in-differences to machine learning.",
    description:
      "Read empirical economics critically: Cunningham's free chapter on difference-in-differences, the review of its recent literature, machine learning methods for economists, and double machine learning.",
    kind: "paper",
    level: "advanced",
    weeks: 4,
    minutesPerDay: 45,
    goal: "Judge whether an empirical paper has identified a causal effect: name its identifying assumption, spot what would break it, and explain when staggered difference-in-differences or double machine learning is the right tool.",
    outline: [
      { phase: "Difference-in-differences", topics: ["Parallel trends", "Staggered timing and what goes wrong"] },
      { phase: "Machine learning for effects", topics: ["Prediction versus estimation", "Double machine learning"] },
    ],
    sources: [
      web("https://mixtape.scunning.com/09-difference_in_differences", "Difference-in-differences (Causal Inference: The Mixtape)"),
      arxiv("2201.01194", "What's Trending in Difference-in-Differences? A Synthesis of the Recent Econometrics Literature", ["Jonathan Roth", "Pedro H. C. Sant'Anna", "Alyssa Bilinski", "John Poe"], 2022),
      arxiv("1903.10075", "Machine Learning Methods Economists Should Know About", ["Susan Athey", "Guido Imbens"], 2019),
      arxiv("1608.00060", "Double/Debiased Machine Learning for Treatment and Causal Parameters", ["Victor Chernozhukov", "Denis Chetverikov", "Mert Demirer", "Esther Duflo", "Christian Hansen", "Whitney Newey", "James Robins"], 2016),
    ],
    tags: ["Economics", "Papers", "Advanced"],
  },
  {
    slug: "money-banking-and-crises",
    category: "Economics & Finance",
    title: "Money, banking and financial crises",
    tagline: "How finance works, what central banks do, and how 2008 happened.",
    description:
      "Understand money and finance from the ground up: what banks and bond markets do, inflation, monetary policy and the 2008 financial crisis, with CrashCourse Economics.",
    kind: "study",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 30,
    goal: "Explain how the financial system channels savings, how a central bank uses interest rates against inflation and recession, and tell the story of the 2008 crisis step by step.",
    outline: [
      { phase: "The system", topics: ["Banks, bonds and stocks", "Inflation and bubbles"] },
      { phase: "Policy", topics: ["Monetary policy", "Fiscal policy"] },
      { phase: "When it breaks", topics: ["The 2008 crisis", "Recession and stagflation"] },
    ],
    sources: [
      yt("Dugn51K_6WA", "Money and finance (CrashCourse)"),
      yt("T8-85cZRI9o", "Inflation and bubbles and tulips (CrashCourse)"),
      yt("1dq7mMort9o", "Monetary policy and the Federal Reserve (CrashCourse)"),
      yt("otmgFQHbaDo", "Fiscal policy and stimulus (CrashCourse)"),
      yt("GPOv72Awo68", "How it happened: the 2008 financial crisis (CrashCourse)"),
      yt("BHw4NStQsT8", "Recession, hyperinflation and stagflation (CrashCourse)"),
    ],
    tags: ["Finance", "Economics"],
  },
  {
    slug: "organic-reaction-mechanisms",
    category: "Chemistry & Engineering",
    title: "Organic reaction mechanisms",
    tagline: "Push the arrows for SN1, SN2, E1 and E2, and know which one wins.",
    description:
      "Learn organic mechanisms instead of memorising reactions: arrow pushing, energy diagrams, substitution and elimination, with CrashCourse Organic Chemistry and OpenStax Organic Chemistry.",
    kind: "study",
    level: "intermediate",
    weeks: 3,
    minutesPerDay: 45,
    goal: "Given a substrate, reagent and solvent, predict whether SN1, SN2, E1 or E2 dominates, draw the mechanism with curved arrows, and justify it from the energy diagram.",
    outline: [
      { phase: "The language", topics: ["Curved arrows", "Energy diagrams"] },
      { phase: "Substitution", topics: ["SN2", "SN1", "Leaving groups and solvents"] },
      { phase: "Elimination", topics: ["E1 and E2", "Which one wins"] },
    ],
    sources: [
      yt("ORMUTUhYjvg", "Intro to reaction mechanisms (CrashCourse)"),
      yt("Ykhn2psFmEM", "Thermodynamics and energy diagrams (CrashCourse)"),
      yt("Wxn5jvR-ffQ", "Substitution reactions: SN1 and SN2 mechanisms (CrashCourse)"),
      web("https://openstax.org/books/organic-chemistry/pages/11-2-the-sn2-reaction", "The SN2 reaction (OpenStax Organic Chemistry)"),
      web("https://openstax.org/books/organic-chemistry/pages/11-4-the-sn1-reaction", "The SN1 reaction (OpenStax Organic Chemistry)"),
      yt("ZOUS0Q_B4fQ", "E1 and E2 reactions (CrashCourse)"),
      yt("2SWVieovfsQ", "Determining SN1, SN2, E1 and E2 (CrashCourse)"),
    ],
    tags: ["Chemistry", "Intermediate"],
  },
  {
    slug: "stress-and-bending",
    category: "Chemistry & Engineering",
    title: "Stress, strain and bending",
    tagline: "Draw the shear and moment diagrams, then find where the beam fails.",
    description:
      "Mechanics of materials for first and second-year engineers: stress and strain, shear force and bending moment diagrams, and stresses in beams, with The Efficient Engineer and the open textbook Engineering Statics.",
    kind: "study",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 45,
    goal: "Take a loaded beam from free-body diagram to answer: draw its shear and bending moment diagrams, find the maximum bending stress, and say whether it is safe and how to make it stronger.",
    outline: [
      { phase: "Stress and strain", topics: ["Normal and shear stress", "Young's modulus and yielding"] },
      { phase: "Inside a beam", topics: ["Shear force diagrams", "Bending moment diagrams"] },
      { phase: "Will it hold?", topics: ["The flexure formula", "Choosing a section"] },
    ],
    sources: [
      yt("aQf6Q8t1FQE", "An introduction to stress and strain (The Efficient Engineer)"),
      web("https://engineeringstatics.org/Chapter_08.html", "Internal loadings (Engineering Statics, open textbook)"),
      yt("C-FEVzI8oe8", "Understanding shear force and bending moment diagrams (The Efficient Engineer)"),
      yt("f08Y39UiC-o", "Understanding stresses in beams (The Efficient Engineer)"),
    ],
    tags: ["Engineering", "Beginner"],
  },
  {
    slug: "how-memory-works",
    category: "Psychology & Humanities",
    title: "Memory and thinking",
    tagline: "How memories form, why they fade, and how your mind fools you.",
    description:
      "Introductory cognitive psychology: how research is done, how memories are made and forgotten, and the shortcuts behind everyday judgement, with CrashCourse Psychology and OpenStax Psychology 2e.",
    kind: "study",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 30,
    goal: "Explain encoding, storage and retrieval with the studies behind them, say why we forget, and recognise the main heuristics and biases in a real decision.",
    outline: [
      { phase: "How we know", topics: ["Research methods in psychology"] },
      { phase: "Memory", topics: ["Encoding, storage and retrieval", "Forgetting and false memory"] },
      { phase: "Thinking", topics: ["Heuristics and biases"] },
    ],
    sources: [
      yt("hFV71QPvX2I", "Psychological research (CrashCourse)"),
      yt("bSycdIx-C48", "How we make memories (CrashCourse)"),
      web("https://openstax.org/books/psychology-2e/pages/8-1-how-memory-functions", "How memory functions (OpenStax Psychology 2e)"),
      yt("HVWbrNls-Kw", "Remembering and forgetting (CrashCourse)"),
      yt("R-sVnmmw6WY", "Cognition: how your mind can amaze and betray you (CrashCourse)"),
    ],
    tags: ["Psychology", "Beginner"],
  },
  {
    slug: "replication-crisis",
    category: "Psychology & Humanities",
    title: "The replication crisis",
    tagline: "Why famous findings didn't hold up, and what changed.",
    description:
      "Read the open papers behind the replication crisis: Ioannidis on false findings, evidence for p-hacking across science, and Nosek, Spies and Motyl on fixing the incentives.",
    kind: "paper",
    level: "intermediate",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Explain why published findings can be wrong even when nobody cheats: low power, flexible analysis and publication bias, how p-hacking is detected, and which reforms address which problem.",
    outline: [
      { phase: "The problem", topics: ["Base rates and power", "P-hacking and how it shows"] },
      { phase: "The fixes", topics: ["Incentives", "Open data and preregistration"] },
    ],
    sources: [
      plos("plosmedicine", "10.1371/journal.pmed.0020124", "Why Most Published Research Findings Are False", ["John P. A. Ioannidis"], 2005, "PLOS Medicine"),
      plos("plosbiology", "10.1371/journal.pbio.1002106", "The Extent and Consequences of P-Hacking in Science", ["Megan L. Head", "Luke Holman", "Rob Lanfear", "Andrew T. Kahn", "Michael D. Jennions"], 2015, "PLOS Biology"),
      arxiv("1205.4251", "Scientific Utopia: II. Restructuring incentives and practices to promote truth over publishability", ["Brian A. Nosek", "Jeffrey R. Spies", "Matt Motyl"], 2012),
    ],
    tags: ["Psychology", "Papers"],
  },
  {
    slug: "moral-philosophy",
    category: "Psychology & Humanities",
    title: "Moral philosophy: three big theories",
    tagline: "Kant, Mill and Aristotle on the same hard case.",
    description:
      "Compare Kantian ethics, utilitarianism and virtue ethics, with CrashCourse Philosophy and the Stanford Encyclopedia of Philosophy, and learn to argue a case under each.",
    kind: "study",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Set out Kantian ethics, utilitarianism and virtue ethics fairly, give the strongest objection to each, and write a short essay arguing one hard case under all three.",
    outline: [
      { phase: "Duty", topics: ["The categorical imperative", "Universal law and humanity"] },
      { phase: "Consequences", topics: ["Utilitarianism", "Act and rule"] },
      { phase: "Character", topics: ["Virtue and the mean", "Comparing the three"] },
    ],
    sources: [
      yt("8bIys6JoEDw", "Kant and categorical imperatives (CrashCourse)"),
      web("https://plato.stanford.edu/entries/kant-moral/", "Kant's moral philosophy (Stanford Encyclopedia of Philosophy)"),
      yt("-a739VjqdSI", "Utilitarianism (CrashCourse)"),
      web("https://plato.stanford.edu/entries/consequentialism/", "Consequentialism (Stanford Encyclopedia of Philosophy)"),
      yt("PrvtOWEXDIQ", "Aristotle and virtue theory (CrashCourse)"),
      web("https://plato.stanford.edu/entries/ethics-virtue/", "Virtue ethics (Stanford Encyclopedia of Philosophy)"),
    ],
    tags: ["Philosophy", "Humanities"],
  },
  {
    slug: "neural-networks-from-scratch",
    category: "CS & Math",
    title: "Neural networks from scratch",
    tagline: "From a single neuron to backpropagation you could code yourself.",
    description:
      "Learn how neural networks really work: neurons, layers, gradient descent and backpropagation, with 3Blue1Brown's visual series, Michael Nielsen's free book and Andrej Karpathy building a tiny autograd engine line by line.",
    kind: "study",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 45,
    goal: "Understand how a neural network learns, well enough to explain gradient descent and backpropagation on a whiteboard and to build a tiny neural network from scratch in Python.",
    outline: [
      { phase: "What a network is", topics: ["Neurons, weights and biases", "Layers and activations", "Recognising handwritten digits"] },
      { phase: "How it learns", topics: ["Cost functions", "Gradient descent", "Backpropagation, intuitively", "Backpropagation, the calculus"] },
      { phase: "Build one", topics: ["Derivatives as code", "A tiny autograd engine", "Training a small network"] },
    ],
    sources: [
      yt("aircAruvnKk", "But what is a neural network? (3Blue1Brown)"),
      yt("IHZwWFHWa-w", "Gradient descent, how neural networks learn (3Blue1Brown)"),
      yt("Ilg3gGewQ5U", "Backpropagation, intuitively (3Blue1Brown)"),
      yt("tIeHLnjs5U8", "Backpropagation calculus (3Blue1Brown)"),
      web("http://neuralnetworksanddeeplearning.com/chap1.html", "Using neural nets to recognize handwritten digits (Michael Nielsen)"),
      yt("VMj-3S1tku0", "Building micrograd: neural networks and backpropagation, spelled out (Andrej Karpathy)"),
    ],
    tags: ["Machine learning", "Deep learning", "Beginner"],
  },
  {
    slug: "transformers-and-llms",
    category: "CS & Math",
    title: "Transformers and large language models",
    tagline: "How ChatGPT-style models work, down to attention and a GPT you build yourself.",
    description:
      "Understand the transformer, the architecture behind every modern language model: attention, embeddings and training, from 3Blue1Brown's visual chapters and The Illustrated Transformer to the original paper, then build a small GPT with Andrej Karpathy.",
    kind: "study",
    level: "intermediate",
    weeks: 3,
    minutesPerDay: 60,
    goal: "Understand how transformers and large language models work: explain self-attention, embeddings and next-token prediction, read the 'Attention Is All You Need' paper comfortably, and build a small GPT myself.",
    outline: [
      { phase: "The big picture", topics: ["What a language model predicts", "Tokens and embeddings", "How LLMs are trained and fine-tuned"] },
      { phase: "Attention", topics: ["Queries, keys and values", "Multi-head attention", "Positional information", "Where facts are stored"] },
      { phase: "The paper and the code", topics: ["Reading 'Attention Is All You Need'", "Encoder and decoder", "Building a GPT from scratch"] },
    ],
    sources: [
      yt("zjkBMFhNj_g", "Intro to Large Language Models (Andrej Karpathy)"),
      yt("wjZofJX0v4M", "Transformers, the tech behind LLMs (3Blue1Brown)"),
      yt("eMlx5fFNoYc", "Attention in transformers, step-by-step (3Blue1Brown)"),
      yt("9-Jl0dxWQs8", "How might LLMs store facts (3Blue1Brown)"),
      web("https://jalammar.github.io/illustrated-transformer/", "The Illustrated Transformer (Jay Alammar)"),
      arxiv("1706.03762", "Attention Is All You Need", ["Ashish Vaswani", "Noam Shazeer", "Niki Parmar", "Jakob Uszkoreit", "Llion Jones", "Aidan N. Gomez", "Łukasz Kaiser", "Illia Polosukhin"], 2017),
      yt("kCc8FmEb1nY", "Let's build GPT: from scratch, in code, spelled out (Andrej Karpathy)"),
    ],
    tags: ["Machine learning", "LLMs", "Deep learning"],
  },
  {
    slug: "reinforcement-learning-to-ppo",
    category: "CS & Math",
    title: "Reinforcement learning, from basics to PPO",
    tagline: "Agents, rewards and policies, up to the algorithm behind RLHF.",
    description:
      "Learn reinforcement learning properly: Markov decision processes, value functions, Q-learning and policy gradients, with David Silver's first lecture, OpenAI's Spinning Up and Lilian Weng's guide, then read the DQN and PPO papers.",
    kind: "study",
    level: "intermediate",
    weeks: 4,
    minutesPerDay: 60,
    goal: "Understand reinforcement learning from the ground up: explain MDPs, value functions, Q-learning and policy gradients, and read and explain the DQN and PPO papers.",
    outline: [
      { phase: "Foundations", topics: ["Agents, environments and rewards", "Markov decision processes", "Value functions and Bellman equations"] },
      { phase: "Value-based methods", topics: ["Q-learning", "Deep Q-networks", "Experience replay and target networks"] },
      { phase: "Policy methods", topics: ["Policy gradients and REINFORCE", "Actor-critic methods", "Trust regions and PPO"] },
    ],
    sources: [
      yt("2pWv7GOvuf0", "RL Course by David Silver, Lecture 1: Introduction to Reinforcement Learning"),
      web("https://spinningup.openai.com/en/latest/spinningup/rl_intro.html", "Key Concepts in RL (OpenAI Spinning Up)"),
      web("https://lilianweng.github.io/posts/2018-04-08-policy-gradient/", "Policy Gradient Algorithms (Lilian Weng)"),
      arxiv("1312.5602", "Playing Atari with Deep Reinforcement Learning", ["Volodymyr Mnih", "Koray Kavukcuoglu", "David Silver", "Alex Graves", "Ioannis Antonoglou", "Daan Wierstra", "Martin Riedmiller"], 2013),
      arxiv("1707.06347", "Proximal Policy Optimization Algorithms", ["John Schulman", "Filip Wolski", "Prafulla Dhariwal", "Alec Radford", "Oleg Klimov"], 2017),
    ],
    tags: ["Machine learning", "Reinforcement learning"],
  },
  {
    slug: "linear-algebra-visually",
    category: "CS & Math",
    title: "Linear algebra, the visual way",
    tagline: "Vectors, matrices and eigenvectors you can actually picture.",
    description:
      "Build a real intuition for linear algebra: vectors, span, linear transformations, matrix multiplication, determinants, inverses and eigenvectors, with 3Blue1Brown's Essence of Linear Algebra and Gilbert Strang's first MIT 18.06 lecture.",
    kind: "study",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Understand linear algebra geometrically: picture what vectors, matrices, determinants, inverses and eigenvectors mean, and solve standard problems with that understanding.",
    outline: [
      { phase: "Vectors and transformations", topics: ["Vectors", "Linear combinations, span and basis", "Linear transformations as matrices", "Matrix multiplication as composition"] },
      { phase: "What matrices tell you", topics: ["The determinant", "Inverses, column space and null space", "Systems of equations"] },
      { phase: "Eigen-everything", topics: ["Eigenvectors and eigenvalues", "Why they matter"] },
    ],
    sources: [
      yt("fNk_zzaMoSs", "Vectors (Essence of Linear Algebra, 3Blue1Brown)"),
      yt("k7RM-ot2NWY", "Linear combinations, span, and basis vectors (3Blue1Brown)"),
      yt("kYB8IZa5AuE", "Linear transformations and matrices (3Blue1Brown)"),
      yt("XkY2DOUCWMU", "Matrix multiplication as composition (3Blue1Brown)"),
      yt("Ip3X9LOh2dk", "The determinant (3Blue1Brown)"),
      yt("uQhTuRlWMxw", "Inverse matrices, column space and null space (3Blue1Brown)"),
      yt("PFDu9oVAE-g", "Eigenvectors and eigenvalues (3Blue1Brown)"),
      yt("ZK3O402wf1c", "MIT 18.06 Linear Algebra, Lecture 1 (Gilbert Strang)"),
    ],
    tags: ["Maths", "Beginner"],
  },
  {
    slug: "calculus-essentials",
    category: "CS & Math",
    title: "The essence of calculus",
    tagline: "Derivatives and integrals as ideas, not just rules.",
    description:
      "Understand calculus from first principles: what a derivative really is, the chain and product rules, why e is special, and how integration and the fundamental theorem fit together, with 3Blue1Brown's Essence of Calculus.",
    kind: "study",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Understand the core ideas of calculus: explain what derivatives and integrals mean, derive the main rules geometrically, and solve standard problems without memorising formulas blindly.",
    outline: [
      { phase: "Derivatives", topics: ["The essence of calculus", "The paradox of the derivative", "Derivative formulas through geometry", "The chain and product rules"] },
      { phase: "Special functions", topics: ["Why e is special", "Exponentials and growth"] },
      { phase: "Integrals", topics: ["Integration as area", "The fundamental theorem of calculus"] },
    ],
    sources: [
      yt("WUvTyaaNkzM", "The essence of calculus (3Blue1Brown)"),
      yt("9vKqVkMQHKk", "The paradox of the derivative (3Blue1Brown)"),
      yt("S0_qX4VJhMQ", "Derivative formulas through geometry (3Blue1Brown)"),
      yt("YG15m2VwSjA", "Visualizing the chain rule and product rule (3Blue1Brown)"),
      yt("m2MIpDrF7Es", "What's so special about Euler's number e? (3Blue1Brown)"),
      yt("rfG8ce4nNh0", "Integration and the fundamental theorem of calculus (3Blue1Brown)"),
    ],
    tags: ["Maths", "Beginner"],
  },
  {
    slug: "machine-learning-foundations",
    category: "CS & Math",
    title: "Machine learning foundations",
    tagline: "Regression, classification and how models generalise.",
    description:
      "The foundations of machine learning: supervised learning, linear and logistic regression, gradient descent and the bias-variance tradeoff, starting from Andrew Ng's first Stanford CS229 lecture.",
    kind: "study",
    level: "intermediate",
    weeks: 4,
    minutesPerDay: 60,
    goal: "Understand the foundations of machine learning: explain supervised learning, linear and logistic regression, gradient descent and the bias-variance tradeoff, and know how to tell whether a model generalises.",
    outline: [
      { phase: "Supervised learning", topics: ["What learning from data means", "Linear regression", "Gradient descent"] },
      { phase: "Classification", topics: ["Logistic regression", "Decision boundaries", "Probabilistic interpretation"] },
      { phase: "Generalisation", topics: ["Overfitting and underfitting", "The bias-variance tradeoff", "Regularisation"] },
    ],
    sources: [
      yt("jGwO_UgTS7I", "Stanford CS229: Machine Learning, Lecture 1 (Andrew Ng)"),
      web("https://en.wikipedia.org/wiki/Linear_regression", "Linear regression (Wikipedia)"),
      web("https://en.wikipedia.org/wiki/Gradient_descent", "Gradient descent (Wikipedia)"),
      web("https://en.wikipedia.org/wiki/Logistic_regression", "Logistic regression (Wikipedia)"),
      web("https://en.wikipedia.org/wiki/Bias%E2%80%93variance_tradeoff", "Bias-variance tradeoff (Wikipedia)"),
    ],
    tags: ["Machine learning"],
  },
  {
    slug: "learn-python",
    category: "CS & Math",
    title: "Learn Python",
    tagline: "From zero to writing your own small programs.",
    description:
      "Learn Python from scratch: variables, control flow, functions and data structures, with freeCodeCamp's full beginner course and the official Python tutorial.",
    kind: "study",
    level: "beginner",
    weeks: 3,
    minutesPerDay: 45,
    goal: "Learn Python well enough to write my own small programs: variables, control flow, functions, lists and dictionaries, and reading other people's code.",
    outline: [
      { phase: "Basics", topics: ["Running Python", "Numbers, strings and variables", "Lists"] },
      { phase: "Control flow", topics: ["If statements and loops", "Functions", "Errors and debugging"] },
      { phase: "Data", topics: ["Dictionaries, sets and tuples", "Working with data structures", "A small project"] },
    ],
    sources: [
      yt("rfscVS0vtbw", "Learn Python, Full Course for Beginners (freeCodeCamp)"),
      web("https://docs.python.org/3/tutorial/introduction.html", "An Informal Introduction to Python (Python tutorial)"),
      web("https://docs.python.org/3/tutorial/controlflow.html", "More Control Flow Tools (Python tutorial)"),
      web("https://docs.python.org/3/tutorial/datastructures.html", "Data Structures (Python tutorial)"),
    ],
    tags: ["Programming", "Beginner"],
  },
  {
    slug: "algorithms-and-data-structures",
    category: "CS & Math",
    title: "Algorithms and data structures",
    tagline: "The interview and exam staples, understood rather than memorised.",
    description:
      "Learn the core algorithms and data structures: Big O, arrays, linked lists, hash tables, sorting, searching and dynamic programming, with freeCodeCamp's full course and clear reference articles.",
    kind: "study",
    level: "intermediate",
    weeks: 4,
    minutesPerDay: 60,
    goal: "Understand the core algorithms and data structures well enough to analyse running time with Big O, choose the right structure for a problem, and solve standard dynamic programming problems.",
    outline: [
      { phase: "Analysis", topics: ["Big O notation", "Time and space complexity"] },
      { phase: "Data structures", topics: ["Arrays and linked lists", "Hash tables", "Trees"] },
      { phase: "Algorithms", topics: ["Searching", "Sorting", "Recursion", "Dynamic programming"] },
    ],
    sources: [
      yt("8hly31xKli0", "Algorithms and Data Structures, Full Course for Beginners (freeCodeCamp)"),
      web("https://en.wikipedia.org/wiki/Big_O_notation", "Big O notation (Wikipedia)"),
      web("https://en.wikipedia.org/wiki/Hash_table", "Hash table (Wikipedia)"),
      web("https://en.wikipedia.org/wiki/Dynamic_programming", "Dynamic programming (Wikipedia)"),
    ],
    tags: ["Programming", "Computer science"],
  },
  {
    slug: "landmark-ai-papers",
    category: "CS & Math",
    title: "Ten landmark AI papers",
    tagline: "The papers modern AI is built on, read the researcher's way.",
    description:
      "Read the papers modern AI is built on, from Adam and ResNet to Attention Is All You Need, BERT, GPT-3 and the scaling laws — with Paper X-Ray briefs, notation decoding, and live citation peek.",
    kind: "paper",
    level: "intermediate",
    weeks: 5,
    minutesPerDay: 45,
    goal: "Understand the landmark papers of modern AI: what problem each solved, its key idea and evidence, and how it shaped what came after.",
    outline: [
      { phase: "Training and architectures", topics: ["Adam", "Generative adversarial networks", "Residual networks"] },
      { phase: "Reinforcement learning", topics: ["Deep Q-networks", "PPO"] },
      { phase: "Transformers", topics: ["Attention Is All You Need", "BERT", "Vision Transformers"] },
      { phase: "Scale", topics: ["Scaling laws", "GPT-3 and few-shot learning"] },
    ],
    sources: [
      arxiv("1412.6980", "Adam: A Method for Stochastic Optimization", ["Diederik P. Kingma", "Jimmy Ba"], 2014),
      arxiv("1406.2661", "Generative Adversarial Networks", ["Ian J. Goodfellow", "Jean Pouget-Abadie", "Mehdi Mirza", "Bing Xu", "David Warde-Farley", "Sherjil Ozair", "Aaron Courville", "Yoshua Bengio"], 2014),
      arxiv("1512.03385", "Deep Residual Learning for Image Recognition", ["Kaiming He", "Xiangyu Zhang", "Shaoqing Ren", "Jian Sun"], 2015),
      arxiv("1312.5602", "Playing Atari with Deep Reinforcement Learning", ["Volodymyr Mnih", "Koray Kavukcuoglu", "David Silver", "Alex Graves", "Ioannis Antonoglou", "Daan Wierstra", "Martin Riedmiller"], 2013),
      arxiv("1707.06347", "Proximal Policy Optimization Algorithms", ["John Schulman", "Filip Wolski", "Prafulla Dhariwal", "Alec Radford", "Oleg Klimov"], 2017),
      arxiv("1706.03762", "Attention Is All You Need", ["Ashish Vaswani", "Noam Shazeer", "Niki Parmar", "Jakob Uszkoreit", "Llion Jones", "Aidan N. Gomez", "Łukasz Kaiser", "Illia Polosukhin"], 2017),
      arxiv("1810.04805", "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding", ["Jacob Devlin", "Ming-Wei Chang", "Kenton Lee", "Kristina Toutanova"], 2018),
      arxiv("2010.11929", "An Image is Worth 16x16 Words: Transformers for Image Recognition at Scale", ["Alexey Dosovitskiy", "Lucas Beyer", "Alexander Kolesnikov", "Dirk Weissenborn"], 2020),
      arxiv("2001.08361", "Scaling Laws for Neural Language Models", ["Jared Kaplan", "Sam McCandlish", "Tom Henighan", "Tom B. Brown", "Benjamin Chess", "Rewon Child", "Scott Gray", "Alec Radford", "Jeffrey Wu", "Dario Amodei"], 2020),
      arxiv("2005.14165", "Language Models are Few-Shot Learners", ["Tom B. Brown", "Benjamin Mann", "Nick Ryder", "Melanie Subbiah", "Jared Kaplan", "Prafulla Dhariwal"], 2020),
    ],
    tags: ["Research", "Machine learning", "Papers"],
  },
  {
    slug: "quantum-computing-basics",
    category: "CS & Math",
    title: "Quantum computing for the curious",
    tagline: "Qubits, gates and circuits, without a physics degree.",
    description:
      "Understand what quantum computers actually do: qubits, superposition, quantum gates and circuits, measurement and what makes quantum algorithms faster, with Andy Matuschak and Michael Nielsen's Quantum Computing for the Very Curious.",
    kind: "study",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Understand the basics of quantum computing: explain qubits, superposition, quantum gates, circuits and measurement, and what quantum computers can and can't do faster.",
    outline: [
      { phase: "Qubits", topics: ["States and superposition", "Measurement", "The Bloch sphere"] },
      { phase: "Computing", topics: ["Quantum gates", "Circuits", "Entanglement"] },
      { phase: "What it's for", topics: ["Why some problems get faster", "Limits of quantum computers"] },
    ],
    sources: [
      web("https://quantum.country/qcvc", "Quantum computing for the very curious (Andy Matuschak and Michael Nielsen)"),
      web("https://en.wikipedia.org/wiki/Qubit", "Qubit (Wikipedia)"),
    ],
    tags: ["Physics", "Computer science", "Beginner"],
  },
  {
    slug: "science-of-learning",
    category: "Psychology & Humanities",
    title: "The science of learning",
    tagline: "How memory works, and how to study so things stick.",
    description:
      "Learn how memory really works and the study techniques research supports: retrieval practice, spacing and interleaving, with Confu's short guide and the research behind the testing and spacing effects.",
    kind: "study",
    level: "beginner",
    weeks: 1,
    minutesPerDay: 30,
    goal: "Understand what memory research says about learning, and build a weekly study routine around retrieval practice and spacing.",
    outline: [
      { phase: "How memory works", topics: ["The forgetting curve", "Why rereading feels like learning"] },
      { phase: "What works", topics: ["Retrieval practice", "Spacing", "Interleaving and elaboration"] },
      { phase: "Your routine", topics: ["A weekly plan", "Measuring what you know"] },
    ],
    sources: [
      { kind: "sample", title: "How to Learn Anything: A Short Guide to the Science of Learning", url: null },
      web("https://en.wikipedia.org/wiki/Testing_effect", "Testing effect (Wikipedia)"),
      web("https://en.wikipedia.org/wiki/Spacing_effect", "Spacing effect (Wikipedia)"),
    ],
    tags: ["Study skills", "Beginner"],
  },
  {
    slug: "electric-charges-and-fields",
    category: "Chemistry & Engineering",
    title: "Electric charges and fields",
    tagline: "Charge, Coulomb's law, fields and dipoles, from an open textbook.",
    description:
      "A first-year exam on electric charge and fields, from OpenStax University Physics Volume 2 (Samuel J. Ling, Jeff Sanny and William Moebs, CC BY 4.0). Copy it and Confu fetches the chapter into an exam session, so you can sit a timed paper from the text.",
    kind: "exam",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Be ready for an exam on electric charges and fields: explain charge, conductors and insulators, Coulomb's law, the electric field, field lines and electric dipoles, and work a short problem on each.",
    outline: [
      { phase: "Charge", topics: ["What charge is", "Conductors and insulators", "Charging by induction"] },
      { phase: "Forces and fields", topics: ["Coulomb's law", "The electric field", "Field of a point charge"] },
      { phase: "Pictures", topics: ["Field lines", "Electric dipoles"] },
    ],
    sources: [
      web("https://openstax.org/books/university-physics-volume-2/pages/5-introduction", "Electric charges and fields (OpenStax University Physics Volume 2)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/5-1-electric-charge", "Electric charge (OpenStax)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/5-3-coulombs-law", "Coulomb's law (OpenStax)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/5-4-electric-field", "Electric field (OpenStax)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/5-7-electric-dipoles", "Electric dipoles (OpenStax)"),
    ],
    tags: ["Physics", "Exam"],
  },
  {
    slug: "gauss-law",
    category: "Chemistry & Engineering",
    title: "Gauss's law",
    tagline: "Flux, symmetry, and the field of a sphere and a line.",
    description:
      "A first-year exam on Gauss's law, from OpenStax University Physics Volume 2 (Samuel J. Ling, Jeff Sanny and William Moebs, CC BY 4.0). Copy it and Confu fetches the chapter into an exam session.",
    kind: "exam",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Be ready for an exam on Gauss's law: explain flux, use symmetry to find the field of a sphere, a line and a plane, and say what the field is inside a conductor in equilibrium.",
    outline: [
      { phase: "Flux", topics: ["What flux counts", "Open and closed surfaces"] },
      { phase: "The law", topics: ["Gauss's law", "When symmetry is enough"] },
      { phase: "Uses", topics: ["Sphere", "Line and plane", "Conductors in equilibrium"] },
    ],
    sources: [
      web("https://openstax.org/books/university-physics-volume-2/pages/6-introduction", "Gauss's law (OpenStax University Physics Volume 2)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/6-1-electric-flux", "Electric flux (OpenStax)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/6-2-explaining-gausss-law", "Explaining Gauss's law (OpenStax)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/6-3-applying-gausss-law", "Applying Gauss's law (OpenStax)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/6-4-conductors-in-electrostatic-equilibrium", "Conductors in electrostatic equilibrium (OpenStax)"),
    ],
    tags: ["Physics", "Exam"],
  },
  {
    slug: "electric-potential",
    category: "Chemistry & Engineering",
    title: "Electric potential",
    tagline: "Potential energy, potential, and the potential of a point charge.",
    description:
      "A first-year exam on electric potential, from OpenStax University Physics Volume 2 (Samuel J. Ling, Jeff Sanny and William Moebs, CC BY 4.0). Copy it and Confu fetches the chapter into an exam session.",
    kind: "exam",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Be ready for an exam on electric potential: relate potential energy to work, distinguish potential from potential difference, and compute the potential of a point charge and a simple group of charges.",
    outline: [
      { phase: "Energy", topics: ["Potential energy", "Work by the field"] },
      { phase: "Potential", topics: ["Potential and potential difference", "From the field to potential"] },
      { phase: "Charges", topics: ["Potential of a point charge", "Several point charges"] },
    ],
    sources: [
      web("https://openstax.org/books/university-physics-volume-2/pages/7-introduction", "Electric potential (OpenStax University Physics Volume 2)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/7-1-electric-potential-energy", "Electric potential energy (OpenStax)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/7-2-electric-potential-and-potential-difference", "Electric potential and potential difference (OpenStax)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/7-3-calculations-of-electric-potential", "Calculations of electric potential (OpenStax)"),
    ],
    tags: ["Physics", "Exam"],
  },
  {
    slug: "capacitance",
    category: "Chemistry & Engineering",
    title: "Capacitance",
    tagline: "Capacitors, series and parallel, energy, and a dielectric.",
    description:
      "A first-year exam on capacitance, from OpenStax University Physics Volume 2 (Samuel J. Ling, Jeff Sanny and William Moebs, CC BY 4.0). Copy it and Confu fetches the chapter into an exam session.",
    kind: "exam",
    level: "beginner",
    weeks: 2,
    minutesPerDay: 40,
    goal: "Be ready for an exam on capacitance: find the capacitance of a simple capacitor, combine capacitors in series and parallel, compute the energy stored, and say what a dielectric does at the level of the chapter.",
    outline: [
      { phase: "One capacitor", topics: ["What capacitance is", "A parallel-plate capacitor"] },
      { phase: "Combinations", topics: ["Series", "Parallel"] },
      { phase: "Energy", topics: ["Energy stored", "A dielectric"] },
    ],
    sources: [
      web("https://openstax.org/books/university-physics-volume-2/pages/8-introduction", "Capacitance (OpenStax University Physics Volume 2)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/8-1-capacitors-and-capacitance", "Capacitors and capacitance (OpenStax)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/8-2-capacitors-in-series-and-in-parallel", "Capacitors in series and in parallel (OpenStax)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/8-3-energy-stored-in-a-capacitor", "Energy stored in a capacitor (OpenStax)"),
      web("https://openstax.org/books/university-physics-volume-2/pages/8-4-capacitor-with-a-dielectric", "Capacitor with a dielectric (OpenStax)"),
    ],
    tags: ["Physics", "Exam"],
  },
];

export const templateBySlug = (slug: string) => TEMPLATES.find((t) => t.slug === slug) ?? null;

export const templateContent = (t: Template): PackContent => ({ v: 1, sources: t.sources, plan: null, topics: [], highlights: [], passes: [], goal: t.goal });
