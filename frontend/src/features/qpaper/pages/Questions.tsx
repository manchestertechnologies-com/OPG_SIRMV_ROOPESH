// The college's own questions: list (typed and scanned), add, edit, delete. They are offered in every paper of
// the same subject, next to the bank questions.
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../api/client";
import { useLoad, useUi } from "../components/hooks";
import { QuestionEditor } from "../components/QuestionEditor";
import { SUBJECTS } from "../lib/own";
import { Html, Loading, PageHead } from "../components/ui";
import { paths } from "../lib/paths";
import { cardHTML, DIFF_LABEL, TYPE_LABEL } from "../lib/rich";

export function QuestionList() {
  const ui = useUi();
  const [subject, setSubject] = useState("");
  const [source, setSource] = useState("");
  const [search, setSearch] = useState("");
  const query: Record<string, string> = {};
  if (subject) query.subject = subject;
  if (source) query.source = source;
  if (search.trim()) query.search = search.trim();
  const list = useLoad(() => api.ownQuestions(query), [subject, source, search]);
  const status = useLoad(() => api.status(), []);

  const remove = async (id: string) => {
    if (!(await ui.confirm("Delete this question? Papers that already use it keep their copy.", "Delete"))) return;
    try {
      await api.deleteOwnQuestion(id);
      ui.toast("Question deleted.");
      list.reload();
    } catch (e) { ui.toast((e as Error).message, "bad"); }
  };

  return (
    <>
      <PageHead title="Question bank" sub="Questions your teachers typed or scanned. They appear in every paper of the same subject, under “Class Own”.">
        <Link className="qp-btn qp-primary qp-big" to={paths.newQuestion()}>+ Add a question</Link>
      </PageHead>
      {status.data && !status.data.ocr && (
        <div className="qp-note">Scanning is not set up on this server yet: add <b>MATHPIX_APP_ID</b> and <b>MATHPIX_APP_KEY</b> to the backend .env. Typing questions works.</div>
      )}
      <div className="qp-card qp-row">
        <select aria-label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)}>
          <option value="">All subjects</option>{SUBJECTS.map((s) => <option key={s}>{s}</option>)}
        </select>
        <select aria-label="Source" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Typed and scanned</option><option value="typed">Typed</option><option value="scanned">Scanned</option>
        </select>
        <input type="search" className="qp-grow" placeholder="Search the question text" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      {!list.data ? <Loading error={list.error} /> : !list.data.length ? (
        <div className="qp-card qp-empty"><p className="qp-lead">No questions yet.</p><p>Press <b>Add a question</b> to type one or scan it from a paper.</p></div>
      ) : list.data.map((o) => (
        <div className="qp-qcard" key={o.id} data-testid="own-card">
          <div className="qp-meta">
            <span className="qp-badge qp-blue">{o.subject}</span><span className="qp-badge">{o.chapter}</span>
            {o.topic && <span className="qp-badge">{o.topic}</span>}
            <span className="qp-badge">{TYPE_LABEL[o.kind]}</span><span className="qp-badge">{DIFF_LABEL[o.difficulty ?? ""]}</span>
            <span className={`qp-badge ${o.source === "scanned" ? "qp-ok" : ""}`}>{o.source === "scanned" ? "Scanned" : "Typed"}</span>
            <span className="qp-sp" />
            <Link className="qp-btn qp-sm" to={paths.editQuestion(o.id)}>Edit</Link>
            <button className="qp-btn qp-sm qp-danger" onClick={() => void remove(o.id)}>Delete</button>
          </div>
          <Html html={cardHTML(o.question)} />
        </div>
      ))}
    </>
  );
}

export function QuestionNew() {
  const nav = useNavigate();
  const ui = useUi();
  const [n, setN] = useState(0); // a fresh form after each save
  return (
    <div className="qp-card qp-narrow">
      <PageHead title="New Question" sub="Type it, or press Scan / crop beside a field to crop it from a scanned paper." />
      <QuestionEditor key={n} onSaved={() => { ui.toast("Question created successfully."); setN(n + 1); }} onCancel={() => nav(paths.questions())} />
    </div>
  );
}

export function QuestionEdit() {
  const { qid = "" } = useParams();
  const nav = useNavigate();
  const ui = useUi();
  const q = useLoad(() => api.ownQuestion(qid), [qid]);
  if (!q.data) return <Loading error={q.error} />;
  return (
    <div className="qp-card qp-narrow">
      <PageHead title="Edit question" sub="Papers that already use this question keep the version they were made with." />
      <QuestionEditor initial={q.data} onSaved={() => { ui.toast("Question saved."); nav(paths.questions()); }} onCancel={() => nav(paths.questions())} />
    </div>
  );
}
