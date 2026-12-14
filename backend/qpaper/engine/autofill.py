"""Auto-fill: fills the empty slots of one subject. Pure and seeded (same input -> same paper).

Priorities, highest first: slot type (hard rule) > no repeats (hard rule) > the teacher's difficulty and type
counts > not used in an earlier paper > spread over the chapters > seeded random tie-break.
"""

from __future__ import annotations

import random
from collections.abc import Iterable

from .question import fits_section

TYPE_WORDS = {"mcq": "Plain MCQ", "assertion_reason": "Assertion-Reason", "statement": "Statements I/II", "match": "Match lists"}
_KIND_WORDS = {"single": "single-correct", "multi": "one-or-more-correct", "integer": "integer-answer",
               "numerical": "numerical-answer", "match": "matching-list", "matrix": "matrix-match"}


def _type_words(section: dict) -> str:
    if section["type"] == "paragraph":
        s = section.get("set") or {}
        return f"{s.get('label', 'paragraph')} ({s.get('questionType')})"
    return _KIND_WORDS.get(section["type"], section["type"])


def autofill(sections: list[dict], candidates: list[dict], chosen_keys: Iterable[str] = (), used_earlier: Iterable[str] = (),
             difficulty: dict | None = None, types: dict | None = None, seed: int = 1) -> dict:
    """sections: [{"section": section, "slots": [key | None]}] -> {"fills": [...], "shortfalls": [...], "stats": {...}}"""
    rand = random.Random(seed)
    taken = set(chosen_keys)
    used = set(used_earlier)
    diff_left = {k: int((difficulty or {}).get(k) or 0) for k in ("easy", "medium", "hard")} if difficulty else None
    type_left = {k: int(v or 0) for k, v in types.items()} if types else None
    chapter_count: dict[str, int] = {}
    tie = {q["key"]: rand.random() for q in candidates}  # fixed random order per candidate
    fills: list[dict] = []
    shortfalls: list[str] = []
    from_earlier = 0

    for entry in sections:
        section, slots = entry["section"], entry["slots"]
        pool = [q for q in candidates if fits_section(q, section)]
        for q in pool:
            chapter_count.setdefault(q["chapter"], 0)
        missing = 0
        for index, key in enumerate(slots):
            if key:
                continue
            best, best_cost = None, float("inf")
            for q in pool:
                if q["key"] in taken:
                    continue
                cost = 0.0
                if diff_left is not None:
                    cost += 0 if diff_left.get(q["difficulty"], 0) > 0 else 1000  # teacher's counts first
                if type_left is not None and section["type"] == "single":
                    cost += 0 if type_left.get(q["subKind"], 0) > 0 else 1000
                if q["key"] in used:
                    cost += 100
                cost += chapter_count.get(q["chapter"], 0) * 2
                cost += tie[q["key"]]
                if cost < best_cost:
                    best, best_cost = q, cost
            if best is None:
                missing += 1
                continue
            taken.add(best["key"])
            fills.append({"sectionId": section["id"], "index": index, "key": best["key"]})
            if diff_left is not None and diff_left.get(best["difficulty"], 0) > 0:
                diff_left[best["difficulty"]] -= 1
            if type_left is not None and section["type"] == "single" and type_left.get(best["subKind"], 0) > 0:
                type_left[best["subKind"]] -= 1
            if best["key"] in used:
                from_earlier += 1
            chapter_count[best["chapter"]] = chapter_count.get(best["chapter"], 0) + 1
        if missing:
            s = "s" if missing > 1 else ""
            shortfalls.append(f"{section['name']}: {missing} slot{s} left empty: the chosen chapters have no more {_type_words(section)} questions.")

    # when slots stayed empty for lack of questions, that message explains it; counts would only repeat it
    left_empty = bool(shortfalls)
    if diff_left is not None and not left_empty:
        for d, n in diff_left.items():
            if n > 0:
                s = "s" if n > 1 else ""
                shortfalls.append(f"{n} fewer {d} question{s} than asked: not enough {d} questions in the chosen chapters.")
    if type_left is not None and not left_empty:
        for t, n in type_left.items():
            if n > 0:
                s = "s" if n > 1 else ""
                shortfalls.append(f'{n} fewer "{TYPE_WORDS.get(t, t)}" question{s} than asked.')
    if from_earlier:
        shortfalls.append(f"{from_earlier} question{'s were' if from_earlier > 1 else ' was'} also used in an earlier paper (not enough unused ones).")
    return {"fills": fills, "shortfalls": shortfalls, "stats": {"chapters": chapter_count}}


def default_difficulty(n: int) -> dict:
    """Default easy/medium/hard split of n slots: 30 / 50 / 20 percent."""
    easy, hard = int(n * 0.3 + 0.5), int(n * 0.2 + 0.5)   # half rounds up (Python's round() would round to even)
    return {"easy": easy, "medium": max(0, n - easy - hard), "hard": hard}
