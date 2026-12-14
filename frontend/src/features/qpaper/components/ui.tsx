import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { UiContext, type Ui } from "./hooks";

/** HTML built by lib/rich.ts (bank text escaped there; KaTeX output trusted). */
export function Html({ html, className, as = "div" }: { html: string; className?: string; as?: "div" | "span" }) {
  const Tag = as;
  return <Tag className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function UiProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ msg: string; kind: string } | null>(null);
  const [ask, setAsk] = useState<{ msg: string; yes: string; no: string; done: (v: boolean) => void } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const value = useMemo<Ui>(() => ({
    toast: (msg, kind = "ok") => {
      setToast({ msg, kind });
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setToast(null), kind === "bad" ? 5000 : 2800);
    },
    confirm: (msg, yes = "Yes", no = "Cancel") => new Promise<boolean>((done) => setAsk({ msg, yes, no, done })),
  }), []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const answer = (v: boolean) => {
    ask?.done(v);
    setAsk(null);
  };
  return (
    <UiContext.Provider value={value}>
      {children}
      <div className={`qp-toast ${toast ? "qp-show" : ""} ${toast?.kind === "bad" ? "qp-bad" : ""}`} role="status" aria-live="polite">{toast?.msg}</div>
      {ask && (
        <Dialog onClose={() => answer(false)}>
          <p className="qp-lead">{ask.msg}</p>
          <div className="qp-foot"><span className="qp-sp" />
            <button className="qp-btn" onClick={() => answer(false)}>{ask.no}</button>
            <button className="qp-btn qp-primary" onClick={() => answer(true)} autoFocus>{ask.yes}</button>
          </div>
        </Dialog>
      )}
    </UiContext.Provider>
  );
}

export function Dialog({ children, onClose, wide }: { children: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="qp-dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`qp-dialog ${wide ? "qp-wide" : ""}`} role="dialog" aria-modal="true">{children}</div>
    </div>
  );
}

export function Loading({ error, text = "Loading…" }: { error?: string; text?: string }) {
  return error ? <div className="qp-note qp-bad">{error}</div> : <div className="qp-card qp-muted">{text}</div>;
}

export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="qp-head">
      <div><h1>{title}</h1>{sub && <div className="qp-muted">{sub}</div>}</div>
      <span className="qp-sp" />
      {children}
    </div>
  );
}
