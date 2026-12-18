// Labels for the college's own (typed / scanned) questions.
import type { OwnKind } from "../api/types";

export const SUBJECTS = ["Physics", "Chemistry", "Mathematics", "Biology", "Botany", "Zoology"];

export const KIND_LABEL: Record<OwnKind, string> = {
  single: "Single correct (A-D)", multi: "One or more correct (A-D)", integer: "Integer answer", numerical: "Numerical value answer",
};
