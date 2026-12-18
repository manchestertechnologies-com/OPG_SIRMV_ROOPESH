"""The college's own questions (typed or scanned), stored in this app's database.

They appear to the paper screens exactly like bank questions: same question dict, chapters listed next to the
bank chapters, filled by auto-fill and offered in manual fetch. Their chapters use a bank name of their own,
"OWN_<SUBJECT>" (e.g. OWN_PHYSICS), and their keys are "OWN:<id>".
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import re
import uuid

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage

from .models import OwnQuestion

PREFIX = "OWN:"
BANK_PREFIX = "OWN_"
CLASS_LABEL = "Own"  # how the chapter list groups them ("Class Own")


def bank_name(subject: str) -> str:
    return BANK_PREFIX + re.sub(r"[^A-Z]", "", subject.upper())


def is_own_bank(bank: str) -> bool:
    return bank.startswith(BANK_PREFIX)


def _subject_of_bank(bank: str) -> str:
    return bank[len(BANK_PREFIX):]


def to_question(o: OwnQuestion) -> dict:
    """Model row -> the same question dict the banks give (see engine/question.py)."""
    q = {
        "key": f"{PREFIX}{o.pk}", "bank": bank_name(o.subject), "id": str(o.pk),
        "subject": o.subject, "klass": o.klass, "chapter": o.chapter, "topic": o.topic,
        "exams": [], "source": o.source, "year": None,
        "kind": o.kind, "subKind": o.sub_kind if o.kind in ("single", "multi") else ("integer" if o.kind == "integer" else "decimal"),
        "difficulty": o.difficulty, "text": o.text, "images": list(o.images or []),
        "options": [{"text": str(x.get("text", "")), "images": list(x.get("images") or [])} for x in (o.options or [])],
        "answer": o.answer, "solution": o.solution, "solutionImages": list(o.solution_images or []),
        "own": True,
    }
    if q["kind"] in ("single", "multi") and (len(q["options"]) < 4 or not q["answer"]):
        q["kind"], q["invalidReason"] = "invalid", "needs four options and an answer"
    return q


def by_key(key: str) -> dict | None:
    if not key.startswith(PREFIX):
        return None
    try:
        o = OwnQuestion.objects.filter(pk=uuid.UUID(key[len(PREFIX):])).first()
    except ValueError:
        return None
    return to_question(o) if o else None


def _same_subject(subject: str):
    """All own questions of a paper subject. Botany / Zoology papers also see Biology questions."""
    s = subject.strip().lower()
    names = [subject]
    if s.startswith(("bot", "zoo")):
        names.append("Biology")
    return OwnQuestion.objects.filter(subject__in=names)


def chapters_for(subject: str) -> list[dict]:
    """Chapters of own questions, shaped like banks.chapters_for (bank OWN_<SUBJECT>, class 'Own')."""
    out: dict[tuple[str, str], dict] = {}
    for o in _same_subject(subject).only("subject", "chapter", "topic"):
        bank = bank_name(o.subject)
        c = out.setdefault((bank, o.chapter), {"bank": bank, "klass": CLASS_LABEL, "chapter": o.chapter, "count": 0, "topics": []})
        c["count"] += 1
        if o.topic:
            t = next((t for t in c["topics"] if t["topic"] == o.topic), None)
            if t:
                t["count"] += 1
            else:
                c["topics"].append({"topic": o.topic, "count": 1})
    return sorted(out.values(), key=lambda c: c["chapter"].lower())


def chapter_questions(bank: str, chapter: str) -> list[dict]:
    subject = _subject_of_bank(bank)
    rows = [o for o in OwnQuestion.objects.filter(chapter=chapter).order_by("created_at")
            if re.sub(r"[^A-Z]", "", o.subject.upper()) == subject]
    return [to_question(o) for o in rows]


# ------------------------------------------------------------------ pictures
_DATA_URL = re.compile(r"^data:(image/(?:png|jpeg|webp|gif));base64,(.+)$", re.S)
MAX_IMAGE_BYTES = 8 * 1024 * 1024


class ImageError(ValueError):
    pass


def save_image_bytes(data: bytes, ext: str = ".png") -> str:
    """Picture bytes -> permanent file in storage (R2 in the ERP); same picture, same file."""
    name = f"qpaper/own/{hashlib.sha1(data).hexdigest()}{ext}"
    if not default_storage.exists(name):
        name = default_storage.save(name, ContentFile(data))
    return default_storage.url(name)


def save_data_url(data_url: str) -> str:
    m = _DATA_URL.match(data_url or "")
    if not m:
        raise ImageError("Send the picture as a PNG, JPEG, WebP or GIF data URL.")
    try:
        data = base64.b64decode(m.group(2), validate=False)
    except (binascii.Error, ValueError):
        raise ImageError("The picture could not be read.") from None
    if not data or len(data) > MAX_IMAGE_BYTES:
        raise ImageError("The picture is empty or larger than 8 MB.")
    ext = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif"}[m.group(1)]
    return save_image_bytes(data, ext)
