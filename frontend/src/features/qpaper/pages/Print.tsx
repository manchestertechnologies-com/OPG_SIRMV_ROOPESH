// Print screen: settings on the left, true A4 pages on the right. Views: question paper, paper with answers,
// answer key, solutions. With ?pdf=1 (used by the PDF worker and by "Print") only the pages are shown, at the top
// level of the document, so the ERP's own sidebar and header never appear in the printout.
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, apiUrl } from "../api/client";
import type { Paper, PrintSettings } from "../api/types";
import { useUi } from "../components/hooks";
import { Loading, PageHead } from "../components/ui";
import { DEFAULTS, layout, VIEWS, type View } from "../lib/layout";
import { paths } from "../lib/paths";
import { sectionMarks } from "../lib/rich";

declare global {
  interface Window { __layoutDone?: boolean }
}

const FONTS = ["Times New Roman", "Cambria", "Georgia", "Arial", "Calibri"];

export default function PrintPage() {
  const id = useParams().id!;
  const [sp, setSp] = useSearchParams();
  const pdf = sp.get("pdf") === "1";
  const token = sp.get("token") ?? undefined;
  const view = (Object.keys(VIEWS).includes(sp.get("view") ?? "") ? sp.get("view") : "paper") as View;
  const [paper, setPaper] = useState<Paper | null>(null);
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<PrintSettings>(DEFAULTS);

  useEffect(() => {
    window.__layoutDone = false;
    api.paper(id, token).then((p) => { setPaper(p); setSettings({ ...DEFAULTS, ...p.settings }); }).catch((e: Error) => setError(e.message));
  }, [id, token]);

  if (!paper) return <Loading error={error} />;
  if (pdf) return <PdfMode paper={paper} settings={settings} view={view} autoprint={sp.get("autoprint") === "1"} />;
  return <Screen paper={paper} settings={settings} setSettings={setSettings} view={view}
    setView={(v) => setSp((old) => { const n = new URLSearchParams(old); n.set("view", v); return n; }, { replace: true })} />;
}

function usePages(paper: Paper, settings: PrintSettings, view: View, onDone?: (n: number) => void) {
  const box = useRef<HTMLDivElement>(null);
  const run = useRef(0);
  const [pages, setPages] = useState<number | null>(null);
  const marks = useMemo(() => paper.structure.subjects.reduce((n, s) => n + s.sections.reduce((m, x) => m + sectionMarks(x), 0), 0), [paper]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const mine = ++run.current;
    window.__layoutDone = false;
    setPages(null);
    layout(el, paper, settings, view, marks, () => run.current === mine).then((n) => {
      if (n === null || run.current !== mine) return;
      setPages(n);
      window.__layoutDone = true;
      onDone?.(n);
    }).catch((e: Error) => { el.innerHTML = `<div class="qp-note qp-bad">${e.message}</div>`; });
  }, [paper, settings, view, marks, onDone]);
  return { box, pages };
}

function PdfMode({ paper, settings, view, autoprint }: { paper: Paper; settings: PrintSettings; view: View; autoprint: boolean }) {
  const host = useMemo(() => { const d = document.createElement("div"); d.id = "qp-print-root"; d.className = "qp"; return d; }, []);
  useEffect(() => {
    document.body.appendChild(host);
    document.body.classList.add("qp-printing");
    return () => { host.remove(); document.body.classList.remove("qp-printing"); };
  }, [host]);
  const done = useMemo(() => (autoprint ? () => window.setTimeout(() => window.print(), 200) : undefined), [autoprint]);
  const { box } = usePages(paper, settings, view, done);
  return createPortal(<div id="qp-pages" className="qp-pages" ref={box} />, host);
}

function Screen({ paper, settings, setSettings, view, setView }: {
  paper: Paper; settings: PrintSettings; setSettings: (s: PrintSettings) => void; view: View; setView: (v: View) => void;
}) {
  const ui = useUi();
  const { box, pages } = usePages(paper, settings, view);
  const [making, setMaking] = useState(false);
  const saveTimer = useRef<number | undefined>(undefined);

  const change = (patch: Partial<PrintSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => { api.updatePaper(paper.id, { settings: next }).catch(() => undefined); }, 600);
  };
  const printIt = () => window.open(`${paths.print(paper.id, view)}&pdf=1&autoprint=1`, "_blank", "noopener");
  const downloadPdf = async () => {
    setMaking(true);
    try {
      let job = await api.startPdf(paper.id, view);
      for (let i = 0; i < 180 && (job.status === "queued" || job.status === "running"); i++) {
        await new Promise((r) => setTimeout(r, 1000));
        job = await api.pdfJob(job.id);
      }
      if (job.status !== "done" || !job.file_url) throw new Error(job.error || "The PDF could not be made.");
      const a = document.createElement("a");
      a.href = apiUrl(job.file_url);
      a.download = `${paper.name} - ${VIEWS[view]}.pdf`;
      a.target = "_blank";
      a.rel = "noopener";
      a.click();
      ui.toast(`PDF ready: ${job.pages} pages, the same as on screen.`);
    } catch (e) { ui.toast((e as Error).message, "bad"); }
    setMaking(false);
  };

  return (
    <div className="qp-wide">
      <PageHead title={`${paper.name}: print`} sub={`${paper.exam_label} · ${paper.percent}% complete`}>
        <Link className="qp-btn" to={paths.paper(paper.id)}>Back</Link>
        <button className="qp-btn" onClick={printIt}>Print</button>
        <button className="qp-btn qp-primary" id="qp-pdf" disabled={making} onClick={() => void downloadPdf()}>{making ? "Making PDF…" : "Download PDF"}</button>
      </PageHead>
      {paper.percent < 100 && <div className="qp-note">This paper is {paper.percent}% complete: empty slots print as &quot;Question not chosen yet&quot;.</div>}
      <div className="qp-print-wrap">
        <Panel s={settings} change={change} />
        <div>
          <div className="qp-views">
            {(Object.keys(VIEWS) as View[]).map((v) => <button key={v} className={`qp-btn ${v === view ? "qp-primary" : ""}`} data-view={v} onClick={() => setView(v)}>{VIEWS[v]}</button>)}
            <span className="qp-muted qp-small" data-testid="page-count">{pages === null ? "" : `${pages} page${pages === 1 ? "" : "s"}`}</span>
          </div>
          <div className="qp-pages-scroll"><div id="qp-pages" className="qp-pages" ref={box} /></div>
        </div>
      </div>
    </div>
  );
}

function Seg<T extends string | number | boolean>({ value, options, onPick, name }: { value: T; options: [T, string][]; onPick: (v: T) => void; name: string }) {
  return <div className="qp-seg" data-seg={name}>{options.map(([v, l]) => <button key={String(v)} type="button" data-v={String(v)} className={v === value ? "qp-on" : ""} onClick={() => onPick(v)}>{l}</button>)}</div>;
}

function Panel({ s, change }: { s: PrintSettings; change: (p: Partial<PrintSettings>) => void }) {
  const num = (k: "fontSize" | "lineSpacing" | "qSpacing", min: number, max: number) => (e: ChangeEvent<HTMLInputElement>) => {
    const v = Number(e.target.value);
    if (!Number.isNaN(v)) change({ [k]: Math.max(min, Math.min(max, v)) });
  };
  return (
    <div className="qp-card qp-print-panel">
      <h2>Page settings</h2>
      <div className="qp-f">Columns<Seg name="columns" value={s.columns} options={[[1, "1 column"], [2, "2 columns"]]} onPick={(v) => change({ columns: v })} /></div>
      <div className="qp-f">Options per line<Seg name="optsPerLine" value={s.optsPerLine} options={[["auto", "Auto"], [1, "1"], [2, "2"], [4, "4"]]} onPick={(v) => change({ optsPerLine: v })} /></div>
      <div className="qp-f">Option labels<Seg name="labels" value={s.labels} options={[["(A)", "(A)"], ["(a)", "(a)"], ["(1)", "(1)"], ["A.", "A."]]} onPick={(v) => change({ labels: v })} /></div>
      <div className="qp-f">Pictures<Seg name="picture" value={s.picture} options={[["below", "Below the text"], ["beside", "Beside the text"]]} onPick={(v) => change({ picture: v })} /></div>
      <label className="qp-f">Font<select value={s.font} onChange={(e) => change({ font: e.target.value })}>{FONTS.map((f) => <option key={f}>{f}</option>)}</select></label>
      <label className="qp-f">Font size (pt)<input type="number" min={8} max={16} step={0.5} value={s.fontSize} onChange={num("fontSize", 8, 16)} /></label>
      <label className="qp-f">Line spacing<input type="number" min={1} max={2.2} step={0.05} value={s.lineSpacing} onChange={num("lineSpacing", 1, 2.2)} /></label>
      <label className="qp-f">Space between questions (mm)<input type="number" min={0} max={20} step={0.5} value={s.qSpacing} onChange={num("qSpacing", 0, 20)} /></label>
      <div className="qp-f">Show marks on each question<Seg name="showMarks" value={s.showMarks} options={[[true, "Yes"], [false, "No"]]} onPick={(v) => change({ showMarks: v })} /></div>
      <div className="qp-f">Section instructions<Seg name="instructions" value={s.instructions} options={[[true, "Print"], [false, "Hide"]]} onPick={(v) => change({ instructions: v })} /></div>
      <label className="qp-f">Watermark<input value={s.watermark} placeholder="e.g. CONFIDENTIAL" onChange={(e) => change({ watermark: e.target.value })} /></label>
    </div>
  );
}
