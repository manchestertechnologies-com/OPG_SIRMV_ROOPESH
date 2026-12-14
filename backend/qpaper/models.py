"""This app's own data. It lives in the project's main database (Supabase Postgres via Django migrations),
never in the college question banks, which are read-only."""

import uuid

from django.conf import settings as django_settings
from django.db import models


class Paper(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=200)
    exam_label = models.CharField(max_length=200, blank=True)
    date = models.DateField(null=True, blank=True)
    duration_min = models.PositiveIntegerField(default=180)
    klass = models.CharField("class", max_length=100, blank=True)
    institute = models.CharField(max_length=200, blank=True)
    # {"exam", "patternId", "verified", "unverifiedNote", "durationMin", "subjects": [{"name", "sections": [...]}]}
    structure = models.JSONField()
    # {section_id: [question_key | null, ...]}, one entry per slot
    slots = models.JSONField(default=dict)
    # print settings: columns, optsPerLine, labels, picture, font, fontSize, lineSpacing, qSpacing, showMarks, watermark, instructions
    settings = models.JSONField(default=dict, blank=True)
    created_by = models.ForeignKey(django_settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="qpaper_papers")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]

    def __str__(self) -> str:
        return self.name

    @property
    def percent(self) -> int:
        total = filled = 0
        for sub in self.structure.get("subjects", []):
            for s in sub["sections"]:
                total += s["count"]
                filled += sum(1 for k in self.slots.get(s["id"], []) if k)
        return round(filled * 100 / total) if total else 0

    @property
    def question_count(self) -> int:
        return sum(s["count"] for sub in self.structure.get("subjects", []) for s in sub["sections"])


class QuestionSnapshot(models.Model):
    """A copy of every question chosen into a paper (pictures moved to file storage), so a paper still prints
    the same if the bank row changes later."""

    key = models.CharField(primary_key=True, max_length=120)  # "PHY_12:<uuid>"
    data = models.JSONField()
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self) -> str:
        return self.key


class PdfJob(models.Model):
    class Status(models.TextChoices):  # same values as qpaper.choices.PDF_STATUS
        QUEUED = "queued", "Queued"
        RUNNING = "running", "Running"
        DONE = "done", "Done"
        FAILED = "failed", "Failed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    paper = models.ForeignKey(Paper, on_delete=models.CASCADE, related_name="pdf_jobs")
    view = models.CharField(max_length=20, default="paper")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.QUEUED)
    file = models.FileField(upload_to="qpaper/pdf/", blank=True)
    pages = models.PositiveIntegerField(null=True, blank=True)
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self) -> str:
        return f"{self.paper_id} {self.view} {self.status}"
