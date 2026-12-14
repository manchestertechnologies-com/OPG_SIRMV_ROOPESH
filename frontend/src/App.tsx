// Development shell only: a stand-in for the Campus ERP layout (sidebar + top bar) so the module can be seen and
// tested the way it will sit inside the ERP. In the ERP, only the <Route> line below is added to its router.
import { Link, Navigate, Route, Routes } from "react-router-dom";
import { QPaperRoutes, configureQPaper } from "./features/qpaper";

configureQPaper({ basePath: "/question-papers" });

export default function App() {
  return (
    <div className="dev-erp">
      <aside className="dev-side">
        <div className="dev-logo">SM</div>
        <Link className="dev-item dev-on" to="/question-papers">Question papers</Link>
        <span className="dev-item">Attendance</span>
        <span className="dev-item">Timetable</span>
        <span className="dev-item">Exams</span>
      </aside>
      <div className="dev-main">
        <header className="dev-top"><b>SIR MV Campus ERP</b><span className="dev-sub">development shell</span></header>
        <main className="dev-content">
          <Routes>
            <Route path="/" element={<Navigate to="/question-papers" replace />} />
            <Route path="/question-papers/*" element={<QPaperRoutes />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
