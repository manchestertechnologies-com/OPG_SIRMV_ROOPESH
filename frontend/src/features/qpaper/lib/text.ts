// Question text -> parts for display: plain text and maths. Handles $..$, $$..$$, \(..\), \[..\], and bare LaTeX
// that some bank rows contain without $ (x^{2}, \frac{a}{b}).

export type TextPart = { math: false; text: string } | { math: true; tex: string; display: boolean };

const OPEN: [string, string, boolean][] = [["$$", "$$", true], ["\\[", "\\]", true], ["\\(", "\\)", false], ["$", "$", false]];

/** Split into plain and maths parts in one left-to-right pass. */
export function splitMath(input: unknown): TextPart[] {
  const s = String(input ?? "");
  const out: TextPart[] = [];
  let i = 0;
  let buf = "";
  while (i < s.length) {
    if (s[i] === "\\" && s[i + 1] === "$") {
      buf += "$"; // escaped dollar
      i += 2;
      continue;
    }
    let hit: { o: string; c: string; display: boolean; end: number } | null = null;
    for (const [o, c, display] of OPEN) {
      if (s.startsWith(o, i)) {
        const end = s.indexOf(c, i + o.length);
        if (end > i + o.length - (o === "$" ? 0 : 1) && !(o === "$" && s.slice(i + 1, end).includes("\n\n"))) {
          hit = { o, c, display, end };
          break;
        }
      }
    }
    if (!hit) {
      buf += s[i++];
      continue;
    }
    if (buf) {
      out.push({ math: false, text: buf });
      buf = "";
    }
    out.push({ math: true, tex: s.slice(i + hit.o.length, hit.end).trim(), display: hit.display });
    i = hit.end + hit.c.length;
  }
  if (buf) out.push({ math: false, text: buf });
  return out.filter((p) => !p.math || p.tex);
}

// A word is maths when it has a LaTeX command (\frac, \alpha) or ^/_ attached to a symbol (x^2, a_{n}).
const MATHY = /\\[a-zA-Z]{2,}|[\w)\]}]\^(\{|[\w(\\])|[\w)\]}]_(\{|\w(?!\w))/;
const CMD = /^\\[a-zA-Z]+$/;
const JOIN = /^(?:[+\-−=×·÷<>≤≥≠±*/]|\\[a-zA-Z]+)$/;
const OPERAND = /^(?:\(?-?\d[\d.]*\)?|\(?[A-Za-z]{1,2}\d?\)?)[,.]?$/;
const balanced = (s: string) => {
  let d = 0;
  for (const c of s) {
    if (c === "{") d++;
    else if (c === "}" && --d < 0) return false;
  }
  return d === 0;
};

/** Wrap runs of bare LaTeX in plain text with $…$ (only clear cases; prose and snake_case are left alone). */
export function wrapBareMath(text: string): string {
  if (!MATHY.test(text)) return text;
  const parts = text.split(/(\s+)/);
  const at = (k: number) => parts[k] ?? "";
  const isM = (w: string) => MATHY.test(w) && !CMD.test(w);
  const isJ = (w: string) => JOIN.test(w);
  const isO = (w: string) => OPERAND.test(w);
  const term = (k: number) => k < parts.length && (isM(at(k)) || isO(at(k)));
  const sameLine = (k: number) => !/\n/.test(at(k));
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const w = at(i);
    if (i % 2) {
      out.push(w);
      continue;
    }
    const starts = isM(w) || (isO(w) && isJ(at(i + 2)) && sameLine(i + 1));
    if (!starts) {
      out.push(w);
      continue;
    }
    let j = i;
    let hasMath = isM(w);
    while (j + 4 < parts.length + 1 && isJ(at(j + 2)) && term(j + 4) && sameLine(j + 1) && sameLine(j + 3) && !/[,.;:]$/.test(at(j).replace(/\\[,;:!]$/, ""))) {
      hasMath ||= CMD.test(at(j + 2)) || isM(at(j + 4));
      j += 4;
    }
    if (!hasMath) {
      out.push(w);
      continue;
    }
    let run = parts.slice(i, j + 1).join("");
    const lead = run.match(/^[^\w(\\[{]*/)?.[0] ?? "";
    let trail = run.match(/[.,;:!?]*$/)?.[0] ?? "";
    if (trail && run.slice(0, run.length - trail.length).endsWith("\\")) trail = trail.slice(1);
    run = run.slice(lead.length, run.length - trail.length);
    out.push(run && balanced(run) && !/https?:|\[\[img:/.test(run) ? `${lead}$${run}$${trail}` : parts.slice(i, j + 1).join(""));
    i = j;
  }
  return out.join("");
}

/** Split text into paragraphs at line breaks, but never inside $$…$$ or \[…\] (a formula stays whole). */
export function splitParagraphs(s: unknown): string[] {
  const out: string[] = [];
  let cur = "";
  for (const p of splitMath(s)) {
    if (p.math) {
      cur += p.display ? `$$${p.tex}$$` : `$${p.tex}$`;
      continue;
    }
    p.text.replace(/\$/g, "\\$").split(/\n+/).forEach((line, i) => {
      if (i > 0) {
        if (cur.trim()) out.push(cur.trim());
        cur = "";
      }
      cur += line;
    });
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Full pipeline: wrap bare maths in the plain parts, then split. */
export function textParts(s: unknown): TextPart[] {
  return splitMath(s).flatMap((p) => (p.math ? [p] : splitMath(wrapBareMath(p.text))));
}
