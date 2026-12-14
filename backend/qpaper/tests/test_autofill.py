import itertools
from unittest import TestCase

from qpaper.engine.autofill import autofill, default_difficulty

_n = itertools.count(1)


def Q(kind: str, **o) -> dict:
    q = {"key": f"B:{next(_n)}", "kind": kind, "subKind": "mcq" if kind == "single" else kind, "chapter": "Ch1",
         "difficulty": "medium", "answer": "5" if kind == "integer" else "A"}
    q.update(o)
    return q


def sec(type_: str, count: int, **extra) -> dict:
    return {"section": {"id": f"s-{type_}", "name": f"{type_} section", "type": type_, **extra}, "slots": [None] * count}


class Autofill(TestCase):
    def test_types_and_no_repeats(self):
        cands = [Q("single") for _ in range(10)] + [Q("integer") for _ in range(5)] + [Q("multi") for _ in range(3)]
        r = autofill([sec("single", 4), sec("integer", 3, answer={"min": 0, "max": 9}), sec("multi", 2)], cands, seed=3)
        by_key = {q["key"]: q for q in cands}
        self.assertEqual(len(r["fills"]), 9)
        self.assertEqual(len({f["key"] for f in r["fills"]}), 9)
        for f in r["fills"]:
            self.assertEqual(by_key[f["key"]]["kind"], f["sectionId"][2:])

    def test_keeps_filled_and_skips_chosen(self):
        cands = [Q("single"), Q("single"), Q("single")]
        s = sec("single", 3)
        s["slots"][1] = cands[0]["key"]
        r = autofill([s], cands, chosen_keys={cands[0]["key"], cands[1]["key"]})
        self.assertEqual([f["index"] for f in r["fills"]], [0])
        self.assertEqual(r["fills"][0]["key"], cands[2]["key"])
        self.assertIn("1 slot left empty", r["shortfalls"][0])

    def test_prefers_unused(self):
        used, fresh = [Q("single"), Q("single")], [Q("single"), Q("single")]
        r = autofill([sec("single", 2)], used + fresh, used_earlier={q["key"] for q in used}, seed=9)
        self.assertEqual(sorted(f["key"] for f in r["fills"]), sorted(q["key"] for q in fresh))
        self.assertEqual(r["shortfalls"], [])

    def test_uses_earlier_only_when_it_must(self):
        used = [Q("single"), Q("single")]
        r = autofill([sec("single", 2)], used, used_earlier={q["key"] for q in used})
        self.assertEqual(len(r["fills"]), 2)
        self.assertIn("2 questions were also used in an earlier paper", " ".join(r["shortfalls"]))

    def test_spreads_over_chapters(self):
        cands = [Q("single", chapter=ch) for ch in "ABC" for _ in range(10)]
        r = autofill([sec("single", 9)], cands, seed=5)
        by_key = {q["key"]: q for q in cands}
        per: dict[str, int] = {}
        for f in r["fills"]:
            ch = by_key[f["key"]]["chapter"]
            per[ch] = per.get(ch, 0) + 1
        self.assertEqual(per, {"A": 3, "B": 3, "C": 3})

    def test_difficulty_counts(self):
        cands = [Q("single", difficulty=d) for d in ("easy", "medium", "hard") for _ in range(10)]
        r = autofill([sec("single", 10)], cands, difficulty={"easy": 2, "medium": 5, "hard": 3}, seed=11)
        by_key = {q["key"]: q for q in cands}
        count = {"easy": 0, "medium": 0, "hard": 0}
        for f in r["fills"]:
            count[by_key[f["key"]]["difficulty"]] += 1
        self.assertEqual(count, {"easy": 2, "medium": 5, "hard": 3})
        self.assertEqual(r["shortfalls"], [])

    def test_type_counts(self):
        cands = [Q("single") for _ in range(6)] + [Q("single", subKind="assertion_reason") for _ in range(6)]
        r = autofill([sec("single", 5)], cands, types={"mcq": 3, "assertion_reason": 2}, seed=2)
        by_key = {q["key"]: q for q in cands}
        self.assertEqual(sum(1 for f in r["fills"] if by_key[f["key"]]["subKind"] == "assertion_reason"), 2)

    def test_reports_unmet_counts(self):
        cands = [Q("single", difficulty="easy"), Q("single", difficulty="medium")]
        r = autofill([sec("single", 2)], cands, difficulty={"easy": 0, "medium": 0, "hard": 2})
        self.assertEqual(len(r["fills"]), 2)
        self.assertIn("2 fewer hard questions", " ".join(r["shortfalls"]))

    def test_unfillable_sections_stay_empty(self):
        r = autofill([sec("paragraph", 4, set={"questionType": "single", "label": "paragraph"})], [Q("single"), Q("single")])
        self.assertEqual(r["fills"], [])
        self.assertIn("4 slots left empty", r["shortfalls"][0])

    def test_seeded(self):
        cands = [Q("single") for _ in range(40)]
        a = [f["key"] for f in autofill([sec("single", 5)], cands, seed=7)["fills"]]
        b = [f["key"] for f in autofill([sec("single", 5)], cands, seed=7)["fills"]]
        c = [f["key"] for f in autofill([sec("single", 5)], cands, seed=8)["fills"]]
        self.assertEqual(a, b)
        self.assertNotEqual(a, c)

    def test_default_split(self):
        self.assertEqual(default_difficulty(45), {"easy": 14, "medium": 22, "hard": 9})
        self.assertEqual(default_difficulty(0), {"easy": 0, "medium": 0, "hard": 0})
