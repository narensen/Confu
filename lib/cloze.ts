// A highlight as a fill-in-the-blank: the sentence it sits in, with the
// highlighted words hidden. No AI: the words come from the page itself.

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const MAX_HIDDEN_WORDS = 14;

// A sentence's end: a stop before a capital, but not "Dr. Shah" or "J. Doe".
const STOP = /(\S+?)[.!?]["”)]?(?=\s+["“(]?[A-Z]|\s*$)/g;
const real = (m: RegExpMatchArray) => !/^(?:dr|mr|mrs|ms|prof|vs?|fig|no|st|al|cf|e\.g|i\.e|[A-Za-z])$/i.test(m[1].replace(/^["“(]/, ""));

export function splitCloze(pageText: string, highlighted: string): { before: string; hidden: string; after: string } | null {
  const hidden = flat(highlighted);
  const page = flat(pageText);
  if (hidden.length < 2 || hidden.length > 400) return null;

  let sentence = hidden;
  const at = page.toLowerCase().indexOf(hidden.toLowerCase());
  if (at >= 0) {
    // Out to the sentence's edges.
    const from = Math.max(...[...page.slice(Math.max(0, at - 400), at).matchAll(STOP)].filter(real).map((m) => Math.max(0, at - 400) + (m.index ?? 0) + m[0].length), page.indexOf(" ", Math.max(0, at - 220) - 1) < at && at > 220 ? page.indexOf(" ", at - 220) : 0);
    const rest = page.slice(at, at + hidden.length + 300);
    const end = [...rest.matchAll(STOP)].filter(real).find((m) => (m.index ?? 0) + m[0].length >= hidden.length);
    const to = at + (end ? (end.index ?? 0) + end[0].length : Math.min(rest.length, hidden.length + 160));
    sentence = page.slice(from, to).trim();
  }

  const i = sentence.toLowerCase().indexOf(hidden.toLowerCase());
  const around = i < 0 ? 0 : sentence.length - hidden.length;
  if (around >= 15 && hidden.split(" ").length <= MAX_HIDDEN_WORDS) {
    return { before: sentence.slice(0, i).trim(), hidden: sentence.slice(i, i + hidden.length), after: sentence.slice(i + hidden.length) };
  }
  // A whole sentence was highlighted: hide the figure in it, or what a term is
  // defined as. Without either there's nothing fair to ask.
  const number = hidden.match(/(?<!\b(?:Fig|Figs|Table|Eq|Section|Sec|Chapter|No|p|pp|Box)s?\.?\s?)(?<![\w.])(?:[$€£₹]\s?)?\d[\d.,]*(?:\s?(?:%|percent|mg|mL|mmHg|kg|years?|days?|weeks?|months?))?(?![\w-])/);
  if (number && hidden.length > number[0].length + 15) {
    const n = number.index ?? 0;
    const value = number[0].replace(/[.,]+$/, "");
    return { before: hidden.slice(0, n).trim(), hidden: value, after: hidden.slice(n + value.length) };
  }
  const defined = hidden.match(/^(.{3,60}?)\s+(?:is|are|means|refers to)\s+(?:a|an|the)?\s*.{15,}$/i);
  if (defined && defined[1].split(" ").length <= 7) return { before: "", hidden: defined[1], after: hidden.slice(defined[1].length) };
  return null;
}

// The same, as the text of an Anki cloze note.
export function clozeField(c: { before: string; hidden: string; after: string }, cell: (s: string) => string): string {
  const gap = !c.after || /^[\s.,;:!?)%\]”’'"-]/.test(c.after) ? (/^\s/.test(c.after) ? " " : "") : " ";
  return `${cell(c.before)} {{c1::${cell(c.hidden)}}}${gap}${cell(c.after.trimStart())}`.trim();
}
