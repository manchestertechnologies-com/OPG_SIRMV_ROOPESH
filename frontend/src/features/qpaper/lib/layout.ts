// A4 page layout: build blocks (questions, section headers) -> measure their pieces in a hidden real page ->
// pack with paginate() -> draw the pages in batches -> check every column, and pack again with a larger margin if
// anything still reaches past the bottom. The same code runs on screen and in the PDF worker.
import type { Paper, PrintSettings, Question, Section } from "../api/types";
import { paginate, type Page } from "./packer";
import { answerText, esc, imgTag, looseImages, optionLabel, rich, sectionMarks, stemHTML, TYPE_LABEL, questionMarks } from "./rich";
import { splitParagraphs } from "./text";

export type View = "paper" | "answers" | "key" | "solutions";
export const VIEWS: Record<View, string> = { paper: "Question paper", answers: "Paper with answers", key: "Answer key", solutions: "Solutions" };
export const DEFAULTS: PrintSettings = {
  columns: 2, optsPerLine: "auto", labels: "(A)", picture: "below", font: "Times New Roman", fontSize: 11,
  lineSpacing: 1.35, qSpacing: 4, showMarks: true, watermark: "", instructions: true,
};

interface BuiltBlock { cls: string; pieces: string[]; keepWithNext?: boolean; auto?: Question }

const pc = (cls: string, html: string) => `<div class="qp-pc ${cls}">${html}</div>`;
const isValue = (q: Question) => q.kind === "integer" || q.kind === "numerical";

function sectionHead(subName: string, sec: Section, first: boolean, s: PrintSettings): BuiltBlock {
  const pieces: string[] = [];
  if (first) pieces.push(pc("qp-subject", esc(subName)));
  pieces.push(pc("qp-title", `${esc(sec.name)}${sec.name === subName ? "" : ` · ${esc(TYPE_LABEL[sec.type] ?? sec.type)}`} (Maximum Marks: ${sectionMarks(sec)})`));
  if (s.instructions) sec.instructions.forEach((line, i, a) => pieces.push(pc(`qp-ins${i === a.length - 1 ? " qp-last" : ""}`, esc(line))));
  return { cls: "qp-sec-head", keepWithNext: true, pieces };
}

function optionRows(q: Question, s: PrintSettings, n: number, mark: boolean): string[] {
  const items = q.options.map((o, i) => {
    const right = mark && q.answer.includes("ABCD"[i] ?? "");
    const pics = o.images?.length && !/\[\[img:/.test(o.text) ? o.images.map((src) => imgTag(src)).join("") : "";
    return `<div class="qp-o ${right ? "qp-right" : ""}"><span class="qp-ol">${optionLabel(s.labels, i)}</span><span>${rich(o.text, o.images)}${pics}</span></div>`;
  });
  const rows: string[] = [];
  for (let i = 0; i < items.length; i += n) rows.push(pc(`qp-opts qp-n${n}`, items.slice(i, i + n).join("")));
  return rows;
}

function questionBlock(q: Question | undefined, num: number, sec: Section, s: PrintSettings, view: View): BuiltBlock {
  const marks = s.showMarks && view !== "solutions" ? `<span class="qp-marks">[${questionMarks(sec)}]</span>` : "";
  if (!q) return { cls: "qp-q", pieces: [pc("qp-stem", `<span class="qp-qno">${num}.</span><div class="qp-qbody">${marks}<i>Question not chosen yet.</i></div>`)] };
  const pieces: string[] = [];
  const pictures = looseImages(q.text || "", q.images || []);
  const body = stemHTML(q, { skipLoose: true });
  const stem = s.picture === "beside" && pictures.length
    ? `<div class="qp-stem-row"><div class="qp-txt">${body}</div><div class="qp-side">${pictures.map((p) => imgTag(p)).join("")}</div></div>` : body;
  pieces.push(pc("qp-stem", `<span class="qp-qno">${num}.</span><div class="qp-qbody">${marks}${stem}</div>`));
  if (s.picture !== "beside") pictures.forEach((p) => pieces.push(pc("qp-fig", imgTag(p))));
  if (view !== "solutions" && q.options?.length) pieces.push(...optionRows(q, s, s.optsPerLine === "auto" ? 4 : Number(s.optsPerLine), view === "answers"));
  if (view === "answers" && isValue(q)) pieces.push(pc("qp-ans", `Answer: ${esc(q.answer)}`));
  if (view === "solutions") {
    pieces.push(pc("qp-ans", `Answer: ${esc(answerText(q, s.labels))}`));
    const paras = splitParagraphs(q.solution || "");
    if (!paras.length && !q.solutionImages?.length) pieces.push(pc("qp-sol qp-first", "<i>No solution in the bank.</i>"));
    paras.forEach((t, i) => pieces.push(pc(`qp-sol${i === 0 ? " qp-first" : ""}`, rich(t, q.solutionImages))));
    looseImages(q.solution || "", q.solutionImages || []).forEach((p) => pieces.push(pc("qp-fig", imgTag(p))));
  }
  return { cls: "qp-q", pieces, auto: s.optsPerLine === "auto" && view !== "solutions" && q.options?.length ? q : undefined };
}

function keyBlocks(p: Paper, s: PrintSettings): BuiltBlock[] {
  const out: BuiltBlock[] = [];
  let num = 0;
  for (const sub of p.structure.subjects) {
    const rows: [number, string][] = [];
    for (const sec of sub.sections) for (const k of p.slots[sec.id] ?? []) {
      num++;
      const q = k ? p.questions[k] : undefined;
      rows.push([num, q ? esc(answerText(q, s.labels)) : "—"]);
    }
    const pieces = [pc("qp-title", `${esc(sub.name)}: answer key`)];
    for (let i = 0; i < rows.length; i += 10) {
      const chunk = rows.slice(i, i + 10);
      pieces.push(pc("", `<table class="qp-keytab"><tr>${chunk.map((r) => `<th>${r[0]}</th>`).join("")}</tr><tr>${chunk.map((r) => `<td>${r[1]}</td>`).join("")}</tr></table>`));
    }
    out.push({ cls: "qp-key-sub", pieces });
  }
  return out;
}

export function buildBlocks(p: Paper, s: PrintSettings, view: View): BuiltBlock[] {
  if (view === "key") return keyBlocks(p, s);
  const out: BuiltBlock[] = [];
  let num = 0;
  for (const sub of p.structure.subjects) {
    sub.sections.forEach((sec, ci) => {
      out.push(sectionHead(sub.name, sec, ci === 0, s));
      for (const k of p.slots[sec.id] ?? []) out.push(questionBlock(k ? p.questions[k] : undefined, ++num, sec, s, view));
    });
  }
  return out;
}

export function pageShell(p: Paper, s: PrintSettings, view: View, first: boolean, marks: number): string {
  const head = first
    ? `<div class="qp-ph">${p.institute ? `<div class="qp-inst">${esc(p.institute)}</div>` : ""}<div class="qp-ptitle">${esc(p.name)}${view === "paper" ? "" : ` · ${VIEWS[view]}`}</div>
      <div class="qp-pmeta"><span>${esc(p.exam_label)}${p.klass ? ` · ${esc(p.klass)}` : ""}</span><span>${p.date ? esc(new Date(p.date).toLocaleDateString("en-GB")) : ""}</span>
      <span>Time: ${p.duration_min} min</span><span>Max. Marks: ${marks}</span></div></div>`
    : "";
  const font = s.font.replace(/[^\w ]/g, "");
  return `<div class="qp-page" style="--qp-fs:${s.fontSize}pt;--qp-lh:${s.lineSpacing};--qp-gap:${s.qSpacing}mm;--qp-font:'${font}',serif">
    ${s.watermark ? `<div class="qp-wm"><span>${esc(s.watermark)}</span></div>` : ""}${head}
    <div class="qp-cols ${s.columns === 2 ? "qp-c2" : ""}">${s.columns === 2 ? '<div class="qp-col"></div><div class="qp-col"></div>' : '<div class="qp-col"></div>'}</div>
    <div class="qp-pf"><span>${esc(p.name)}</span><span class="qp-pno"></span></div></div>`;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
const waitImages = (root: ParentNode) => Promise.all([...root.querySelectorAll("img")].map((img) => (img.complete ? Promise.resolve() : new Promise<void>((r) => { img.onload = img.onerror = () => r(); }))));

const KATEX_FONTS = ["KaTeX_Main", "KaTeX_Math", "KaTeX_AMS", "KaTeX_Size1", "KaTeX_Size2", "KaTeX_Size3", "KaTeX_Size4", "KaTeX_Caligraphic", "KaTeX_Fraktur", "KaTeX_SansSerif", "KaTeX_Script", "KaTeX_Typewriter"];
/** Text and maths fonts must be loaded before measuring, or pieces measure shorter than they print. */
async function loadFonts(textFont: string): Promise<void> {
  if (!document.fonts) return;
  const want: string[] = [];
  for (const f of KATEX_FONTS) for (const style of ["", "italic ", "bold "]) want.push(`${style}16px ${f}`);
  want.push(`16px "${textFont}"`, `bold 16px "${textFont}"`, `italic 16px "${textFont}"`);
  await Promise.all(want.map((f) => document.fonts.load(f).catch(() => null)));
  await document.fonts.ready;
}

/** Formulas wider than their column are shrunk to fit, never cut off at the edge. */
function fitWideMaths(root: HTMLElement): void {
  const right = root.getBoundingClientRect().right;
  for (const el of root.querySelectorAll<HTMLElement>(".katex")) {
    const r = el.getBoundingClientRect();
    if (r.right <= right + 0.5 || !r.width) continue;
    const room = right - r.left - 2;
    el.style.fontSize = `${Math.max(0.4, room / r.width).toFixed(3)}em`;
    const after = el.getBoundingClientRect();
    if (after.right > right + 0.5) el.style.fontSize = `${Math.max(0.35, (room / after.width) * parseFloat(el.style.fontSize)).toFixed(3)}em`;
  }
}

function columnsOverflow(box: HTMLElement): boolean {
  for (const c of box.querySelectorAll<HTMLElement>(".qp-page .qp-col")) {
    const bottom = c.getBoundingClientRect().bottom;
    for (const b of c.children) if (b.getBoundingClientRect().bottom > bottom + 0.5) return true;
  }
  return false;
}

/** Lays out the paper into box. Returns the number of pages, or null if a newer layout started (isCurrent false). */
export async function layout(box: HTMLElement, p: Paper, s: PrintSettings, view: View, marks: number, isCurrent: () => boolean): Promise<number | null> {
  box.innerHTML = `<p class="qp-muted">Laying out pages…</p>`;
  await loadFonts(s.font);

  const m = document.createElement("div");
  m.className = "qp-measure qp";
  document.body.appendChild(m);
  try {
    m.innerHTML = pageShell(p, s, view, true, marks) + pageShell(p, s, view, false, marks);
    const [p1, p2] = [...m.querySelectorAll<HTMLElement>(".qp-page")];
    const col = p2!.querySelector<HTMLElement>(".qp-col")!;
    const colHeight = p2!.querySelector<HTMLElement>(".qp-cols")!.clientHeight;
    const firstPageTop = colHeight - p1!.querySelector<HTMLElement>(".qp-cols")!.clientHeight;
    const probe = document.createElement("div");
    probe.style.height = "var(--qp-gap)";
    col.appendChild(probe);
    const gap = probe.getBoundingClientRect().height;
    probe.remove();
    const colWidth = col.clientWidth;

    const blocks = buildBlocks(p, s, view);
    const els: HTMLElement[] = [];
    for (let i = 0; i < blocks.length; i += 40) {
      const tmp = document.createElement("div");
      tmp.innerHTML = blocks.slice(i, i + 40).map((b) => `<div class="qp-blk ${b.cls}">${b.pieces.join("")}</div>`).join("");
      const kids = [...tmp.children] as HTMLElement[];
      els.push(...kids);
      col.append(...kids);
      if (!isCurrent()) return null;
      await frame();
    }
    await waitImages(col);
    col.getBoundingClientRect(); // lay out the text so any fonts it needs start loading
    await document.fonts?.ready;
    if (!isCurrent()) return null;

    // "Auto" options per line: 4 if every option fits a quarter of the column, else 2, else 1
    blocks.forEach((b, i) => {
      if (!b.auto) return;
      const el = els[i]!;
      const opts = [...el.querySelectorAll<HTMLElement>(".qp-o")];
      if (!opts.length) return;
      const widest = Math.max(...opts.map((o) => { o.style.width = "max-content"; const w = o.getBoundingClientRect().width; o.style.width = ""; return w; }));
      const avail = colWidth - 8.5 * 3.78;
      const n = widest <= avail / 4 - 12 ? 4 : widest <= avail / 2 - 12 ? 2 : 1;
      if (n === 4) return;
      el.querySelectorAll(".qp-pc.qp-opts").forEach((x) => x.remove());
      const tmp = document.createElement("div");
      tmp.innerHTML = optionRows(b.auto, s, n, view === "answers").join("");
      const ref = el.querySelector(".qp-pc.qp-ans");
      if (ref) ref.before(...tmp.children);
      else el.append(...tmp.children);
    });
    fitWideMaths(col);
    await frame();

    const measured = els.map((el, i) => ({ id: i, keepWithNext: !!blocks[i]!.keepWithNext, pieces: [...el.children].map((c) => c.getBoundingClientRect().height) }));
    let pages: Page[] = [];
    for (let safety = 6; safety <= 60; safety += 18) {
      pages = paginate({ blocks: measured, colHeight: colHeight - safety, columns: s.columns, firstPageTop, gap }).pages;
      box.innerHTML = "";
      for (let pi = 0; pi < pages.length; pi++) {
        const wrap = document.createElement("div");
        wrap.innerHTML = pageShell(p, s, view, pi === 0, marks);
        const page = wrap.firstElementChild as HTMLElement;
        const cols = page.querySelectorAll<HTMLElement>(".qp-col");
        pages[pi]!.cols.forEach((parts, ci) => {
          for (const part of parts) {
            const src = els[Number(part.id)]!;
            const blk = document.createElement("div");
            blk.className = `${src.className}${part.from > 0 ? " qp-cont" : ""}`;
            for (let k = part.from; k < part.to; k++) blk.appendChild(src.children[k]!.cloneNode(true));
            cols[ci]!.appendChild(blk);
          }
        });
        page.querySelector(".qp-pno")!.textContent = `Page ${pi + 1} of ${pages.length}`;
        box.appendChild(page);
        if (pi % 4 === 3) {
          await frame();
          if (!isCurrent()) return null;
        }
      }
      await waitImages(box);
      if (!columnsOverflow(box)) break;
    }
    return pages.length;
  } finally {
    m.remove();
  }
}
