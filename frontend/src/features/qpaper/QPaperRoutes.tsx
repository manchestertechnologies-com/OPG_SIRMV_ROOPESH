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

export default function QPaperRoutes() {
  return (
    <div className="qp">
      <UiProvider>
        <nav className="qp-tabs" aria-label="Question papers">
          <NavLink end to={paths.home()} className={({ isActive }) => (isActive ? "qp-on" : "")}>My papers</NavLink>
          <NavLink to={paths.newPaper()} className={({ isActive }) => (isActive ? "qp-on" : "")}>New paper</NavLink>
          <NavLink to={paths.grand()} className={({ isActive }) => (isActive ? "qp-on" : "")}>Grand tests</NavLink>
        </nav>
        <Routes>
          <Route index element={<Home />} />
          <Route path="new" element={<NewPaper />} />
          <Route path="new/:step" element={<NewPaper />} />
          <Route path="paper/:id" element={<PaperPage />} />
          <Route path="paper/:id/subject/:si" element={<SubjectPage />} />
          <Route path="print/:id" element={<PrintPage />} />
          <Route path="grand" element={<GrandList />} />
          <Route path="grand/:n" element={<GrandView />} />
          <Route path="*" element={<div className="qp-card">Page not found.</div>} />
        </Routes>
      </UiProvider>
    </div>
  );
}
