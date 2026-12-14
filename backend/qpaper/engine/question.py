"""Bank row -> clean question dict. Pure (no I/O).

Pictures are handed to save_image(src, field, n) which returns a reference (URL). Tags and pictures are found
with str.find in ONE linear pass: no regex ever runs over base64 text (a backtracking regex on a 2 MB data URL
can freeze the process).

Question:
    key "bank:id", bank, id, subject, klass, chapter, topic, exams, source, year,
    kind: "single" | "multi" | "integer" | "numerical" | "match" | "invalid",
    subKind: "mcq" | "assertion_reason" | "statement" | "match" | "integer" | "decimal",
    difficulty: "easy" | "medium" | "hard" | "",
    text, images, options [{text, images}], answer, lists?, assertion?, reason?, statements?,
    solution, solutionImages, invalidReason?
"""

from __future__ import annotations

import base64
import json
import math
import re
from collections.abc import Callable
from typing import Any

from .score import parse_number, parse_options

IMG_OPEN, IMG_CLOSE = "{{IMG::", "}}"


def extract_images(text: Any) -> tuple[str, list[str]]:
    """Pull {{IMG::...}} out in one pass; '[[img:N]]' markers stay in the text."""
    s = "" if text is None else str(text)
    if IMG_OPEN not in s:
        return s, []
    images: list[str] = []
    out: list[str] = []
    i = 0
    while True:
        a = s.find(IMG_OPEN, i)
        if a < 0:
            out.append(s[i:])
            break
        b = s.find(IMG_CLOSE, a + len(IMG_OPEN))
        if b < 0:  # unterminated: leave as text, nothing lost
            out.append(s[i:])
            break
        out.append(s[i:a])
        src = s[a + len(IMG_OPEN):b].strip()
        if src:
            out.append(f"[[img:{len(images)}]]")
            images.append(src)
        i = b + len(IMG_CLOSE)
    return "".join(out), images


_TRAIL_WS = re.compile(r"[ \t]+\n")
_MANY_NL = re.compile(r"\n{3,}")


def extract_tags(text: Any) -> tuple[str, dict[str, str]]:
    """Remove [QBP_NAME:value] tags in one pass."""
    s = "" if text is None else str(text)
    if "[QBP_" not in s:
        return s, {}
    tags: dict[str, str] = {}
    out: list[str] = []
    i = 0
    while True:
        a = s.find("[QBP_", i)
        if a < 0:
            out.append(s[i:])
            break
        b = s.find("]", a)
        if b < 0:
            out.append(s[i:])
            break
        body = s[a + 5:b]
        colon = body.find(":")
        name = (body if colon < 0 else body[:colon]).strip().upper()
        tags[name] = "" if colon < 0 else body[colon + 1:].strip()
        out.append(s[i:a])
        i = b + 1
    return _MANY_NL.sub("\n\n", _TRAIL_WS.sub("\n", "".join(out))).strip(), tags


def _b64json(v: str) -> dict | None:
    try:
        return json.loads(base64.b64decode(v).decode("utf-8"))
    except (ValueError, json.JSONDecodeError, UnicodeDecodeError):
        return None


_DIFF = {"easy": "easy", "medium": "medium", "moderate": "medium", "hard": "hard", "difficult": "hard"}
_LEAD_NUM = re.compile(r"^\s*(?:Q\.?\s*)?\d{1,3}\s*[.)]\s+(?=\S)")
ASSERTION_OPTIONS = [
    "Both Assertion (A) and Reason (R) are true and Reason (R) is the correct explanation of Assertion (A).",
    "Both Assertion (A) and Reason (R) are true but Reason (R) is not the correct explanation of Assertion (A).",
    "Assertion (A) is true but Reason (R) is false.",
    "Assertion (A) is false but Reason (R) is true.",
]


def _as_list(v: Any) -> list:
    if isinstance(v, list):
        return v
    if isinstance(v, str) and v.strip().startswith("["):
        try:
            x = json.loads(v)
            return x if isinstance(x, list) else []
        except json.JSONDecodeError:
            return []
    return []


def list_labels(option_text: str) -> dict:
    """Labels for the two lists, following how the options refer to them ('A -> Q', '(a) - (ii)', 'P -> 3')."""
    t = str(option_text)
    if re.search(r"\(\s*[a-d]\s*\)\s*[–\-→]|\b[a-d]\s*[–\-]\s*\(?\s*(i|ii|iii|iv|v)\b", t):
        return {"leftLabel": "Column I", "rightLabel": "Column II", "leftKeys": list("abcdef"), "rightKeys": ["i", "ii", "iii", "iv", "v", "vi"]}
    if re.search(r"\b[A-D]\s*(\\to|→|-)\s*[P-U]\b|\b[A-D]\s*\$\\to\$\s*[P-U]\b", t):
        return {"leftLabel": "Column I", "rightLabel": "Column II", "leftKeys": list("ABCDEF"), "rightKeys": list("PQRSTU")}
    if re.search(r"\b[P-S]\s*(\\to|→|-)\s*\d", t):
        return {"leftLabel": "List-I", "rightLabel": "List-II", "leftKeys": list("PQRSTU"), "rightKeys": list("123456")}
    if re.search(r"\b(I|II|III|IV)\s*(\\to|→|-)\s*[P-T]\b", t):
        return {"leftLabel": "List-I", "rightLabel": "List-II", "leftKeys": ["I", "II", "III", "IV", "V", "VI"], "rightKeys": list("PQRSTU")}
    return {"leftLabel": "List-I", "rightLabel": "List-II", "leftKeys": list("PQRSTU"), "rightKeys": list("123456")}


_LIST_START = re.compile(r"\n[ \t]*(\*\*)?[ \t]*(Column|List)[ \t-]*(I|1)\b", re.I)


def cut_lists_from_text(text: str) -> str:
    """'Match the two columns\\n\\n**Column I**\\n...' -> 'Match the two columns' (the lists are shown as a table)."""
    m = _LIST_START.search(str(text))
    return text[: m.start()].strip() if m and m.start() > 0 else text


SaveImage = Callable[[str, str, int], str]


def normalize_row(row: dict, bank: str, save_image: SaveImage | None = None, subject: str = "", klass: str = "") -> dict:
    save = save_image or (lambda src, field, n: src)

    def pic(raw: Any, field: str) -> tuple[str, list[str], dict]:
        t, imgs = extract_images(raw)
        text, tags = extract_tags(t)
        return text.strip(), [save(src, field, n) for n, src in enumerate(imgs)], tags

    q: dict = {
        "key": f"{bank}:{row.get('id')}", "bank": bank, "id": str(row.get("id")),
        "subject": row.get("subject") or subject, "klass": str(row.get("klass") or klass or ""),
        "chapter": (row.get("chapter") or "").strip(), "topic": (row.get("topic") or "").strip(),
        "exams": list(row.get("exams") or []), "source": row.get("source") or "", "year": row.get("year"),
        "kind": "invalid", "subKind": "", "difficulty": "",
        "text": "", "images": [], "options": [], "answer": "", "solution": "", "solutionImages": [],
    }
    stem_text, stem_imgs, stem_tags = pic(row.get("question"), "question")
    q["text"] = _LEAD_NUM.sub("", stem_text, count=1)
    q["images"] = stem_imgs
    sol_text, sol_imgs, sol_tags = pic(row.get("solution_text"), "solution_text")
    q["solution"], q["solutionImages"] = sol_text, sol_imgs
    tags = {**stem_tags, **sol_tags}
    data = _b64json(tags["DATA"]) if tags.get("DATA") else None

    d = str(row.get("difficulty") or tags.get("DIFFICULTY") or "").strip().lower()
    q["difficulty"] = _DIFF.get(d, "")

    opts = [pic(row.get(k), k) for k in ("opt_a", "opt_b", "opt_c", "opt_d")]
    has_options = any(t or im for t, im, _ in opts)
    qtype = str(row.get("q_type") or "").lower()
    tag_type = str(tags.get("TYPE") or "").lower()

    # ---- numerical / integer
    if qtype == "numerical":
        raw = str(row.get("num_answer") or "").strip() or str(row.get("correct_option") or "").strip()
        n = parse_number(raw)
        if math.isnan(n):
            q["invalidReason"] = f'answer is not a number ("{raw[:30]}")' if raw else "no answer"
        else:
            is_int = float(n).is_integer()
            q["kind"], q["subKind"], q["answer"] = ("integer" if is_int else "numerical"), ("integer" if is_int else "decimal"), raw
        return _finish(q)

    # ---- matching lists
    col_a = _as_list(row.get("column_a")) or _as_list((data or {}).get("columnA"))
    col_b = _as_list(row.get("column_b")) or _as_list((data or {}).get("columnB"))

    def filled(o: Any) -> dict | None:  # match_options can hold four empty values
        return o if isinstance(o, dict) and any(str(v or "").strip() for v in o.values()) else None

    m_opts = filled(row.get("match_options")) or filled((data or {}).get("matchOptions"))
    if qtype == "match" or tag_type == "match":
        q["kind"] = q["subKind"] = "match"
        if has_options:
            q["options"] = [{"text": t, "images": im} for t, im, _ in opts]
        elif m_opts:
            q["options"] = [{"text": pic(m_opts.get(L, m_opts.get(L.lower(), "")), "match_options")[0], "images": []} for L in "ABCD"]
        if col_a and col_b:
            q["lists"] = {**list_labels(" ".join(o["text"] for o in q["options"])),
                          "left": [pic(t, f"column_a.{i}")[0] for i, t in enumerate(col_a)],
                          "right": [pic(t, f"column_b.{i}")[0] for i, t in enumerate(col_b)]}
            q["text"] = cut_lists_from_text(q["text"])
    else:
        q["options"] = [{"text": t, "images": im} for t, im, _ in opts]
        if qtype == "assertion_reason":
            q["subKind"] = "assertion_reason"
            a, r = pic(row.get("assertion"), "assertion")[0], pic(row.get("reason"), "reason")[0]
            if a or r:
                q["assertion"], q["reason"] = a, r
            if not has_options:
                q["options"] = [{"text": t, "images": []} for t in ASSERTION_OPTIONS]
        elif tag_type == "statement_based" or row.get("statement1") or (data or {}).get("statement1"):
            q["subKind"] = "statement"
            s1 = row.get("statement1") or (data or {}).get("statement1")
            s2 = row.get("statement2") or (data or {}).get("statement2")
            if s1 or s2:
                q["statements"] = [pic(s1, "statement1")[0], pic(s2, "statement2")[0]]
        else:
            q["subKind"] = "mcq"

    ans = parse_options(row.get("correct_option"))
    opt_count = sum(1 for o in q["options"] if o["text"] or o["images"])
    if not ans:
        q["invalidReason"] = "no correct option"
    elif opt_count < 4:
        q["invalidReason"] = f"only {opt_count} options"
    elif any(L not in "ABCD" for L in ans):
        q["invalidReason"] = "answer is not A-D"
    else:
        q["answer"] = "".join(ans)
        if q["kind"] != "match":
            q["kind"] = "multi" if len(ans) > 1 else "single"
    if q.get("invalidReason"):
        q["kind"] = "invalid"
    return _finish(q)


def _finish(q: dict) -> dict:
    if not (q["text"] or q["images"] or q.get("lists") or q.get("assertion") or q.get("statements")):
        q["kind"] = "invalid"
        q.setdefault("invalidReason", "no question text")
    return q


def fits_section(q: dict | None, section: dict) -> bool:
    """Can question q go into a slot of this section? (the slot's type is fixed by the pattern)"""
    if not q or q.get("kind") == "invalid":
        return False
    t = f"paragraph-{(section.get('set') or {}).get('questionType')}" if section["type"] == "paragraph" else section["type"]
    a = section.get("answer") or {}
    if t in ("single", "multi", "match"):
        return q["kind"] == t
    if t == "integer":
        if q["kind"] != "integer" and not (a.get("roundToInteger") and q["kind"] == "numerical"):
            return False
        n = parse_number(q["answer"])
        if a.get("min") is not None and n < a["min"]:
            return False
        return not (a.get("max") is not None and n > a["max"])
    if t == "numerical":
        return q["kind"] in ("numerical", "integer")
    return q["kind"] == t  # matrix / paragraph-*: only questions of exactly that kind (none in the banks today)
