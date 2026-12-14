import { createContext, useCallback, useContext, useEffect, useState } from "react";

export interface Ui {
  toast: (msg: string, kind?: "ok" | "bad") => void;
  confirm: (msg: string, yes?: string, no?: string) => Promise<boolean>;
}
export const UiContext = createContext<Ui | null>(null);

export function useUi(): Ui {
  const ui = useContext(UiContext);
  if (!ui) throw new Error("useUi must be used inside <UiProvider>");
  return ui;
}

/** Load data for a screen; returns the error message if it fails. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): { data: T | null; error: string; reload: () => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const run = useCallback(fn, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let alive = true;
    setError("");
    run().then((d) => { if (alive) setData(d); }).catch((e: Error) => { if (alive) setError(e.message); });
    return () => { alive = false; };
  }, [run, tick]);
  return { data, error, reload: () => setTick((t) => t + 1) };
}

export const fmtDate = (d: string | null | undefined): string =>
  d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
