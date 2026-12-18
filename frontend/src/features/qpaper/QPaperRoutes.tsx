// Mount in the ERP's router:  <Route path="/question-papers/*" element={<QPaperRoutes />} />
import { NavLink, Route, Routes } from "react-router-dom";
import "katex/dist/katex.min.css";
import "./styles/qpaper.css";
import "./styles/print.css";
import { UiProvider } from "./components/ui";
import { paths } from "./lib/paths";
import Home from "./pages/Home";
import NewPaper from "./pages/NewPaper";
import PaperPage from "./pages/Paper";
import SubjectPage from "./pages/Subject";
import PrintPage from "./pages/Print";
import { GrandList, GrandView } from "./pages/Grand";
import { lazy, Suspense, type ReactNode } from "react";

// the question bank screens load when first opened
const QuestionList = lazy(() => import("./pages/Questions").then((m) => ({ default: m.QuestionList })));
const QuestionNew = lazy(() => import("./pages/Questions").then((m) => ({ default: m.QuestionNew })));
const QuestionEdit = lazy(() => import("./pages/Questions").then((m) => ({ default: m.QuestionEdit })));
const Later = ({ children }: { children: ReactNode }) => <Suspense fallback={<div className="qp-card qp-muted">Loading…</div>}>{children}</Suspense>;

export default function QPaperRoutes() {
  return (
    <div className="qp">
      <UiProvider>
        <nav className="qp-tabs" aria-label="Question papers">
          <NavLink end to={paths.home()} className={({ isActive }) => (isActive ? "qp-on" : "")}>My papers</NavLink>
          <NavLink to={paths.newPaper()} className={({ isActive }) => (isActive ? "qp-on" : "")}>New paper</NavLink>
          <NavLink to={paths.questions()} className={({ isActive }) => (isActive ? "qp-on" : "")}>Question bank</NavLink>
          <NavLink to={paths.grand()} className={({ isActive }) => (isActive ? "qp-on" : "")}>Grand tests</NavLink>
        </nav>
        <Routes>
          <Route index element={<Home />} />
          <Route path="new" element={<NewPaper />} />
          <Route path="new/:step" element={<NewPaper />} />
          <Route path="paper/:id" element={<PaperPage />} />
          <Route path="paper/:id/subject/:si" element={<SubjectPage />} />
          <Route path="print/:id" element={<PrintPage />} />
          <Route path="questions" element={<Later><QuestionList /></Later>} />
          <Route path="questions/new" element={<Later><QuestionNew /></Later>} />
          <Route path="questions/:qid" element={<Later><QuestionEdit /></Later>} />
          <Route path="grand" element={<GrandList />} />
          <Route path="grand/:n" element={<GrandView />} />
          <Route path="*" element={<div className="qp-card">Page not found.</div>} />
        </Routes>
      </UiProvider>
    </div>
  );
}
