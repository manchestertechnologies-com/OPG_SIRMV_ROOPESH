// Shapes of the JSON parts of the API (structure, sections, questions). The rest comes from the generated
// OpenAPI types in schema.d.ts (npm run gen:api).
import type { components } from "./schema";

export type PaperListItem = components["schemas"]["QPaperPaperList"];
export type PdfJob = components["schemas"]["QPaperPdfJob"];
export type Status = components["schemas"]["QPaperStatus"];
export type OcrMode = components["schemas"]["QPaperOcrModeEnum"];
export type OcrResult = components["schemas"]["QPaperOcrResult"];
export type OwnKind = components["schemas"]["QPaperQuestionKindEnum"];
/** A question typed in or scanned by a teacher (stored in this app's database). */
export type OwnQuestion = Omit<components["schemas"]["QPaperOwnQuestion"], "question"> & { question: Question };
export type OwnQuestionInput = Pick<components["schemas"]["QPaperOwnQuestionRequest"],
  "subject" | "klass" | "chapter" | "topic" | "kind" | "sub_kind" | "difficulty" | "text" | "images" | "options" | "answer" | "solution" | "solution_images" | "source">;
export type Chapter = Omit<components["schemas"]["QPaperChapter"], "topics"> & { topics: { topic: string; count: number }[] };

export type SectionType = "single" | "multi" | "integer" | "numerical" | "match" | "matrix" | "paragraph";
export type QuestionKind = "single" | "multi" | "integer" | "numerical" | "match" | "matrix" | "invalid";
export type Difficulty = "easy" | "medium" | "hard" | "";

export interface Marking {
  full: number;
  unanswered: number;
  wrong: number;
  partial?: { rule: "perCorrect"; value: number } | { rule: "table"; threeOfFour: number; twoOfThreeOrMore: number; oneOfTwoOrMore: number };
  perRow?: { full: number; unanswered: number; wrong: number };
}

export interface Section {
  id: string;
  name: string;
  type: SectionType;
  questionType: string;
  count: number;
  marking: Marking;
  answer?: { decimals?: number; min?: number; max?: number; roundToInteger?: boolean };
  set?: { label: string; sets: number; perSet: number; questionType: string };
  match?: { listI?: number; listII?: number; sets?: number; perSet?: number };
  matrix?: { rows: string[]; cols: string[] };
  instructions: string[];
}

export interface Subject { name: string; sections: Section[] }

export interface Structure {
  exam: string;
  patternId: string;
  verified: boolean;
  /** Official JEE Advanced year paper: sections, types, counts and marks cannot be changed. */
  locked?: boolean;
  unverifiedNote: string;
  durationMin: number;
  subjects: Subject[];
}

export interface Option { text: string; images: string[] }

export interface Question {
  key: string;
  bank: string;
  id: string;
  subject: string;
  klass: string;
  chapter: string;
  topic: string;
  kind: QuestionKind;
  subKind: string;
  difficulty: Difficulty;
  text: string;
  images: string[];
  options: Option[];
  answer: string;
  solution: string;
  solutionImages: string[];
  lists?: { leftLabel: string; rightLabel: string; leftKeys?: string[]; rightKeys?: string[]; left: string[]; right: string[] };
  assertion?: string;
  reason?: string;
  statements?: [string, string];
  invalidReason?: string;
  usedEarlier?: boolean;
  source?: string;
}

export type Slots = Record<string, (string | null)[]>;

export interface PrintSettings {
  columns: 1 | 2;
  optsPerLine: "auto" | 1 | 2 | 4;
  labels: "(A)" | "(a)" | "(1)" | "A.";
  picture: "below" | "beside";
  font: string;
  fontSize: number;
  lineSpacing: number;
  qSpacing: number;
  showMarks: boolean;
  watermark: string;
  instructions: boolean;
}

export interface Paper {
  id: string;
  name: string;
  exam_label: string;
  date: string | null;
  duration_min: number;
  klass: string;
  institute: string;
  structure: Structure;
  slots: Slots;
  settings: Partial<PrintSettings>;
  percent: number;
  question_count: number;
  questions: Record<string, Question>;
}

export interface Fill { sectionId: string; index: number; key: string }
export interface AutofillResult { fills: Fill[]; shortfalls: string[]; questions: Record<string, Question> }
export interface QuestionPage { total: number; items: Question[] }
export interface GrandPaper { n: number; title: string; source: string; count: number; subjects: string[]; questions?: Question[] }
export interface Patterns {
  jeeAdvanced: { id: string; year: number; paper: number; verified: boolean; marksPerSubject: number }[];
  neet: { label: string };
  jeeMain: { label: string };
}
