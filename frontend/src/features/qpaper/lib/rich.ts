// Text with maths and pictures -> HTML strings. Maths is rendered with KaTeX and cached, so long papers render
// fast. All bank text is escaped; only KaTeX's own output is inserted as HTML.
import katex from "katex";
import { apiUrl } from "../api/client";
import type { Question, Section } from "../api/types";
import { textParts } from "./text";

export const esc = (s: unknown): string =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

const mathCache = new Map<string, string>();
function tex(src: string, display: boolean): string {
  const k = (display ? "D" : "I") + src;
  let html = mathCache.get(k);
  if (html === undefined) {
    try {
      html = katex.renderToString(src, { displayMode: display, throwOnError: false, strict: "ignore", output: "html" });
    } catch {
      html = `<span class="qp-tex-err">${esc(src)}</span>`;
    }
    if (mathCache.size > 20000) mathCache.clear();
    mathCache.set(k, html);
  }
  return html;
}

export const imgTag = (src: string, cls = "qp-qimg"): string => `<img class="${cls}" src="${esc(apiUrl(src))}" alt="Figure">`;

/** text may hold [[img:N]] markers that point into images[]. */
export function rich(text: unknown, images: string[] = []): string {
  let out = "";
  for (const p of textParts(text)) {
    if (p.math) {
      out += tex(p.tex, p.display);
      continue;
    }
    out += esc(p.text)
      .replace(/\[\[img:(\d+)\]\]/g, (_, n: string) => (images[+n] ? imgTag(images[+n]!) : ""))
      .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>") // **bold** written in the bank text
      .replace(/\n/g, "<br>");
  }
  return out;
}

/** Pictures the text does not place itself. */
export function looseImages(text: string, images: string[]): string[] {
  const used = new Set([...String(text).matchAll(/\[\[img:(\d+)\]\]/g)].map((m) => Number(m[1])));
  return images.filter((_, i) => !used.has(i));
}

export const LABELS: Record<string, (i: number) => string> = {
  "(A)": (i) => `(${"ABCD"[i]})`,
  "(a)": (i) => `(${"abcd"[i]})`,
  "(1)": (i) => `(${i + 1})`,
  "A.": (i) => `${"ABCD"[i]}.`,
};
export const optionLabel = (style: string, i: number): string => (LABELS[style] ?? LABELS["(A)"]!)(i);

/** The stem of a question: text, statements, assertion/reason, lists and (unless skipLoose) loose pictures. */
export function stemHTML(q: Question, { skipLoose = false } = {}): string {
  let h = "";
  if (q.text) h += `<div class="qp-stem-text">${rich(q.text, q.images)}</div>`;
  if (q.statements && !/statement\s*(i|1)\b/i.test(q.text || "")) {
    h += `<div class="qp-stmts"><div><b>Statement I:</b> ${rich(q.statements[0])}</div><div><b>Statement II:</b> ${rich(q.statements[1])}</div></div>`;
  }
  if (q.assertion && !/assertion/i.test(q.text || "")) {
    h += `<div class="qp-ar"><div><b>Assertion (A):</b> ${rich(q.assertion)}</div><div><b>Reason (R):</b> ${rich(q.reason)}</div></div>`;
  }
  if (q.lists) {
    const L = q.lists;
    const n = Math.max(L.left.length, L.right.length);
    let rows = "";
    for (let i = 0; i < n; i++) {
      const l = L.left[i];
      const r = L.right[i];
      const lk = L.leftKeys?.[i] ?? "PQRSTU"[i];
      const rk = L.rightKeys?.[i] ?? String(i + 1);
      rows += `<tr><td>${l !== undefined ? `(${esc(lk)}) ${rich(l)}` : ""}</td><td>${r !== undefined ? `(${esc(rk)}) ${rich(r)}` : ""}</td></tr>`;
    }
    h += `<table class="qp-lists"><thead><tr><th>${esc(L.leftLabel)}</th><th>${esc(L.rightLabel)}</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  const loose = skipLoose ? [] : looseImages(q.text || "", q.images || []);
  if (loose.length) h += `<div class="qp-figs">${loose.map((s) => imgTag(s)).join("")}</div>`;
  return h;
}

const isValue = (q: Question) => q.kind === "integer" || q.kind === "numerical";

/** Compact preview used in lists on screen. */
export function cardHTML(q: Question, showAnswer = true): string {
  const opts = (q.options || []).map((o, i) => {
    const right = showAnswer && q.answer.includes("ABCD"[i] ?? "");
    const pics = o.images?.length && !/\[\[img:/.test(o.text) ? o.images.map((s) => imgTag(s)).join("") : "";
    return `<div class="qp-opt ${right ? "qp-right" : ""}"><span>(${"ABCD"[i]})</span><span>${rich(o.text, o.images)}${pics}</span></div>`;
  }).join("");
  const value = showAnswer && isValue(q) ? `<div class="qp-opt qp-right">Answer: ${esc(q.answer)}</div>` : "";
  return `${stemHTML(q)}${opts ? `<div class="qp-opts">${opts}</div>` : ""}${value}`;
}

/** Short typeset preview for slot rows (pictures shown as [figure]). */
export function previewHTML(q: Question): string {
  const t = String(q.text || q.statements?.[0] || q.assertion || (q.lists ? "Match the lists" : ""));
  return rich(t.replace(/\[\[img:\d+\]\]/g, " [figure] "));
}

export const DIFF_LABEL: Record<string, string> = { easy: "Easy", medium: "Medium", hard: "Hard", "": "No level" };
export const SUBKINDS: Record<string, string> = { mcq: "Plain MCQ", assertion_reason: "Assertion-Reason", statement: "Statements I/II" };

export const TYPE_LABEL: Record<string, string> = {
  single: "Single correct (A-D)",
  multi: "One or more correct (A-D)",
  integer: "Integer answer",
  numerical: "Numerical value answer",
  match: "Matching lists (List-I / List-II)",
  matrix: "Matrix match (Column I / Column II)",
  paragraph: "Paragraph / comprehension set",
};

/** Marks of one question / one section (paragraph sets count each question). */
export const questionMarks = (s: Section): number => (s.marking.perRow ? s.marking.perRow.full * (s.matrix?.rows.length ?? 4) : s.marking.full);
export const sectionMarks = (s: Section): number => s.count * questionMarks(s);
export const answerText = (q: Question, labels: string): string =>
  isValue(q) ? q.answer : q.answer.split("").map((L) => optionLabel(labels, "ABCD".indexOf(L))).join(", ");
