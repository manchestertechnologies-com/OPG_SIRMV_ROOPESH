// Create a paper: 1 choose (NEET / JEE Main / JEE Advanced / Assignment) -> 2 year+paper or subjects -> 3 details.
// Steps are in the address, so Back (ours or the browser's) returns to the previous step.
import { useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { Section, Structure } from "../api/types";
import { useLoad, useUi } from "../components/hooks";
import { Loading } from "../components/ui";
import { paths } from "../lib/paths";
import { sectionMarks, TYPE_LABEL } from "../lib/rich";

const KEY = "qp.new";
interface Draft {
  exam?: string;
  paperId?: string;
  subjects?: string[];
  structure?: Structure;
  examLabel?: string;
  note?: string;
  custom?: boolean;
  details?: { name: string; date: string; duration: number; klass: string; institute: string };
}
const load = (): Draft => { try { return JSON.parse(sessionStorage.getItem(KEY) || "{}") as Draft; } catch { return {}; } };
const save = (d: Draft) => { try { sessionStorage.setItem(KEY, JSON.stringify(d)); } catch { /* private window */ } };

const EXAMS: [string, string, string][] = [
  ["neet", "NEET", "Physics, Chemistry, Botany, Zoology"],
  ["jee-main", "JEE Main", "Physics, Chemistry, Mathematics"],
  ["jee-advanced", "JEE Advanced", "Physics, Chemistry, Mathematics · Paper 1 or 2 · any year 2014-2024"],
  ["assignment", "Assignment", "Any one subject or several subjects"],
];
const ALL_SUBJECTS = ["Physics", "Chemistry", "Mathematics", "Biology", "Botany", "Zoology"];
const CUSTOM_TYPES = ["single", "multi", "integer", "numerical", "match"];

function Steps({ step, exam }: { step: number; exam?: string }) {
  const second = exam === "jee-advanced" ? "Year and paper" : exam === "assignment" ? "Subjects" : null;
  const names = ["Exam", ...(second ? [second] : []), "Details"];
  const at = step === 1 ? 0 : step === 3 ? names.length - 1 : 1;
  return <div className="qp-steps">{names.map((n, i) => <span key={n} className={i === at ? "qp-on" : ""}>{i + 1}. {n}</span>)}</div>;
}

export default function NewPaper() {
  const step = Number(useParams().step || 1);
  const nav = useNavigate();
  const loc = useLocation();
  const [draft, setDraft] = useState<Draft>(load);
  const update = (d: Draft) => { setDraft(d); save(d); };
  const forward = (to: string, d: Draft) => { update(d); nav(to, { state: { qpPrev: loc.pathname } }); };
  const back = (to: string) => ((loc.state as { qpPrev?: string } | null)?.qpPrev === to ? nav(-1) : nav(to));

  useEffect(() => {
    if (step > 1 && !draft.exam) nav(paths.newPaper(), { replace: true });
    else if (step === 3 && !draft.structure) nav(paths.newPaper(2), { replace: true });
  }, [step, draft.exam, draft.structure, nav]);

  if (step === 1) return <ChooseExam draft={draft} forward={forward} back={back} />;
  if (step === 2 && draft.exam === "jee-advanced") return <ChooseYear draft={draft} forward={forward} back={back} />;
  if (step === 2) return <ChooseSubjects draft={draft} forward={forward} back={back} />;
  if (!draft.structure) return null;
  return <Details draft={draft} update={update} back={back} />;
}

interface StepProps { draft: Draft; forward: (to: string, d: Draft) => void; back: (to: string) => void }

function ChooseExam({ draft, forward, back }: StepProps) {
  const ui = useUi();
  const choose = async (exam: string) => {
    if (exam === "neet" || exam === "jee-main") {
      try {
        const r = await api.structure({ exam });
        forward(paths.newPaper(3), { exam, structure: r.structure, examLabel: r.examLabel, note: r.note ?? "", custom: false });
      } catch (e) { ui.toast((e as Error).message, "bad"); }
    } else forward(paths.newPaper(2), { exam });
  };
  return (
    <>
      <Steps step={1} exam={draft.exam} />
      <h1>Create a new paper</h1>
      <p className="qp-muted">What kind of paper is it?</p>
      <div className="qp-choices">
        {EXAMS.map(([k, title, text]) => (
          <button key={k} className={`qp-choice ${draft.exam === k ? "qp-on" : ""}`} data-exam={k} onClick={() => void choose(k)}>
            <b>{title}</b><span className="qp-muted">{text}</span>
          </button>
        ))}
      </div>
      <div className="qp-foot"><button className="qp-btn" data-back onClick={() => back(paths.home())}>Back</button></div>
    </>
  );
}

function ChooseYear({ draft, forward, back }: StepProps) {
  const ui = useUi();
  const { data, error } = useLoad(() => api.patterns(), []);
  if (!data) return <Loading error={error} />;
  const years = [...new Set(data.jeeAdvanced.map((p) => p.year))];
  const pick = async (paperId: string) => {
    try {
      const r = await api.structure({ exam: "jee-advanced", paper_id: paperId });
      forward(paths.newPaper(3), { ...draft, paperId, structure: r.structure, examLabel: r.examLabel, custom: paperId === "custom", details: undefined });
    } catch (e) { ui.toast((e as Error).message, "bad"); }
  };
  return (
    <>
      <Steps step={2} exam="jee-advanced" />
      <h1>JEE Advanced: choose the pattern</h1>
      <p className="qp-muted">Pick the year and paper whose pattern you want. The sections, question types and marking come from that year&apos;s official paper.</p>
      <div className="qp-years">
        {years.map((y) => {
          const verified = data.jeeAdvanced.find((p) => p.year === y)?.verified;
          return (
            <div className="qp-year" key={y}>
              <b>{y}</b>{!verified && <> <span className="qp-badge qp-warn" title="Marks not verified">unverified</span></>}
              <div className="qp-row">
                {[1, 2].map((n) => {
                  const id = `${y}-${n}`;
                  const marks = data.jeeAdvanced.find((p) => p.id === id)?.marksPerSubject ?? 0;
                  return <button key={id} className={`qp-btn qp-sm ${draft.paperId === id ? "qp-primary" : ""}`} data-paper={id} title={`${marks * 3} marks`} onClick={() => void pick(id)}>Paper {n}</button>;
                })}
              </div>
            </div>
          );
        })}
        <div className="qp-year"><b>Custom</b>
          <div className="qp-row"><button className={`qp-btn qp-sm ${draft.paperId === "custom" ? "qp-primary" : ""}`} data-paper="custom" onClick={() => void pick("custom")}>Make my own</button></div>
        </div>
      </div>
      <div className="qp-foot"><button className="qp-btn" data-back onClick={() => back(paths.newPaper())}>Back</button></div>
    </>
  );
}

function ChooseSubjects({ draft, forward, back }: StepProps) {
  const ui = useUi();
  const [picked, setPicked] = useState<Set<string>>(new Set(draft.subjects ?? []));
  const toggle = (s: string) => setPicked((p) => { const n = new Set(p); if (n.has(s)) n.delete(s); else n.add(s); return n; });
  const next = async () => {
    if (!picked.size) return ui.toast("Tick at least one subject.", "bad");
    const subjects = ALL_SUBJECTS.filter((s) => picked.has(s));
    try {
      const same = draft.structure && JSON.stringify(draft.subjects) === JSON.stringify(subjects);
      const r = same ? { structure: draft.structure!, examLabel: draft.examLabel! } : await api.structure({ exam: "assignment", subjects });
      forward(paths.newPaper(3), { ...draft, subjects, structure: r.structure, examLabel: r.examLabel, custom: true });
    } catch (e) { ui.toast((e as Error).message, "bad"); }
  };
  return (
    <>
      <Steps step={2} exam="assignment" />
      <h1>Assignment: choose the subjects</h1>
      <p className="qp-muted">Tick one subject or several.</p>
      <div className="qp-choices">
        {ALL_SUBJECTS.map((s) => <button key={s} className={`qp-choice ${picked.has(s) ? "qp-on" : ""}`} data-s={s} onClick={() => toggle(s)}><b>{s}</b></button>)}
      </div>
      <div className="qp-foot">
        <button className="qp-btn" data-back onClick={() => back(paths.newPaper())}>Back</button><span className="qp-sp" />
        <button className="qp-btn qp-primary qp-big" data-next onClick={() => void next()}>Next</button>
      </div>
    </>
  );
}

function Details({ draft, update, back }: { draft: Draft; update: (d: Draft) => void; back: (to: string) => void }) {
  const ui = useUi();
  const nav = useNavigate();
  const st = draft.structure!;
  const locked = !!st.locked;
  const d = draft.details ?? { name: "", date: new Date().toISOString().slice(0, 10), duration: st.durationMin, klass: "", institute: "" };
  const [busy, setBusy] = useState(false);
  const backTo = draft.exam === "neet" || draft.exam === "jee-main" ? paths.newPaper() : paths.newPaper(2);
  const setDetails = (patch: Partial<typeof d>) => update({ ...draft, details: { ...d, ...patch } });
  const setSection = (si: number, ci: number, s: Section) => {
    const next: Structure = structuredClone(st);
    next.subjects[si]!.sections[ci] = s;
    update({ ...draft, structure: next, details: d });
  };
  const changeType = async (si: number, ci: number, sec: Section, type: string) => {
    try {
      const fresh = await api.newSection({ name: sec.name, type, count: sec.count });
      setSection(si, ci, { ...fresh, id: sec.id });
    } catch (e) { ui.toast((e as Error).message, "bad"); }
  };
  const addSection = async (si: number) => {
    const sub = st.subjects[si]!;
    try {
      const s = await api.newSection({ name: `Section ${sub.sections.length + 1}`, type: "single", count: 10 });
      const next: Structure = structuredClone(st);
      next.subjects[si]!.sections.push(s);
      update({ ...draft, structure: next, details: d });
    } catch (e) { ui.toast((e as Error).message, "bad"); }
  };
  const removeSection = (si: number, ci: number) => {
    if (st.subjects[si]!.sections.length === 1) return ui.toast("A subject needs at least one section.", "bad");
    const next: Structure = structuredClone(st);
    next.subjects[si]!.sections.splice(ci, 1);
    update({ ...draft, structure: next, details: d });
  };
  const totalQ = st.subjects.reduce((n, s) => n + s.sections.reduce((m, x) => m + x.count, 0), 0);
  const totalM = st.subjects.reduce((n, s) => n + s.sections.reduce((m, x) => m + sectionMarks(x), 0), 0);

  const create = async () => {
    if (!d.name.trim()) return ui.toast("Give the paper a name.", "bad");
    setBusy(true);
    try {
      const p = await api.createPaper({ name: d.name.trim(), exam_label: draft.examLabel ?? "", date: d.date || null, duration_min: d.duration,
        klass: d.klass, institute: d.institute, structure: st });
      sessionStorage.removeItem(KEY);
      ui.toast("Paper created. Now choose its questions.");
      nav(paths.paper(p.id));
    } catch (e) { ui.toast((e as Error).message, "bad"); setBusy(false); }
  };

  return (
    <>
      <Steps step={3} exam={draft.exam} />
      <h1>Paper details</h1>
      <p className="qp-muted">{draft.examLabel}. {locked
        ? "Fill in the paper details. The sections, question types, number of questions and marks are the official pattern and cannot be changed."
        : "Everything below is filled in from the pattern; change anything you need."}</p>
      {locked && <div className="qp-note qp-info" data-testid="locked-note">This is the exact official pattern. To change sections, counts or marks, go Back and choose <b>Custom</b>.</div>}
      {!st.verified && <div className="qp-note"><b>Pattern not verified.</b> {st.unverifiedNote}</div>}
      {draft.note && <div className="qp-note qp-info">{draft.note}</div>}
      <div className="qp-card"><div className="qp-grid">
        <label className="qp-f">Paper name<input id="qp-d-name" value={d.name} placeholder="e.g. Weekly Test 5" onChange={(e) => setDetails({ name: e.target.value })} /></label>
        <label className="qp-f">Date<input type="date" value={d.date} onChange={(e) => setDetails({ date: e.target.value })} /></label>
        <label className="qp-f">Duration (minutes)<input type="number" min={5} max={600} value={d.duration} onChange={(e) => setDetails({ duration: Number(e.target.value) || d.duration })} /></label>
        <label className="qp-f">Class<input value={d.klass} placeholder="e.g. II PUC PCMB" onChange={(e) => setDetails({ klass: e.target.value })} /></label>
        <label className="qp-f">Institute name (printed at the top)<input value={d.institute} placeholder="Optional" onChange={(e) => setDetails({ institute: e.target.value })} /></label>
      </div></div>
      {st.subjects.map((sub, si) => (
        <div className="qp-card" key={sub.name}>
          <div className="qp-row"><h2>{sub.name}</h2><span className="qp-sp" />
            <span className="qp-small qp-muted">{sub.sections.reduce((n, x) => n + x.count, 0)} questions · {sub.sections.reduce((n, x) => n + sectionMarks(x), 0)} marks</span></div>
          <div className="qp-table-wrap"><table className="qp-sections">
            <thead><tr><th>Section</th><th>Question type</th><th>Questions</th><th>Marks if correct</th><th>Marks if wrong</th><th /><th>Marks</th>{draft.custom && <th />}</tr></thead>
            <tbody>{sub.sections.map((sec, ci) => {
              const m = sec.marking;
              const partial = m.partial ? (m.partial.rule === "table" ? `partial ${m.partial.threeOfFour}/${m.partial.twoOfThreeOrMore}/${m.partial.oneOfTwoOrMore}` : `partial +${m.partial.value} each`) : "";
              return (
                <tr key={sec.id} data-si={si} data-ci={ci}>
                  <td>{draft.custom ? <input className="qp-w-name" value={sec.name} onChange={(e) => setSection(si, ci, { ...sec, name: e.target.value })} /> : sec.name}</td>
                  <td>{draft.custom
                    ? <select value={sec.type} onChange={(e) => void changeType(si, ci, sec, e.target.value)}>{CUSTOM_TYPES.map((t) => <option key={t} value={t}>{TYPE_LABEL[t]}</option>)}</select>
                    : <>{TYPE_LABEL[sec.type]}{sec.set && <span className="qp-muted qp-small"> ({sec.set.sets} × {sec.set.perSet}, {sec.set.questionType})</span>}</>}</td>
                  <td>{locked ? <b data-k="count">{sec.count}</b> : <input type="number" min={1} max={300} aria-label="Number of questions" data-k="count" value={sec.count}
                    onChange={(e) => setSection(si, ci, { ...sec, count: Math.max(1, Math.min(300, Math.round(Number(e.target.value)) || 1)) })} />}</td>
                  <td>{m.perRow ? `+${m.perRow.full} per row` : locked ? `+${m.full}` : <input type="number" step={0.25} aria-label="Marks if correct" value={m.full}
                    onChange={(e) => setSection(si, ci, { ...sec, marking: { ...m, full: Number(e.target.value) || 0 } })} />}</td>
                  <td>{m.perRow ? `${m.perRow.wrong} per row` : locked ? String(m.wrong) : <input type="number" step={0.25} max={0} aria-label="Marks if wrong" value={m.wrong}
                    onChange={(e) => setSection(si, ci, { ...sec, marking: { ...m, wrong: Math.min(0, Number(e.target.value) || 0) } })} />}</td>
                  <td className="qp-small qp-muted">{partial}</td>
                  <td className="qp-small"><b>{sectionMarks(sec)}</b></td>
                  {draft.custom && <td><button className="qp-btn qp-sm qp-danger" title="Remove section" onClick={() => removeSection(si, ci)}>✕</button></td>}
                </tr>
              );
            })}</tbody>
          </table></div>
          {draft.custom && <button className="qp-btn qp-sm" onClick={() => void addSection(si)}>+ Add a section</button>}
        </div>
      ))}
      <div className="qp-card qp-row"><b data-testid="totals">Total: {totalQ} questions, {totalM} marks</b></div>
      <div className="qp-foot">
        <button className="qp-btn qp-big" data-back onClick={() => back(backTo)}>Back</button><span className="qp-sp" />
        <button className="qp-btn qp-primary qp-big" id="qp-create" disabled={busy} onClick={() => void create()}>{busy ? "Creating…" : "Create paper"}</button>
      </div>
    </>
  );
}
