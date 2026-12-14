// Paper screen: a box per subject, a row per section, a white slot per question that turns green when saved.
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api/client";
import type { Paper } from "../api/types";
import { fmtDate, useLoad, useUi } from "../components/hooks";
import { Dialog, Loading, PageHead } from "../components/ui";
import { paths } from "../lib/paths";
import { questionMarks, sectionMarks, TYPE_LABEL } from "../lib/rich";

export default function PaperPage() {
  const id = useParams().id!;
  const { data: p, error, reload } = useLoad(() => api.paper(id), [id]);
  const [editing, setEditing] = useState(false);
  if (!p) return <Loading error={error} />;
  const st = p.structure;
  const marks = st.subjects.reduce((n, s) => n + s.sections.reduce((m, x) => m + sectionMarks(x), 0), 0);
  const filledIn = (si: number) => st.subjects[si]!.sections.reduce((n, s) => n + (p.slots[s.id] ?? []).filter(Boolean).length, 0);
  const countIn = (si: number) => st.subjects[si]!.sections.reduce((n, s) => n + s.count, 0);

  return (
    <>
      <PageHead title={p.name} sub={`${p.exam_label}${p.klass ? ` · ${p.klass}` : ""}${p.date ? ` · ${fmtDate(p.date)}` : ""} · ${p.duration_min} minutes · ${p.question_count} questions · ${marks} marks`}>
        <Link className="qp-btn" to={paths.home()}>Back</Link>
        <button className="qp-btn" onClick={() => setEditing(true)}>Edit details</button>
        <Link className="qp-btn qp-primary" to={paths.print(p.id)}>Print / PDF</Link>
      </PageHead>
      {!st.verified && <div className="qp-note"><b>Pattern not verified.</b> {st.unverifiedNote}</div>}
      <div className="qp-card qp-row">
        <b className="qp-lead" data-testid="percent">{p.percent}% complete</b>
        <div className="qp-progress qp-grow"><i style={{ width: `${p.percent}%` }} /></div>
      </div>
      <div className="qp-subjects">
        {st.subjects.map((sub, si) => (
          <div className="qp-card" key={sub.name}>
            <h2>{sub.name} <span className={`qp-badge ${filledIn(si) === countIn(si) ? "qp-ok" : ""}`}>{filledIn(si)} / {countIn(si)}</span></h2>
            {sub.sections.map((s) => (
              <div className="qp-sec" key={s.id}>
                <div className="qp-sec-h">{s.name} · {TYPE_LABEL[s.type]} · {s.count} × {questionMarks(s)} = {sectionMarks(s)} marks</div>
                <div className="qp-slots">
                  {(p.slots[s.id] ?? []).map((k, i) => <span key={i} className={`qp-slot ${k ? "qp-filled" : ""}`} title={k ? "Chosen" : "Empty"}>{i + 1}</span>)}
                </div>
              </div>
            ))}
            <div className="qp-foot"><Link className="qp-btn qp-primary" to={paths.subject(p.id, si)}>{filledIn(si) ? "Change questions" : "Choose questions"}</Link></div>
          </div>
        ))}
      </div>
      {editing && <EditDetails paper={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
    </>
  );
}

function EditDetails({ paper, onClose, onSaved }: { paper: Paper; onClose: () => void; onSaved: () => void }) {
  const ui = useUi();
  const [f, setF] = useState({ name: paper.name, date: paper.date ?? "", duration_min: paper.duration_min, klass: paper.klass, institute: paper.institute });
  const saveIt = async () => {
    if (!f.name.trim()) return ui.toast("Give the paper a name.", "bad");
    try {
      await api.updatePaper(paper.id, { ...f, name: f.name.trim(), date: f.date || null });
      ui.toast("Saved.");
      onSaved();
    } catch (e) { ui.toast((e as Error).message, "bad"); }
  };
  return (
    <Dialog onClose={onClose}>
      <h2>Paper details</h2>
      <div className="qp-grid">
        <label className="qp-f">Paper name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="qp-f">Date<input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
        <label className="qp-f">Duration (minutes)<input type="number" value={f.duration_min} onChange={(e) => setF({ ...f, duration_min: Number(e.target.value) || f.duration_min })} /></label>
        <label className="qp-f">Class<input value={f.klass} onChange={(e) => setF({ ...f, klass: e.target.value })} /></label>
        <label className="qp-f">Institute name<input value={f.institute} onChange={(e) => setF({ ...f, institute: e.target.value })} /></label>
      </div>
      <p className="qp-muted qp-small">The number of questions and the marks are fixed once the paper is made. To change them, create a new paper.</p>
      <div className="qp-foot"><span className="qp-sp" /><button className="qp-btn" onClick={onClose}>Cancel</button><button className="qp-btn qp-primary" onClick={() => void saveIt()}>Save</button></div>
    </Dialog>
  );
}
