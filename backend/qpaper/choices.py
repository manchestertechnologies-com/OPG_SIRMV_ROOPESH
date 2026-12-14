"""Choice lists used by the API. Named in the OpenAPI schema through SPECTACULAR_SETTINGS["ENUM_NAME_OVERRIDES"]
(see QPAPER_ENUM_NAME_OVERRIDES) so they never clash with the ERP's own enums."""

EXAMS = [("neet", "NEET"), ("jee-main", "JEE Main"), ("jee-advanced", "JEE Advanced"), ("custom", "Custom"), ("assignment", "Assignment")]
DIFFICULTIES = [("easy", "Easy"), ("medium", "Medium"), ("hard", "Hard")]
VIEWS = [("paper", "Question paper"), ("answers", "Paper with answers"), ("key", "Answer key"), ("solutions", "Solutions")]
SECTION_TYPES = [("single", "Single correct"), ("multi", "One or more correct"), ("integer", "Integer"), ("numerical", "Numerical"), ("match", "Matching lists")]
PDF_STATUS = [("queued", "Queued"), ("running", "Running"), ("done", "Done"), ("failed", "Failed")]

# Add to the project's SPECTACULAR_SETTINGS: {"ENUM_NAME_OVERRIDES": {**QPAPER_ENUM_NAME_OVERRIDES, ...}}
QPAPER_ENUM_NAME_OVERRIDES = {
    "QPaperExamEnum": "qpaper.choices.EXAMS",
    "QPaperDifficultyEnum": "qpaper.choices.DIFFICULTIES",
    "QPaperViewEnum": "qpaper.choices.VIEWS",
    "QPaperSectionTypeEnum": "qpaper.choices.SECTION_TYPES",
    "QPaperPdfStatusEnum": "qpaper.choices.PDF_STATUS",
}
