import { Link } from "react-router-dom";
import { api } from "../api/client";
import { fmtDate, useLoad, useUi } from "../components/hooks";
import { Loading, PageHead } from "../components/ui";
import { paths } from "../lib/paths";

export default function Home() {
  const ui = useUi();
  const { data: papers, error, reload } = useLoad(() => api.papers(), []);

  const remove = async (id: string, name: string) => {
    if (!(await ui.confirm(`Delete the paper "${name}"? This cannot be undone.`, "Delete"))) return;
    try {
      await api.deletePaper(id);
      ui.toast("Paper deleted.");
      reload();
    } catch (e) {
      ui.toast((e as Error).message, "bad");
    }
  };

  return (
    <>
      <PageHead title="My papers" sub="Every paper you make is listed here with how complete it is.">
        <Link className="qp-btn qp-primary qp-big" to={paths.newPaper()}>+ Create a new paper</Link>
      </PageHead>
      {!papers ? <Loading error={error} /> : !papers.length ? (
        <div className="qp-card qp-empty">
          <p className="qp-lead">No papers yet.</p>
          <p>Press <b>Create a new paper</b> to make your first one. It takes a few minutes.</p>
        </div>
      ) : (
        <div className="qp-list">
          {papers.map((p) => (
            <div className="qp-card qp-paper-item" key={p.id} data-testid="paper-item">
              <div>
                <h2>{p.name}</h2>
                <div className="qp-muted qp-small">
                  {p.exam_label} · {p.question_count} questions{p.klass ? ` · ${p.klass}` : ""}{p.date ? ` · ${fmtDate(p.date)}` : ""}
                  {!p.verified && <> · <span className="qp-badge qp-warn">pattern unverified</span></>}
                </div>
              </div>
              <div>
                <div className="qp-small"><b>{p.percent}% complete</b></div>
                <div className="qp-progress" aria-label={`${p.percent}% complete`}><i style={{ width: `${p.percent}%` }} /></div>
              </div>
              <div className="qp-row">
                <Link className="qp-btn qp-primary" to={paths.paper(p.id)}>Open</Link>
                <Link className="qp-btn" to={paths.print(p.id)}>Print / PDF</Link>
                <button className="qp-btn qp-danger" onClick={() => void remove(p.id, p.name)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
