import type { ReactNode } from "react";

// What the landing page's miniatures show for each field. The facts, cases and
// papers are real; the tutor's words are samples.

export type FieldId = "medicine" | "law" | "economics" | "engineering" | "humanities" | "cs";

export type Field = {
  id: FieldId;
  name: string;
  session: string;
  topic: string;
  tabs: [string, string];
  passage: [before: string, marked: string, after: string];
  quote: string;
  question: string;
  answer: ReactNode;
  page: string;
  check: string;
  tools: [string, string]; // the selection menu
  figure: ReactNode; // drawn in a 200 × 70 box
  plan: [string, string, string];
  exam: { card: string; term: string; rows: [tag: string, title: string, status: string][] };
  paper: { id: string; peek: string; text: string; rows: [string, string, string] };
};

const INK = "#171717";
const AMBER = "#eab308";

function T({ x, y, children, anchor = "middle", bold }: { x: number; y: number; children: ReactNode; anchor?: "start" | "middle" | "end"; bold?: boolean }) {
  return (
    <text x={x} y={y} textAnchor={anchor} fontSize="6.5" fontWeight={bold ? 600 : 400} fill={INK}>
      {children}
    </text>
  );
}
// A label covered by the recall mask.
const Mask = ({ x, y, w = 30, asked }: { x: number; y: number; w?: number; asked?: boolean }) => (
  <rect x={x} y={y} width={w} height="8" rx="1" fill={asked ? AMBER : INK} stroke={INK} strokeWidth="0.6" />
);
const Axes = () => <path d="M14 6v56h178" fill="none" stroke={INK} strokeWidth="0.8" />;

export const FIELDS: Field[] = [
  {
    id: "medicine",
    name: "Medicine",
    session: "Renal block",
    topic: "RAAS · 40%",
    tabs: ["Physiology notes", "Lecture 7"],
    passage: ["Angiotensin II ", "constricts the efferent arteriole more than the afferent", ", which keeps filtration up when renal blood flow falls."],
    quote: "“…constricts the efferent arteriole more than the afferent”",
    question: "So why can an ACE inhibitor raise creatinine?",
    answer: (
      <>
        It takes that squeeze away. The efferent arteriole relaxes, pressure in the glomerulus drops, and <b>less is filtered</b>, so
        creatinine climbs a little
      </>
    ),
    page: "p. 14",
    check: "Quick check: in which patients could that drop be dangerous?",
    tools: ["Mechanism", "PICO"],
    figure: (
      <>
        <circle cx="100" cy="34" r="17" fill="none" stroke={INK} strokeWidth="1" />
        <path d="M92 26c6-6 14 0 8 6s2 12 8 6-2-12-9-7-7 12 2 12" fill="none" stroke={INK} strokeWidth="0.8" />
        <path d="M20 26h64M20 34h63" stroke={INK} strokeWidth="0.8" />
        <path d="M117 31h63M117 36h63" stroke={INK} strokeWidth="0.8" />
        <path d="M100 51v14M94 50v15" stroke={INK} strokeWidth="0.8" />
        <Mask x={30} y={12} w={38} />
        <Mask x={134} y={17} w={38} asked />
        <T x={110} y={63} anchor="start">Bowman&apos;s space</T>
      </>
    ),
    plan: ["Glomerular filtration", "Acid–base with worked cases", "Diuretics by site of action"],
    exam: {
      card: "Fact · p. 14",
      term: "What an ACE inhibitor does to GFR",
      rows: [
        ["Core", "Causes of a raised anion gap", "Got it"],
        ["Core", "Diuretics by nephron segment", "Shaky"],
        ["Trap", "SIADH vs diabetes insipidus", "p. 31"],
      ],
    },
    paper: {
      id: "PMID 31535829",
      peek: "Peek · Table 2",
      text: "Worsening heart failure or CV death: 16.3% on dapagliflozin, 21.2% on placebo. Hazard ratio 0.74.",
      rows: ["DAPA-HF", "EMPEROR-Reduced", "PARADIGM-HF"],
    },
  },
  {
    id: "law",
    name: "Law",
    session: "Constitutional law",
    topic: "Judicial review · 40%",
    tabs: ["Marbury v. Madison", "Lecture 2"],
    passage: ["It is ", "emphatically the province and duty of the judicial department", " to say what the law is."],
    quote: "“…the province and duty of the judicial department”",
    question: "Where does the Court get that power?",
    answer: (
      <>
        Marshall reasons from rank. The Constitution is <b>superior law</b>, so when a statute conflicts with it, a court deciding the
        case has to apply one of them, and it must be the Constitution
      </>
    ),
    page: "p. 178",
    check: "Quick check: which statute did the Court refuse to apply here?",
    tools: ["IRAC", "Counter"],
    figure: (
      <>
        {[
          [66, 4, 68, "Constitution"],
          [66, 27, 68, "Act of Congress"],
          [66, 50, 68, "This case"],
        ].map(([x, y, w, t]) => (
          <g key={String(t)}>
            <rect x={x} y={y} width={w} height="15" fill={t === "Constitution" ? AMBER : "none"} stroke={INK} strokeWidth="0.8" />
            <T x={100} y={Number(y) + 10}>{t}</T>
          </g>
        ))}
        <path d="M100 19v8M100 42v8" stroke={INK} strokeWidth="0.8" />
        <path d="M134 57h22V12h-20m3-2.5-3 2.5 3 2.5" fill="none" stroke={INK} strokeDasharray="3 2" strokeWidth="0.8" />
      </>
    ),
    plan: ["Judicial review", "Reading a dissent", "Commerce Clause"],
    exam: {
      card: "Rule · p. 22",
      term: "Elements of standing",
      rows: [
        ["Core", "Tiers of scrutiny", "Got it"],
        ["Core", "Commerce Clause limits", "Shaky"],
        ["Trap", "Holding vs dictum", "p. 9"],
      ],
    },
    paper: {
      id: "5 U.S. 137 (1803)",
      peek: "Peek · § 13, Judiciary Act",
      text: "Gave the Supreme Court power to issue writs of mandamus: the grant held to go beyond Article III.",
      rows: ["Marbury v. Madison", "McCulloch v. Maryland", "Cooper v. Aaron"],
    },
  },
  {
    id: "economics",
    name: "Economics",
    session: "Labour economics",
    topic: "Diff-in-diff · 40%",
    tabs: ["Card & Krueger", "Lecture 7"],
    passage: ["We find ", "no indication that the rise in the minimum wage reduced employment", " in fast-food restaurants."],
    quote: "“…no indication that the rise in the minimum wage reduced employment”",
    question: "What makes Pennsylvania a fair comparison?",
    answer: (
      <>
        The design assumes both states would have moved <b>in parallel</b> without the rise. Eastern Pennsylvania is next door, with the
        same season and economy, so its change stands in for what New Jersey would have done
      </>
    ),
    page: "p. 2",
    check: "Quick check: what would break that assumption?",
    tools: ["ID strategy", "Threats"],
    figure: (
      <>
        <Axes />
        <path d="M24 22 92 30 180 41" fill="none" stroke={INK} strokeWidth="1" />
        <path d="M24 36 92 44" fill="none" stroke={AMBER} strokeWidth="1.6" />
        <path d="M92 44 180 40" fill="none" stroke={AMBER} strokeWidth="1.6" />
        <path d="M92 44 180 55" fill="none" stroke={AMBER} strokeDasharray="3 3" strokeWidth="1" />
        <path d="M92 8v54" stroke={INK} strokeDasharray="2 3" strokeWidth="0.6" />
        <T x={96} y={13} anchor="start">Wage rise</T>
        <T x={30} y={17} anchor="start">PA</T>
        <T x={30} y={50} anchor="start">NJ</T>
      </>
    ),
    plan: ["Supply, demand & elasticity", "Regression in R", "Difference-in-differences"],
    exam: {
      card: "Model · p. 18",
      term: "Difference-in-differences estimator",
      rows: [
        ["Core", "Income vs substitution effect", "Got it"],
        ["Core", "Instrument validity", "Shaky"],
        ["Trap", "Shift vs movement along a curve", "p. 6"],
      ],
    },
    paper: {
      id: "NBER w4509",
      peek: "Peek · Table 3",
      text: "Relative to Pennsylvania, employment in New Jersey stores rose by 2.76 full-time equivalents.",
      rows: ["Minimum Wages & Employment", "Neumark & Wascher (2000)", "Cengiz et al. (2019)"],
    },
  },
  {
    id: "engineering",
    name: "Engineering",
    session: "Structures I",
    topic: "Bending · 40%",
    tabs: ["Mechanics notes", "Problem set 4"],
    passage: ["Bending stress is greatest ", "at the fibres farthest from the neutral axis", ", and zero on the axis itself."],
    quote: "“…at the fibres farthest from the neutral axis”",
    question: "Is that why I-beams are mostly flange?",
    answer: (
      <>
        Yes. In <i>σ = My/I</i>, each bit of area adds to <i>I</i> by the <b>square</b> of its distance from the axis. Flanges sit
        farthest out, so they carry the bending, and the thin web carries the shear
      </>
    ),
    page: "p. 48",
    check: "Quick check: double a rectangular beam's depth. What happens to I?",
    tools: ["Math", "Critique"],
    figure: (
      <>
        <path d="M20 18h110v8H20z" fill="none" stroke={INK} strokeWidth="0.9" />
        <path d="m20 26-5 8h10zM130 26l-5 8h10z" fill="none" stroke={INK} strokeWidth="0.8" />
        <path d="M75 3v13m-3-3.5 3 3.5 3-3.5" fill="none" stroke={INK} strokeWidth="0.9" />
        <path d="M20 44 75 64 130 44z" fill={AMBER} fillOpacity="0.55" stroke={INK} strokeWidth="0.8" />
        <path d="M156 14h28v6h-11v26h11v6h-28v-6h11V20h-11z" fill="none" stroke={INK} strokeWidth="0.9" />
        <path d="M150 33h40" stroke={INK} strokeDasharray="3 2" strokeWidth="0.6" />
        <T x={83} y={10} anchor="start">P</T>
        <T x={75} y={54}>M</T>
      </>
    ),
    plan: ["Free-body diagrams", "Shear & moment diagrams", "Deflection of beams"],
    exam: {
      card: "Formula · p. 48",
      term: "Flexure formula",
      rows: [
        ["Core", "Mohr's circle", "Got it"],
        ["Core", "Euler buckling load", "Shaky"],
        ["Trap", "Second moment vs polar moment", "p. 52"],
      ],
    },
    paper: {
      id: "doi:10.1098/rstl.1883.0029",
      peek: "Peek · Pipe flow",
      text: "Below a critical ρUD/μ the dye runs in a straight line; above it, the flow breaks into eddies.",
      rows: ["Reynolds (1883): pipe flow", "Moody (1944): friction factors", "Colebrook (1939)"],
    },
  },
  {
    id: "humanities",
    name: "Humanities",
    session: "Modern philosophy",
    topic: "Kant · 40%",
    tabs: ["What Is Enlightenment?", "Seminar 3"],
    passage: ["Enlightenment is humanity's way out of ", "an immaturity it has imposed on itself", ": relying on others to think."],
    quote: "“…an immaturity it has imposed on itself”",
    question: "Why does he say we impose it on ourselves?",
    answer: (
      <>
        Because for Kant what&apos;s missing is <b>courage</b>, not understanding. It&apos;s comfortable to let a book, a pastor or a
        doctor do the judging, so people choose it
      </>
    ),
    page: "p. 1",
    check: "Quick check: how does his public and private use of reason answer the obvious objection?",
    tools: ["Argument", "Counter"],
    figure: (
      <>
        {[
          [8, 6, 52, "We can reason"],
          [8, 46, 52, "We don't dare"],
          [122, 26, 70, "Self-imposed"],
        ].map(([x, y, w, t]) => (
          <g key={String(t)}>
            <rect x={x} y={y} width={w} height="17" rx="2" fill={t === "Self-imposed" ? AMBER : "none"} stroke={INK} strokeWidth="0.8" />
            <T x={Number(x) + Number(w) / 2} y={Number(y) + 11}>{t}</T>
          </g>
        ))}
        <path d="M60 14c30 0 30 20 60 20M60 55c30 0 30-20 60-20" fill="none" stroke={INK} strokeWidth="0.8" />
      </>
    ),
    plan: ["Rationalists & empiricists", "Writing a close reading", "Kant's political essays"],
    exam: {
      card: "Concept · p. 3",
      term: "Public vs private use of reason",
      rows: [
        ["Core", "Categorical imperative", "Got it"],
        ["Core", "Hume on causation", "Shaky"],
        ["Trap", "A priori vs analytic", "p. 11"],
      ],
    },
    paper: {
      id: "doi:10.2307/1864376",
      peek: "Peek · Thesis",
      text: "Gender is “a primary way of signifying relationships of power”, not only a topic to add to history.",
      rows: ["Scott: Gender as a category", "Davis: Martin Guerre", "Butler: Gender Trouble"],
    },
  },
  {
    id: "cs",
    name: "CS",
    session: "Linear algebra for ML",
    topic: "Eigenvectors · 40%",
    tabs: ["MML book", "Lecture 7"],
    passage: ["The first principal component is the direction of ", "maximal variance; its eigenvalue equals the variance captured", " along it."],
    quote: "“…its eigenvalue equals the variance captured”",
    question: "Why is the eigenvalue the variance?",
    answer: (
      <>
        Project every point onto the eigenvector <i>u</i>. The spread of those projections is <i>uᵀΣu</i>, and since <i>Σu = λu</i>,
        that&apos;s exactly <b>λ</b>
      </>
    ),
    page: "p. 12",
    check: "Quick check: what variance do you get along the second eigenvector?",
    tools: ["Math", "Critique"],
    figure: (
      <>
        <Axes />
        {[
          [30, 50],
          [45, 44],
          [60, 47],
          [75, 36],
          [95, 33],
          [110, 26],
          [130, 22],
          [150, 18],
          [170, 12],
          [85, 42],
        ].map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r="2.4" fill={i % 3 ? INK : AMBER} />
        ))}
        <path d="M20 56 185 8" stroke={INK} strokeDasharray="3 3" strokeWidth="0.8" />
      </>
    ),
    plan: ["Vectors and covariance", "Python with NumPy", "Eigen-decomposition"],
    exam: {
      card: "Formula · p. 14",
      term: "Banker's Algorithm safety condition",
      rows: [
        ["Core", "Deadlock's 4 necessary conditions", "Got it"],
        ["Core", "Page replacement", "Shaky"],
        ["Trap", "Starvation vs deadlock", "p. 22"],
      ],
    },
    paper: {
      id: "arXiv:2402.03300",
      peek: "Peek · Eq. (3)",
      text: "Group-relative advantage does away with the critic and normalises rewards within each prompt's group.",
      rows: ["DeepSeekMath: GRPO", "Proximal Policy Optimization", "Let's Verify Step by Step"],
    },
  },
];
