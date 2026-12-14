"""Patterns -> paper structure, and section instructions written from the marking rules.

Paper structure:
    {"exam", "patternId", "verified", "unverifiedNote", "durationMin",
     "subjects": [{"name", "sections": [{"id", "name", "type", "questionType", "count", "marking",
                                          "answer"?, "set"?, "match"?, "matrix"?, "options"?, "instructions": [str]}]}]}
"""

from __future__ import annotations

import copy
import json
import uuid
from functools import cache
from pathlib import Path

from .score import max_marks

PATTERN_DIR = Path(__file__).resolve().parent.parent / "patterns"

TYPE_LABEL = {
    "single": "Single correct (A-D)",
    "multi": "One or more correct (A-D)",
    "integer": "Integer answer",
    "numerical": "Numerical value answer",
    "match": "Matching lists (List-I / List-II)",
    "matrix": "Matrix match (Column I / Column II)",
    "paragraph": "Paragraph / comprehension set",
}
QUESTION_TYPES = list(TYPE_LABEL)
CUSTOM_TYPES = ["single", "multi", "integer", "numerical", "match"]

_WORDS = ["ZERO", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN", "ELEVEN", "TWELVE",
          "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN", "SEVENTEEN", "EIGHTEEN", "NINETEEN", "TWENTY"]


@cache
def _load(name: str) -> dict:
    return json.loads((PATTERN_DIR / f"{name}.json").read_text(encoding="utf-8"))


def load_pattern(name: str) -> dict:
    """A deep copy of patterns/<name>.json (jee-advanced, jee-main, neet, biology-split)."""
    return copy.deepcopy(_load(name))


def _count(n: int) -> str:
    return f"{_WORDS[n]} ({n:02d})" if n <= 20 else str(n)


def _sign(m: float) -> str:
    m = int(m) if float(m).is_integer() else m
    return f"+{m}" if m > 0 else f"−{abs(m)}" if m < 0 else "0"


def scoring_type(section: dict) -> str:
    return (section.get("set") or {}).get("questionType", "single") if section["type"] == "paragraph" else section["type"]


def section_marks(section: dict) -> float:
    rows = len((section.get("matrix") or {}).get("rows") or []) or 4
    return section["count"] * max_marks(scoring_type(section), section["marking"], rows)


def _marking_lines(qt: str, m: dict, answer: dict | None) -> list[str]:
    lines: list[str] = []
    if qt == "matrix":
        r = m["perRow"]
        lines.append(f"For each entry in Column I: Full Marks {_sign(r['full'])} if only the bubble(s) corresponding to all the correct match(es) is(are) chosen;")
        lines.append(f"Zero Marks {_sign(r['unanswered'])} if none of the bubbles is chosen;")
        if r["wrong"]:
            lines.append(f"Negative Marks {_sign(r['wrong'])} in all other cases.")
        return lines
    what = {
        "multi": "only (all) the correct option(s) is(are) chosen",
        "integer": "ONLY the correct integer is entered",
        "numerical": "ONLY the correct numerical value is entered",
        "match": "ONLY the option corresponding to the correct matching is chosen",
    }.get(qt, "ONLY the correct option is chosen")
    lines.append(f"Full Marks: {_sign(m['full'])} If {what};")
    p = m.get("partial")
    if qt == "multi" and p and p["rule"] == "perCorrect":
        lines.append(f"Partial Marks: {_sign(p['value'])} For choosing each correct option, provided NO incorrect option is chosen;")
    if qt == "multi" and p and p["rule"] == "table":
        lines.append(f"Partial Marks: {_sign(p['threeOfFour'])} If all the four options are correct but ONLY three options are chosen;")
        lines.append(f"Partial Marks: {_sign(p['twoOfThreeOrMore'])} If three or more options are correct but ONLY two options are chosen, both of which are correct;")
        lines.append(f"Partial Marks: {_sign(p['oneOfTwoOrMore'])} If two or more options are correct but ONLY one option is chosen and it is a correct option;")
    if m["wrong"] == 0:
        lines.append("Zero Marks: 0 In all other cases.")
    else:
        blank = "If the question is unanswered" if qt in ("integer", "numerical") else "If none of the options is chosen (the question is unanswered)"
        lines.append(f"Zero Marks: {_sign(m['unanswered'])} {blank};")
        lines.append(f"Negative Marks: {_sign(m['wrong'])} In all other cases.")
    a = answer or {}
    if a.get("decimals") is not None:
        word = "two" if a["decimals"] == 2 else str(a["decimals"])
        lines.insert(0, f"If the numerical value has more than {word} decimal places, truncate/round-off the value to {word.upper()} decimal places.")
    if a.get("roundToInteger"):
        lines.insert(0, "The answer should be rounded off to the nearest integer.")
    return lines


def _type_line(qt: str, section: dict) -> str:
    a = section.get("answer") or {}
    if qt == "single":
        return "Each question has FOUR options (A), (B), (C) and (D). ONLY ONE of these four options is the correct answer."
    if qt == "multi":
        return "Each question has FOUR options (A), (B), (C) and (D). ONE OR MORE THAN ONE of these four option(s) is(are) correct answer(s)."
    if qt == "integer":
        if a.get("max") == 9 and a.get("min") == 0:
            return "The answer to each question is a SINGLE DIGIT INTEGER ranging from 0 to 9, both inclusive."
        if a.get("min") == 0:
            return "The answer to each question is a NON-NEGATIVE INTEGER."
        if a.get("roundToInteger"):
            return "The answer to each question is a NUMERICAL VALUE, entered as an integer."
        return "The answer to each question is an INTEGER."
    if qt == "numerical":
        return "The answer to each question is a NUMERICAL VALUE."
    if qt == "match":
        m = section.get("match") or {}
        left = f" ({m['listI']} entries)" if m.get("listI") else ""
        right = f" ({m['listII']} entries)" if m.get("listII") else ""
        return f"Each question has TWO lists: List-I{left} and List-II{right}. FOUR options are given and ONLY ONE of these four options is the correct matching."
    if qt == "matrix":
        x = section.get("matrix") or {"rows": ["A", "B", "C", "D"], "cols": ["P", "Q", "R", "S", "T"]}
        return (f"Each question has two columns: Column I has {len(x['rows'])} entries ({', '.join(x['rows'])}) and Column II has "
                f"{len(x['cols'])} entries ({', '.join(x['cols'])}). Each entry in Column I may match one or more entries in Column II.")
    return ""


def section_instructions(section: dict) -> list[str]:
    """Printed instructions of a section, built from its rules (so print and scoring can never disagree)."""
    qt = scoring_type(section)
    out: list[str] = []
    if section["type"] == "paragraph":
        s = section["set"]
        plural = "" if s["sets"] == 1 else "s"
        out.append(f"This section contains {_count(s['sets'])} {s['label']}{plural}. Based on each {s['label']}, there are {_count(s['perSet'])} questions.")
    elif section["type"] == "match" and (section.get("match") or {}).get("sets"):
        m = section["match"]
        out.append(f"This section contains {_count(m['sets'])} List-Match sets, each with {_count(m['perSet'])} questions.")
    else:
        out.append(f"This section contains {_count(section['count'])} questions.")
    t = _type_line(qt, section)
    if t:
        out.append(t)
    out.extend(_marking_lines(qt, section["marking"], section.get("answer")))
    return out


def _finish_section(raw: dict, schemes: dict | None = None) -> dict:
    marking = raw.get("marking") or (schemes or {}).get(raw.get("scheme", ""))
    if not marking:
        raise ValueError(f"Section {raw.get('name')}: no marking rules")
    s: dict = {"id": raw.get("id") or f"s{uuid.uuid4().hex[:12]}", "name": raw["name"], "type": raw["type"],
               "count": int(raw["count"]), "marking": copy.deepcopy(marking)}
    for k in ("answer", "set", "match", "matrix"):
        if raw.get(k):
            s[k] = copy.deepcopy(raw[k])
    if raw["type"] in ("single", "multi", "match", "paragraph") and (raw.get("set") or {}).get("questionType") != "numerical":
        s["options"] = ["A", "B", "C", "D"]
    s["questionType"] = scoring_type(s)
    s["instructions"] = section_instructions(s)
    return s


def jee_advanced_structure(paper_id: str, pattern: dict | None = None) -> dict:
    pf = pattern or _load("jee-advanced")
    p = next((x for x in pf["papers"] if x["id"] == paper_id), None)
    if not p:
        raise ValueError(f"Unknown JEE Advanced paper {paper_id}")
    return {"exam": "jee-advanced", "patternId": p["id"], "verified": bool(p.get("verified")), "locked": True,
            "unverifiedNote": p.get("unverifiedNote", ""), "durationMin": pf["durationMin"],
            "subjects": [{"name": name, "sections": [_finish_section(s, pf["schemes"]) for s in p["sections"]]} for name in pf["subjects"]]}


class LockedPatternError(ValueError):
    pass


_LOCKED_KEYS = ("name", "type", "count", "marking", "set", "match", "matrix", "answer")


def enforce_locked(structure: dict, pattern: dict | None = None) -> dict:
    """A JEE Advanced year paper must keep the official pattern exactly: same subjects, sections, question types,
    question counts and marks. Raises LockedPatternError if anything differs. Returns the official structure
    (keeping the section ids the client was given). Custom patterns and other exams pass through unchanged."""
    pf = pattern or _load("jee-advanced")
    pid = structure.get("patternId")
    if structure.get("exam") != "jee-advanced" or not any(p["id"] == pid for p in pf["papers"]):
        return structure
    official = jee_advanced_structure(pid, pf)
    year, n = pid.split("-")
    what = f"JEE Advanced {year} Paper {n} is the official pattern and cannot be changed (use Custom to make your own)"
    got = structure.get("subjects") or []
    if [s.get("name") for s in got] != [s["name"] for s in official["subjects"]]:
        raise LockedPatternError(f"{what}: the subjects must be {', '.join(s['name'] for s in official['subjects'])}.")
    for sub, osub in zip(got, official["subjects"], strict=True):
        secs = sub.get("sections") or []
        if len(secs) != len(osub["sections"]):
            raise LockedPatternError(f"{what}: {sub['name']} must have {len(osub['sections'])} sections.")
        for sec, osec in zip(secs, osub["sections"], strict=True):
            for k in _LOCKED_KEYS:
                if sec.get(k) != osec.get(k):
                    raise LockedPatternError(f"{what}: {sub['name']} {osec['name']} was changed ({k}).")
            osec["id"] = sec.get("id") or osec["id"]
    return official


def exam_structure(name: str, paper_id: str | None = None, pattern: dict | None = None) -> dict:
    """NEET / JEE Main: pattern with its own subjects."""
    pf = pattern or _load(name)
    p = next((x for x in pf["papers"] if x["id"] == paper_id), None) if paper_id else pf["papers"][0]
    if not p:
        raise ValueError(f"Unknown {name} pattern {paper_id}")
    return {"exam": pf["exam"], "patternId": p["id"], "verified": bool(p.get("verified")), "unverifiedNote": p.get("unverifiedNote", ""),
            "durationMin": p["durationMin"], "label": p.get("label", pf["title"]), "note": pf["sources"].get("note", ""),
            "subjects": [{"name": sub["name"], "sections": [_finish_section(s, pf["schemes"]) for s in sub["sections"]]} for sub in p["subjects"]]}


DEFAULT_MARKING = {
    "single": {"full": 4, "unanswered": 0, "wrong": -1},
    "multi": {"full": 4, "unanswered": 0, "wrong": -2, "partial": {"rule": "table", "threeOfFour": 3, "twoOfThreeOrMore": 2, "oneOfTwoOrMore": 1}},
    "integer": {"full": 4, "unanswered": 0, "wrong": 0},
    "numerical": {"full": 4, "unanswered": 0, "wrong": 0},
    "match": {"full": 3, "unanswered": 0, "wrong": -1},
}


def new_section(name: str, type_: str = "single", count: int = 10) -> dict:
    if type_ not in CUSTOM_TYPES:
        raise ValueError(f"Unknown section type {type_}")
    raw: dict = {"name": name, "type": type_, "count": count, "marking": copy.deepcopy(DEFAULT_MARKING[type_])}
    if type_ == "numerical":
        raw["answer"] = {"decimals": 2}
    elif type_ == "integer":
        raw["answer"] = {"min": 0}
    elif type_ == "match":
        raw["match"] = {"listI": 4, "listII": 5}
    return _finish_section(raw)


def custom_structure(exam: str, subjects: list[dict], duration_min: int = 60) -> dict:
    """Custom / assignment: subjects = [{"name", "sections": [{"name", "type", "count", "marking"?}]}]."""
    return {"exam": exam, "patternId": exam, "verified": True, "unverifiedNote": "", "durationMin": duration_min,
            "subjects": [{"name": sub["name"], "sections": [_finish_section(s if s.get("marking") else {**new_section(s["name"], s["type"], s["count"]), "id": s.get("id")})
                                                             for s in sub["sections"]]} for sub in subjects]}


def refresh_structure(structure: dict) -> dict:
    """Re-apply edited counts / marks (details screen) and rebuild instructions."""
    for sub in structure["subjects"]:
        for s in sub["sections"]:
            s["count"] = int(s["count"])
            s["questionType"] = scoring_type(s)
            if s["type"] == "paragraph" and s.get("set"):
                s["set"]["sets"] = max(1, round(s["count"] / (s["set"].get("perSet") or 1)))
            s["instructions"] = section_instructions(s)
    return structure


def total_questions(st: dict) -> int:
    return sum(s["count"] for sub in st["subjects"] for s in sub["sections"])


def total_marks(st: dict) -> float:
    return sum(section_marks(s) for sub in st["subjects"] for s in sub["sections"])


def subject_marks(sub: dict) -> float:
    return sum(section_marks(s) for s in sub["sections"])
