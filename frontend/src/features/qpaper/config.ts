// How the module talks to the backend. The ERP can override any of this once, at start-up:
//   configureQPaper({ apiUrl: import.meta.env.VITE_API_URL, basePath: "/question-papers", headers: () => ({...}) })

export interface QPaperConfig {
  /** Origin of the Django API ("" = same origin, e.g. behind the Vite proxy). Defaults to VITE_API_URL. */
  apiUrl: string;
  /** Where the qpaper app is mounted in Django's urls.py. */
  apiPrefix: string;
  /** Route where <QPaperRoutes/> is mounted in the React router. */
  basePath: string;
  /** Extra request headers (for example an auth header, if the ERP does not use cookies). */
  headers: () => Record<string, string>;
}

const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};

let current: QPaperConfig = {
  apiUrl: (env.VITE_API_URL ?? "").replace(/\/$/, ""),
  apiPrefix: "/api/qpaper",
  basePath: "/question-papers",
  headers: () => ({}),
};

export function configureQPaper(c: Partial<QPaperConfig>): void {
  current = { ...current, ...c, apiUrl: (c.apiUrl ?? current.apiUrl).replace(/\/$/, "") };
}

export const qpConfig = (): QPaperConfig => current;
