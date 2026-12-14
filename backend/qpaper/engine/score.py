"""Scoring: score(question_type, marking_rules, correct_answer, student_answer, answer_rules=None).

Pure (no I/O). question_type: "single" | "match" | "multi" | "integer" | "numerical" | "matrix".
("match" = List-I/List-II with coded options A-D, marked like single correct; paragraph sets are scored with
their own question type.)

marking_rules (from patterns/*.json):
    {"full", "unanswered", "wrong", "partial"?}
        partial: {"rule": "perCorrect", "value"}
               | {"rule": "table", "threeOfFour", "twoOfThreeOrMore", "oneOfTwoOrMore"}
    matrix: {"perRow": {"full", "unanswered", "wrong"}}
answer_rules (numerical/integer): {"decimals"?: 2, "min"?, "max"?, "roundToInteger"?: True}
"""

from __future__ import annotations

import math
import re
from typing import Any

LETTERS = ["A", "B", "C", "D", "E", "F"]
EPS = 1e-9
_NUM = re.compile(r"^[+-]?(\d+\.?\d*|\.\d+)$")
_RANGE = re.compile(r"^([+-]?(?:\d+\.?\d*|\.\d+))\s*(?:to|–|—|-|,)\s*([+-]?(?:\d+\.?\d*|\.\d+))$", re.I)


def parse_options(v: Any) -> list[str]:
    """'A', 'a', '1', 'A, C', 'AC', ['A','C'] -> sorted unique ['A','C']. Empty -> []."""
    if v is None:
        return []
    raw = ",".join(str(x) for x in v) if isinstance(v, (list, tuple)) else str(v)
    out: list[str] = []
    for tok in re.findall(r"[A-F]|[1-6]", raw.upper()):
        letter = LETTERS[int(tok) - 1] if tok.isdigit() else tok
        if letter not in out:
            out.append(letter)
    return sorted(out)


def _blank(v: Any) -> bool:
    return v is None or (isinstance(v, str) and not v.strip()) or (isinstance(v, (list, tuple, dict)) and len(v) == 0)


def parse_number(v: Any) -> float:
    """'2.5' -> 2.5; '' / 'abc' / '1.2.3' -> nan."""
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v)
    s = str(v if v is not None else "").strip().replace("−", "-").replace("–", "-")
    return float(s) if _NUM.match(s) else math.nan


def parse_range(c: Any) -> tuple[float, float]:
    """Correct numerical answer as (lo, hi): 2.3, '2.3', '2.30 to 2.32', '2.30-2.32', {'min','max'}."""
    if isinstance(c, dict):
        return float(c["min"]), float(c["max"])
    if isinstance(c, (int, float)) and not isinstance(c, bool):
        return float(c), float(c)
    s = str(c if c is not None else "").strip().replace("−", "-")
    m = _RANGE.match(s)
    if m:
        a, b = sorted([float(m.group(1)), float(m.group(2))])
        return a, b
    n = parse_number(s)
    return n, n


def _round_to(x: float, d: int) -> float:
    return math.floor((x + math.copysign(EPS, x)) * 10**d + 0.5) / 10**d if x >= 0 else -math.floor((-x + EPS) * 10**d + 0.5) / 10**d


def _trunc_to(x: float, d: int) -> float:
    return math.trunc((x + math.copysign(EPS, x)) * 10**d) / 10**d


def numerical_matches(correct: Any, student: Any, answer_rules: dict | None = None) -> bool:
    rules = answer_rules or {}
    s = parse_number(student)
    if math.isnan(s):
        return False
    lo, hi = parse_range(correct)
    if math.isnan(lo) or math.isnan(hi):
        return False
    if lo != hi:  # official keys often give a range
        return lo - EPS <= s <= hi + EPS
    if abs(s - lo) < EPS:
        return True
    d = rules.get("decimals")
    if d is not None:  # "truncate/round-off to two decimal places"
        return abs(s - _round_to(lo, d)) < EPS or abs(s - _trunc_to(lo, d)) < EPS
    return False


def integer_matches(correct: Any, student: Any, answer_rules: dict | None = None) -> bool:
    rules = answer_rules or {}
    s = parse_number(student)
    if math.isnan(s) or not float(s).is_integer():
        return False
    lo, hi = parse_range(correct)
    if rules.get("roundToInteger"):
        lo, hi = float(round(lo)), float(round(hi))
    return lo - EPS <= s <= hi + EPS


def _score_single(rules: dict, correct: Any, student: Any) -> float:
    if _blank(student):
        return rules["unanswered"]
    s, c = parse_options(student), parse_options(correct)
    return rules["full"] if len(s) == 1 and c and s[0] in c else rules["wrong"]


def _score_multi(rules: dict, correct: Any, student: Any) -> float:
    s, c = parse_options(student), parse_options(correct)
    if not s:
        return rules["unanswered"]
    if any(x not in c for x in s):  # any wrong option chosen
        return rules["wrong"]
    if len(s) == len(c):  # all correct, nothing wrong
        return rules["full"]
    p = rules.get("partial")  # only some correct ones chosen
    if not p:
        return rules["wrong"]  # no partial marks that year: "all other cases"
    if p["rule"] == "perCorrect":
        return p["value"] * len(s)
    if p["rule"] == "table":
        n, k = len(c), len(s)
        if n == 4 and k == 3:
            return p["threeOfFour"]
        if n >= 3 and k == 2:
            return p["twoOfThreeOrMore"]
        if n >= 2 and k == 1:
            return p["oneOfTwoOrMore"]
        return rules["wrong"]
    raise ValueError(f"Unknown partial rule {p['rule']}")


def _matrix_row(v: Any) -> list[str]:
    if _blank(v):
        return []
    raw = ",".join(v) if isinstance(v, (list, tuple)) else str(v)
    return sorted(set(re.findall(r"[P-T]", raw.upper())))


def _score_matrix(rules: dict, correct: dict, student: dict | None) -> float:
    r = rules["perRow"]
    total = 0
    for row in (correct or {}).keys():
        s, c = _matrix_row((student or {}).get(row)), _matrix_row(correct[row])
        if not s:
            total += r["unanswered"]
        else:
            total += r["full"] if s == c else r["wrong"]
    return total


def score(question_type: str, marking_rules: dict, correct_answer: Any, student_answer: Any, answer_rules: dict | None = None) -> float:
    if not marking_rules:
        raise ValueError("marking_rules required")
    if question_type in ("single", "match"):
        return _score_single(marking_rules, correct_answer, student_answer)
    if question_type == "multi":
        return _score_multi(marking_rules, correct_answer, student_answer)
    if question_type in ("integer", "numerical"):
        if _blank(student_answer):
            return marking_rules["unanswered"]
        ok = (integer_matches if question_type == "integer" else numerical_matches)(correct_answer, student_answer, answer_rules)
        return marking_rules["full"] if ok else marking_rules["wrong"]
    if question_type == "matrix":
        return _score_matrix(marking_rules, correct_answer, student_answer)
    raise ValueError(f"Unknown question type {question_type}")


def max_marks(question_type: str, marking_rules: dict, matrix_rows: int = 4) -> float:
    return marking_rules["perRow"]["full"] * matrix_rows if question_type == "matrix" else marking_rules["full"]
