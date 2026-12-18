// Write or scan one question (the Tardigrade "New Question" form). Each field has its text box on the left and,
// on the right, the scan button that opens the crop window: crop the question on a scanned page, Convert, and it
// fills the field (Question & Options fills all five at once). Saved to the app's own database.
import { lazy, Suspense, useMemo, useState } from "react";
import { api } from "../api/client";
import type { Chapter, Option, OwnKind, OwnQuestion, OwnQuestionInput } from "../api/types";
import { KIND_LABEL, SUBJECTS } from "../lib/own";
import { rich } from "../lib/rich";
import { useLoad, useUi } from "./hooks";
import type { ScanResult, ScanTarget } from "./ScanDialog";
import { Html } from "./ui";

// the crop window (Cropper.js, pdf.js) loads only when it is first opened
const ScanDialog = lazy(() => import("./ScanDialog").then((m) => ({ default: m.ScanDialog })));
const SUB_KIND_LABEL = { mcq: "Plain MCQ", assertion_reason: "Assertion-Reason", statement: "Statements I/II" } as const;
type SubKind = keyof typeof SUB_KIND_LABEL;

interface Part { text: string; images: string[] }
const blankPart = (): Part => ({ text: "", images: [] });

/** Remove picture i from a part; [[img:N]] markers after it move down by one. */
function dropImage(p: Part, i: number): Part {
  const text = p.text.replace(/\[\[img:(\d+)\]\]/g, (m, n: string) => (+n === i ? "" : +n > i ? `[[img:${+n - 1}]]` : m));
  return { text, images: p.images.filter((_, k) => k !== i) };
}

export interface EditorProps {
  initial?: OwnQuestion | null;
  /** Fixed by the paper screen: the subject, and which kinds fit the slot. */
  subject?: string;
  kinds?: OwnKind[];
  submitLabel?: string;
  onSaved: (q: OwnQuestion) => void;
  onCancel?: () => void;
}

export function QuestionEditor({ initial, subject: fixedSubject, kinds, submitLabel, onSaved, onCancel }: EditorProps) {
  const ui = useUi();
  const allowed = kinds?.length ? kinds : (Object.keys(KIND_LABEL) as OwnKind[]);
  const [kind, setKind] = useState<OwnKind>(initial?.kind && allowed.includes(initial.kind) ? initial.kind : allowed[0]!);
  const [subKind, setSubKind] = useState<SubKind>((initial?.sub_kind as SubKind) || "mcq");
  const [subject, setSubject] = useState(fixedSubject ?? initial?.subject ?? "Physics");
  const [klass, setKlass] = useState(initial?.klass ?? "12");
  const [chapter, setChapter] = useState(initial?.chapter ?? "");
  const [topic, setTopic] = useState(initial?.topic ?? "");
  const [difficulty, setDifficulty] = useState<string>(initial?.difficulty ?? "medium");
  const [question, setQuestion] = useState<Part>({ text: initial?.text ?? "", images: initial?.images ?? [] });
  const [options, setOptions] = useState<Part[]>(() => {
    const o = (initial?.options ?? []).map((x) => ({ text: x.text ?? "", images: x.images ?? [] }));
    return [0, 1, 2, 3].map((i) => o[i] ?? blankPart());
  });
  const [answer, setAnswer] = useState(initial?.answer ?? "");
  const [solution, setSolution] = useState<Part>({ text: initial?.solution ?? "", images: initial?.solution_images ?? [] });
  const [scanned, setScanned] = useState(initial?.source === "scanned");
  const [scan, setScan] = useState<{ target: ScanTarget; index: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const chapters = useLoad(() => api.chapters(subject), [subject]);
  const chapterNames = useMemo(() => [...new Set((chapters.data ?? []).map((c: Chapter) => c.chapter))].sort(), [chapters.data]);
  const isMcq = kind === "single" || kind === "multi";

  const applyScan = (r: ScanResult) => {
    if (!scan) return;
    setScanned(true);
    if (r.kind === "image") {
      const add = (p: Part): Part => ({ ...p, images: [...p.images, r.url] });
      if (scan.target === "question") setQuestion(add);
      else if (scan.target === "solution") setSolution(add);
      else setOptions((os) => os.map((o, i) => (i === scan.index ? add(o) : o)));
      return;
    }
    if (r.kind === "question_options") {
      setQuestion({ text: r.text, images: r.images });
      setOptions(r.options.slice(0, 4).map((o: Option) => ({ text: o.text ?? "", images: o.images ?? [] })));
      if (!isMcq) setKind(allowed.includes("single") ? "single" : kind);
      ui.toast("Question and options filled in. Check them, then tick the answer.");
      return;
    }
    const part = { text: r.text, images: r.images };
    if (scan.target === "question") setQuestion(part);
    else if (scan.target === "solution") setSolution(part);
    else setOptions((os) => os.map((o, i) => (i === scan.index ? part : o)));
  };

  const toggleAnswer = (L: string) => {
    if (kind === "single") return setAnswer(L);
    setAnswer((a) => (a.includes(L) ? a.replace(L, "") : [...a, L].sort().join("")));
  };

  const save = async () => {
    const body: OwnQuestionInput = {
      subject, klass, chapter: chapter.trim(), topic: topic.trim(), kind, sub_kind: isMcq ? subKind : "mcq",
      difficulty: (difficulty || "") as OwnQuestionInput["difficulty"], text: question.text, images: question.images,
      options: isMcq ? options.map((o) => ({ text: o.text, images: o.images })) : [], answer: answer.trim(),
      solution: solution.text, solution_images: solution.images, source: scanned ? "scanned" : "typed",
    };
    const problem = !chapter.trim() ? "Write the chapter." : !question.text.trim() && !question.images.length ? "Write or scan the question."
      : isMcq && options.some((o) => !o.text.trim() && !o.images.length) ? "Fill in all four options."
      : !answer.trim() ? (isMcq ? "Tick the correct answer." : "Enter the answer.") : "";
    if (problem) return ui.toast(problem, "bad");
    setSaving(true);
    try {
      const q = initial ? await api.updateOwnQuestion(initial.id, body) : await api.createOwnQuestion(body);
      onSaved(q);
    } catch (e) { ui.toast((e as Error).message, "bad"); }
    setSaving(false);
  };

  const field = (label: string, required: boolean, part: Part, set: (p: Part) => void, target: ScanTarget, index = 0, rows = 3) => (
    <div className="qp-qf-field" key={`${target}-${index}`}>
      <div className="qp-qf-l">
        <label className="qp-f">{label}{required && <span className="qp-req"> *</span>}
          <textarea rows={rows} value={part.text} onChange={(e) => set({ ...part, text: e.target.value })} aria-label={label} />
        </label>
        {(part.text.trim() || part.images.length > 0) && <Html className="qp-qf-render" html={rich(part.text, part.images)} />}
        {part.images.length > 0 && (
          <div className="qp-qf-imgs">
            {part.images.map((src, i) => (
              <figure key={src + i}><Html html={rich(`[[img:${i}]]`, part.images)} />
                <button className="qp-btn qp-sm qp-danger" onClick={() => set(dropImage(part, i))}>Remove</button></figure>
            ))}
          </div>
        )}
      </div>
      <div className="qp-qf-r">
        <div className="qp-f">{label.replace(" *", "")} Image(s)</div>
        <button className="qp-btn qp-scan-btn" title="Crop from a scanned page and convert" data-testid={`scan-${target}-${index}`}
          onClick={() => setScan({ target, index })}>✎ Scan / crop</button>
      </div>
    </div>
  );

  return (
    <div className="qp-qf" data-testid="question-editor">
      <div className="qp-grid">
        <label className="qp-f">Question Type <span className="qp-req">*</span>
          <select value={kind} onChange={(e) => { setKind(e.target.value as OwnKind); setAnswer(""); }}>
            {allowed.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </label>
        {isMcq && <label className="qp-f">Style
          <select value={subKind} onChange={(e) => setSubKind(e.target.value as SubKind)}>
            {Object.entries(SUB_KIND_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select></label>}
        <label className="qp-f">Select subject <span className="qp-req">*</span>
          <select value={subject} disabled={!!fixedSubject} onChange={(e) => setSubject(e.target.value)}>
            {[...new Set([...(fixedSubject ? [fixedSubject] : []), ...SUBJECTS])].map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label className="qp-f">Class
          <select value={klass} onChange={(e) => setKlass(e.target.value)}><option value="11">11 (I PUC)</option><option value="12">12 (II PUC)</option></select>
        </label>
        <label className="qp-f">Select chapter <span className="qp-req">*</span>
          <input list="qp-chapter-list" value={chapter} onChange={(e) => setChapter(e.target.value)} placeholder="Type or pick a chapter" />
          <datalist id="qp-chapter-list">{chapterNames.map((c) => <option key={c} value={c} />)}</datalist>
        </label>
        <label className="qp-f">Topic<input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Optional" /></label>
        <label className="qp-f">Level
          <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
            <option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option><option value="">No level</option>
          </select>
        </label>
      </div>

      {field("Question", true, question, setQuestion, "question", 0, 4)}
      {isMcq && options.map((o, i) => field(`Option ${i + 1}`, true, o, (p) => setOptions((os) => os.map((x, k) => (k === i ? p : x))), "option", i, 2))}

      <div className="qp-qf-answer">
        {isMcq ? (<>
          <div className="qp-f">Answer(s) <span className="qp-req">*</span>{kind === "multi" && <span className="qp-muted qp-small"> (tick every correct option)</span>}</div>
          <div className="qp-row">{"ABCD".split("").map((L, i) => (
            <label key={L} className="qp-small qp-row"><input type={kind === "single" ? "radio" : "checkbox"} name="qp-answer" checked={answer.includes(L)}
              onChange={() => toggleAnswer(L)} /> Option ({i + 1})</label>
          ))}</div>
        </>) : (
          <label className="qp-f">Answer <span className="qp-req">*</span>
            <input value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder={kind === "integer" ? "e.g. 12" : "e.g. 2.50"} />
          </label>
        )}
      </div>

      {field("Solution", false, solution, setSolution, "solution", 0, 4)}

      <div className="qp-foot">
        {onCancel && <button className="qp-btn" onClick={onCancel}>Cancel</button>}
        <span className="qp-sp" />
        <span className="qp-muted qp-small">{scanned ? "Scanned question" : "Typed question"}</span>
        <button className="qp-btn qp-primary qp-big" data-testid="qf-save" disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : submitLabel ?? (initial ? "Save changes" : "Create Question")}
        </button>
      </div>
      {scan && <Suspense fallback={null}><ScanDialog target={scan.target} onClose={() => setScan(null)} onResult={applyScan} /></Suspense>}
    </div>
  );
}
