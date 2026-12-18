"""Paper operations used by the API: saving a subject, snapshots, questions used in earlier papers."""

from __future__ import annotations

import hashlib
import mimetypes
import re

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage

from . import banks, own
from .engine.question import fits_section
from .models import Paper, QuestionSnapshot

_BANK_IMG = re.compile(r"/bank-image/([^/]+)/([^/]+)/([^/]+)/(\d+)/?$")


class PaperError(Exception):
    """A problem the teacher can fix (shown as-is)."""


def sections(paper: Paper):
    for si, sub in enumerate(paper.structure["subjects"]):
        for s in sub["sections"]:
            yield si, sub, s


def used_keys(except_id=None) -> set[str]:
    """Questions in every paper except one: 'prefer questions not used in earlier papers'."""
    out: set[str] = set()
    for slots in Paper.objects.exclude(pk=except_id).values_list("slots", flat=True):
        for keys in (slots or {}).values():
            out.update(k for k in keys if k)
    return out


def _store_image(ref: str) -> str:
    """A bank picture reference -> a permanent file in storage (R2 in production). Other URLs stay."""
    m = _BANK_IMG.search(ref)
    if not m:
        return ref
    got = banks.bank_image(m.group(1), m.group(2), m.group(3), int(m.group(4)))
    if not got:
        return ref
    data, mime = got
    ext = (mimetypes.guess_extension(mime) or ".png").replace(".jpe", ".jpg")
    name = f"qpaper/images/{hashlib.sha1(data).hexdigest()}{ext}"
    if not default_storage.exists(name):
        name = default_storage.save(name, ContentFile(data))
    return default_storage.url(name)


def _snapshot(q: dict) -> dict:
    q = {**q}
    q["images"] = [_store_image(r) for r in q.get("images", [])]
    q["solutionImages"] = [_store_image(r) for r in q.get("solutionImages", [])]
    q["options"] = [{**o, "images": [_store_image(r) for r in o.get("images", [])]} for o in q.get("options", [])]
    q.pop("usedEarlier", None)
    return q


def lookup(key: str) -> dict | None:
    snap = QuestionSnapshot.objects.filter(pk=key).first()
    if snap:
        return snap.data
    return own.by_key(key) if key.startswith(own.PREFIX) else banks.question_by_key(key)


def chapter_questions(bank: str, chapter: str) -> list[dict]:
    """Questions of one chapter: the college's own questions (OWN_<SUBJECT>) or a read-only bank."""
    return own.chapter_questions(bank, chapter) if own.is_own_bank(bank) else banks.chapter_questions(bank, chapter)


def chapters_for(subject: str) -> list[dict]:
    """Bank chapters, then the chapters of the college's own questions."""
    return banks.chapters_for(subject) + own.chapters_for(subject)


def save_subject(paper: Paper, subject_index: int, incoming: dict) -> Paper:
    """Save one subject's slots ("Save and go back"). Every question is checked against its slot type."""
    subs = paper.structure["subjects"]
    if not 0 <= subject_index < len(subs):
        raise PaperError("No such subject.")
    other = {k for si, _, s in sections(paper) if si != subject_index for k in paper.slots.get(s["id"], []) if k}
    seen: set[str] = set()
    new_slots = dict(paper.slots)
    for s in subs[subject_index]["sections"]:
        keys = list((incoming.get(s["id"]) if s["id"] in incoming else paper.slots.get(s["id"])) or [])[: s["count"]]
        keys += [None] * (s["count"] - len(keys))
        for k in keys:
            if not k:
                continue
            if k in seen or k in other:
                raise PaperError("The same question is in this paper twice.")
            seen.add(k)
            q = lookup(k)
            if not q:
                raise PaperError(f"Question {k} was not found in the bank.")
            if not fits_section(q, s):
                raise PaperError(f"{s['name']}: this question type does not fit the slot.")
            if not QuestionSnapshot.objects.filter(pk=k).exists():
                QuestionSnapshot.objects.create(key=k, data=_snapshot(q))
        new_slots[s["id"]] = keys
    paper.slots = new_slots
    paper.save(update_fields=["slots", "updated_at"])
    return paper


def paper_questions(paper: Paper) -> dict[str, dict]:
    keys = {k for keys in paper.slots.values() for k in keys if k}
    return {s.key: s.data for s in QuestionSnapshot.objects.filter(pk__in=keys)}
