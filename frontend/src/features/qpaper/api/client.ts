// Typed calls to the Django API. Cookies are sent (credentials: "include") and Django's CSRF token is added to
// writes, so it works with the ERP's cookie-based login.
import { qpConfig } from "../config";
import type {
  AutofillResult, Chapter, GrandPaper, OcrMode, OcrResult, OwnQuestion, OwnQuestionInput, Paper, PaperListItem, Patterns, PdfJob, QuestionPage, Section, Slots,
  Status, Structure,
} from "./types";

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

function csrfToken(): string {
  const m = document.cookie.match(/(?:^|;\s*)csrftoken=([^;]+)/);
  return m ? decodeURIComponent(m[1] ?? "") : "";
}

/** "/api/qpaper/..." or "/media/..." from the API -> a URL the browser can load. */
export function apiUrl(path: string): string {
  if (/^(https?:|data:|blob:)/.test(path)) return path;
  return `${qpConfig().apiUrl}${path.startsWith("/") ? path : `/${path}`}`;
}

function messageOf(data: unknown, status: number): string {
  if (data && typeof data === "object") {
    const d = data as Record<string, unknown>;
    if (typeof d.detail === "string") return d.detail;
    const first = Object.entries(d)[0];
    if (first) {
      const [field, v] = first;
      const text = Array.isArray(v) ? String(v[0]) : typeof v === "string" ? v : JSON.stringify(v);
      return field === "non_field_errors" ? text : `${field.replace(/_/g, " ")}: ${text}`;
    }
  }
  return status === 503 ? "The question bank could not be reached." : `Request failed (${status}).`;
}

async function call<T>(path: string, init: { method?: string; body?: unknown; query?: Record<string, string> } = {}): Promise<T> {
  const method = init.method ?? "GET";
  const qs = init.query ? `?${new URLSearchParams(init.query)}` : "";
  const headers: Record<string, string> = { Accept: "application/json", ...qpConfig().headers() };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") headers["X-CSRFToken"] = csrfToken();
  const r = await fetch(apiUrl(`${qpConfig().apiPrefix}${path}${qs}`), {
    method, headers, credentials: "include", body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (r.status === 204) return undefined as T;
  const data: unknown = await r.json().catch(() => null);
  if (!r.ok) throw new ApiError(messageOf(data, r.status), r.status);
  return data as T;
}

export interface ChapterRef { bank: string; chapter: string }

export const api = {
  patterns: () => call<Patterns>("/patterns/"),
  structure: (body: { exam: string; paper_id?: string; subjects?: string[] }) =>
    call<{ structure: Structure; examLabel: string; note?: string }>("/structure/", { method: "POST", body }),
  refreshStructure: (st: Structure) => call<Structure>("/structure/refresh/", { method: "POST", body: st }),
  newSection: (body: { name: string; type: string; count: number }) => call<Section>("/structure/new-section/", { method: "POST", body }),

  papers: () => call<PaperListItem[]>("/papers/"),
  createPaper: (body: { name: string; exam_label: string; date: string | null; duration_min: number; klass: string; institute: string; structure: Structure }) =>
    call<Paper>("/papers/", { method: "POST", body }),
  paper: (id: string, printToken?: string) => call<Paper>(`/papers/${id}/`, printToken ? { query: { print_token: printToken } } : {}),
  updatePaper: (id: string, body: Partial<Pick<Paper, "name" | "date" | "duration_min" | "klass" | "institute" | "settings">>) =>
    call<Paper>(`/papers/${id}/`, { method: "PATCH", body }),
  deletePaper: (id: string) => call<void>(`/papers/${id}/`, { method: "DELETE" }),
  saveSubject: (id: string, si: number, slots: Slots) => call<Paper>(`/papers/${id}/subjects/${si}/`, { method: "PUT", body: { slots } }),
  autofill: (id: string, body: { subject_index: number; chapters: ChapterRef[]; slots: Slots; difficulty?: Record<string, number>; types?: Record<string, number>; seed?: number }) =>
    call<AutofillResult>(`/papers/${id}/autofill/`, { method: "POST", body }),
  startPdf: (id: string, view: string) => call<PdfJob>(`/papers/${id}/pdf/`, { method: "POST", body: { view } }),
  pdfJob: (jobId: string) => call<PdfJob>(`/pdf-jobs/${jobId}/`),

  chapters: (subject: string) => call<Chapter[]>("/bank/chapters/", { query: { subject } }),
  browse: (body: { paper_id: string; section_id: string; chapters: ChapterRef[]; topic?: string; difficulty?: string; sub_kind?: string; search?: string; hide_used?: boolean; offset?: number; limit?: number }) =>
    call<QuestionPage>("/bank/questions/", { method: "POST", body }),
  swap: (body: { paper_id: string; section_id: string; key: string; in_paper: string[] }) => call<QuestionPage>("/bank/swap/", { method: "POST", body }),

  grand: () => call<GrandPaper[]>("/grand/"),
  grandPaper: (n: number) => call<GrandPaper>(`/grand/${n}/`),

  status: () => call<Status>("/status/"),
  ownQuestions: (query: Record<string, string> = {}) => call<OwnQuestion[]>("/questions/", { query }),
  ownQuestion: (id: string) => call<OwnQuestion>(`/questions/${id}/`),
  createOwnQuestion: (body: OwnQuestionInput) => call<OwnQuestion>("/questions/", { method: "POST", body }),
  updateOwnQuestion: (id: string, body: Partial<OwnQuestionInput>) => call<OwnQuestion>(`/questions/${id}/`, { method: "PATCH", body }),
  deleteOwnQuestion: (id: string) => call<void>(`/questions/${id}/`, { method: "DELETE" }),
  /** Read a crop of a scanned paper (data URL). */
  ocrRead: (image: string, mode: OcrMode) => call<OcrResult>("/ocr/read/", { method: "POST", body: { image, mode } }),
  /** Store a cropped picture; returns its URL. */
  uploadImage: (image: string) => call<{ url: string }>("/images/", { method: "POST", body: { image } }),
};
