import type { ReactNode } from "react";
import type { SessionKind } from "@/lib/types";

// The three kinds of session, as the New session dialog and an empty library show them.
export const KINDS: { kind: SessionKind; name: string; body: string; examples: string[]; icon: ReactNode }[] = [
  {
    kind: "study",
    name: "Study",
    body: "Learn toward a goal with a phased plan, across your files and beyond.",
    examples: ["Renal physiology", "Contract law, from offer to remedy", "Microeconomics", "Thermodynamics", "Linear algebra"],
    icon: <path d="M4 19V5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2Zm0 0a2 2 0 0 0 2 2h12M9 7h6" />,
  },
  {
    kind: "exam",
    name: "Exam prep",
    body: "Cram sheets, image occlusion on your own PDFs, pinned cards, and a tutor that sticks to your notes.",
    examples: ["Anatomy practical", "Constitutional law final", "Macroeconomics midterm", "Fluid mechanics final", "Operating systems midterm"],
    icon: <path d="M9 11l2 2 4-4M7 3h10l3 3v15H4V3h3Zm0 0v3h10V3" />,
  },
  {
    kind: "paper",
    name: "Papers",
    body: "Trials, cases, preprints and papers: live peeks at figures and notes, a brief shaped by your field, and an AI co-reader.",
    examples: ["SGLT2 inhibitors in heart failure", "Judicial review after Marbury", "Minimum wages and employment", "Battery cathode materials", "Reasoning in language models"],
    icon: <path d="M6 2h9l5 5v15H6zM14 2v6h6M9 13h7M9 17h5" />,
  },
];
