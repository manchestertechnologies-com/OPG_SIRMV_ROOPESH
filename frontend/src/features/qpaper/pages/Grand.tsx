// Grand test papers from the qbp-control bank: read-only.
import { Link, useParams } from "react-router-dom";
import { api } from "../api/client";
import { useLoad } from "../components/hooks";
import { Html, Loading, PageHead } from "../components/ui";
import { cardHTML, DIFF_LABEL } from "../lib/rich";
import { paths } from "../lib/paths";

export function GrandList() {
  const { data, error } = useLoad(() => api.grand(), []);
  return (
    <>
      <PageHead title="Grand test papers" sub="Read-only papers from the grand test bank, one per source." />
      {!data ? <Loading error={error} /> : !data.length ? <div className="qp-card qp-empty">The grand test bank has no papers.</div> : (
        <div className="qp-list">
          {data.map((g) => (
            <div className="qp-card qp-paper-item" key={g.n} data-testid="grand-item">
              <div><h2>{g.title}</h2><div className="qp-muted qp-small">Reference: {g.source}</div></div>
              <div className="qp-small">{g.count} questions · {g.subjects.join(", ")}</div>
              <Link className="qp-btn qp-primary" to={paths.grandPaper(g.n)}>View</Link>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export function GrandView() {
  const n = Number(useParams().n);
  const { data: g, error } = useLoad(() => api.grandPaper(n), [n]);
  if (!g) return <Loading error={error} />;
  return (
    <>
      <PageHead title={g.title} sub={`Reference: ${g.source} · ${g.count} questions · read-only`}>
        <Link className="qp-btn" to={paths.grand()}>Back</Link>
      </PageHead>
      <div className="qp-qlist" data-testid="grand-questions">
        {(g.questions ?? []).map((q, i) => (
          <div className="qp-qcard" key={q.key}>
            <div className="qp-meta"><b>Q{i + 1}.</b><span className="qp-badge">{q.subject}</span>
              {q.difficulty && <span className="qp-badge">{DIFF_LABEL[q.difficulty]}</span>}
              {q.kind === "invalid" && <span className="qp-badge qp-warn">not usable: {q.invalidReason}</span>}</div>
            <Html html={cardHTML(q)} />
          </div>
        ))}
      </div>
    </>
  );
}
