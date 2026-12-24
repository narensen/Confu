import type { Lens } from "@/lib/discipline";
import type { Highlight } from "@/lib/types";

// The documents on /demo. All may be shared: a court opinion in the public
// domain, open-licensed papers, and a sheet drawn for Confu.

export type DemoDoc = {
  id: string;
  tab: string;
  title: string;
  url: string;
  lens: Lens;
  kind: "paper" | "exam";
  page: number; // opens where there's something to try
  credit: { text: string; href?: string };
  tries: string[]; // what to try here, in order
  ask: string; // a first question for the tutor
};

export const DEMO_DOCS: DemoDoc[] = [
  {
    id: "trial",
    tab: "Clinical trial",
    title: "Chest physiotherapy in infants with bronchiolitis",
    url: "/demo/clinical-trial.pdf",
    lens: "biomed",
    kind: "paper",
    page: 3,
    credit: { text: "Gajdos et al., PLOS Medicine (2010), CC BY", href: "https://doi.org/10.1371/journal.pmed.1000345" },
    tries: ["Hover a number like [17] to see the study it cites.", "Hover “Table 2” or “Figure 3”, then pin it while you read on.", "Select a sentence and press PICO or Check bias."],
    ask: "What was the primary outcome, and did the treatment change it?",
  },
  {
    id: "case",
    tab: "Supreme Court case",
    title: "Google LLC v. Oracle America, Inc.",
    url: "/demo/supreme-court.pdf",
    lens: "law",
    kind: "paper",
    page: 18,
    credit: { text: "593 U.S. 1 (2021), public domain", href: "https://www.supremecourt.gov/opinions/20pdf/18-956_d18f.pdf" },
    tries: ["Hover a case name to see its full citation.", "Go to p. 44 (type it in the page box) and hover a footnote number.", "Select a passage and press IRAC."],
    ask: "What is the issue on this page, and how does the Court answer it?",
  },
  {
    id: "economics",
    tab: "Economics paper",
    title: "GPTs are GPTs: the labour market impact of language models",
    url: "/demo/economics.pdf",
    lens: "social_econ",
    kind: "paper",
    page: 3,
    credit: { text: "Eloundou et al. (2023), CC BY-SA", href: "https://arxiv.org/abs/2303.10130" },
    tries: ["Hover the raised 3 or 4 to read the footnote in place.", "Hover an author and year to see the reference.", "Press g and type “table” to jump to one."],
    ask: "What does “exposure” mean in this paper?",
  },
  {
    id: "ml",
    tab: "ML paper",
    title: "Direct Preference Optimization",
    url: "/demo/ml-paper.pdf",
    lens: "stem",
    kind: "paper",
    page: 4,
    credit: { text: "Rafailov et al. (2023), CC BY", href: "https://arxiv.org/abs/2305.18290" },
    tries: ["Hover “Eq. 3” or “Theorem 1” to see it without scrolling.", "Pin the equation, then keep reading.", "Select a line of maths and press Math."],
    ask: "What does this method avoid that earlier ones needed?",
  },
  {
    id: "anatomy",
    tab: "Anatomy recall",
    title: "The nephron: a revision sheet",
    url: "/demo/nephron.pdf",
    lens: "biomed",
    kind: "exam",
    page: 1,
    credit: { text: "Drawn for Confu" },
    tries: ["Press Space: name the covered label, then press it again to check.", "Press + Box and cover something of your own.", "Press Anki to take the cards with you."],
    ask: "Why is the efferent arteriole narrower than the afferent one?",
  },
];

// The labels and answers covered on the nephron sheet, as fractions of the page.
const NEPHRON_MASKS = [
  { page: 1, x: 0.1067, y: 0.2631, w: 0.1392, h: 0.0172 },
  { page: 1, x: 0.4359, y: 0.256, w: 0.1392, h: 0.0172 },
  { page: 1, x: 0.1067, y: 0.3439, w: 0.0988, h: 0.0172 },
  { page: 1, x: 0.1503, y: 0.4175, w: 0.1546, h: 0.0172 },
  { page: 1, x: 0.3419, y: 0.4294, w: 0.2185, h: 0.0172 },
  { page: 1, x: 0.3956, y: 0.5292, w: 0.1388, h: 0.0172 },
  { page: 1, x: 0.6644, y: 0.5292, w: 0.128, h: 0.0172 },
  { page: 1, x: 0.5502, y: 0.6788, w: 0.1182, h: 0.0172 },
  { page: 1, x: 0.567, y: 0.2916, w: 0.1945, h: 0.0172 },
  { page: 1, x: 0.8257, y: 0.4864, w: 0.1241, h: 0.0172 },
  { page: 2, x: 0.7207, y: 0.1715, w: 0.1159, h: 0.0178 },
  { page: 2, x: 0.7207, y: 0.2012, w: 0.1125, h: 0.0178 },
  { page: 2, x: 0.7207, y: 0.2309, w: 0.0787, h: 0.0178 },
  { page: 2, x: 0.7207, y: 0.2606, w: 0.1169, h: 0.0178 },
];

export const demoHighlights = (docId: string): Highlight[] =>
  docId === "anatomy" ? NEPHRON_MASKS.map(({ page, ...rect }, i) => demoMask(`nephron-${i}`, page, rect)) : [];

export const demoMask = (id: string, page: number, rect: { x: number; y: number; w: number; h: number }): Highlight => ({
  id,
  document_id: "demo",
  kind: "region",
  page_number: page,
  color: "yellow",
  selected_text: null,
  rects: [rect],
  image_path: null,
  vlm_description: null,
  note: null,
  created_at: "",
});
