import base64
import json
import time
from unittest import TestCase

from qpaper.engine.question import extract_images, extract_tags, fits_section, normalize_row


def b64(d: dict) -> str:
    return base64.b64encode(json.dumps(d).encode()).decode()


def save(src: str, field: str, n: int) -> str:
    return f"ref:{len(src)}"


def row(**o):
    base = {"id": "x1", "subject": "Physics", "klass": "12", "chapter": "Optics", "topic": "Lenses", "q_type": "mcq_single",
            "question": "Q?", "opt_a": "a", "opt_b": "b", "opt_c": "c", "opt_d": "d", "correct_option": "B", "solution_text": ""}
    base.update(o)
    return base


def norm(**o):
    return normalize_row(row(**o), "PHY_12", save)


class Pictures(TestCase):
    def test_several_in_order(self):
        text, imgs = extract_images("Look {{IMG::https://x/a.png}} and {{IMG::data:image/png;base64,AAAA}} end")
        self.assertEqual(text, "Look [[img:0]] and [[img:1]] end")
        self.assertEqual(imgs, ["https://x/a.png", "data:image/png;base64,AAAA"])

    def test_unterminated_left_alone(self):
        self.assertEqual(extract_images("a {{IMG::data:abc"), ("a {{IMG::data:abc", []))

    def test_six_mb_image_one_fast_pass(self):
        big = "data:image/jpeg;base64," + "A" * 6_000_000
        t0 = time.perf_counter()
        text, imgs = extract_images(f"Start {{{{IMG::{big}}}}} middle {{{{IMG::{big}}}}} end")
        ms = (time.perf_counter() - t0) * 1000
        self.assertEqual(len(imgs), 2)
        self.assertEqual(text, "Start [[img:0]] middle [[img:1]] end")
        self.assertLess(ms, 300)


class Tags(TestCase):
    def test_removed_from_text(self):
        data = b64({"statement1": "S one", "statement2": "S two"})
        text, tags = extract_tags(f"Because x.\n[QBP_DIFFICULTY:Easy] [QBP_TYPE:statement_based]\n[QBP_DATA:{data}]")
        self.assertEqual(text, "Because x.")
        self.assertEqual(tags["DIFFICULTY"], "Easy")
        self.assertEqual(tags["TYPE"], "statement_based")
        self.assertEqual(tags["DATA"], data)


class Kinds(TestCase):
    def test_single_with_difficulty_tag(self):
        q = norm(correct_option="2", solution_text="Use lens formula. [QBP_DIFFICULTY:Hard]")
        self.assertEqual((q["kind"], q["subKind"], q["answer"], q["difficulty"], q["solution"], q["key"]),
                         ("single", "mcq", "B", "hard", "Use lens formula.", "PHY_12:x1"))

    def test_leading_number_removed(self):
        self.assertEqual(norm(question="12. A lens of focal length")["text"], "A lens of focal length")

    def test_multi(self):
        q = norm(correct_option="A, C")
        self.assertEqual((q["kind"], q["answer"]), ("multi", "AC"))

    def test_numerical(self):
        self.assertEqual(norm(q_type="numerical", correct_option="7", num_answer="")["kind"], "integer")
        self.assertEqual(norm(q_type="numerical", num_answer="2.83")["kind"], "numerical")
        w = norm(q_type="numerical", correct_option="work", num_answer="")
        self.assertEqual(w["kind"], "invalid")
        self.assertIn("not a number", w["invalidReason"])

    def test_assertion_reason_standard_options(self):
        q = norm(q_type="assertion_reason", question="Assertion: A\nReason: R", opt_a="", opt_b="", opt_c="", opt_d="", correct_option="A")
        self.assertEqual((q["kind"], q["subKind"], len(q["options"])), ("single", "assertion_reason", 4))

    def test_match_columns_and_options(self):
        q = norm(q_type="match", question="", column_a=["p1", "p2"], column_b=["q1", "q2"],
                 match_options={"A": "(a)-(i)", "B": "(a)-(ii)", "C": "x", "D": "y"}, opt_a="", opt_b="", opt_c="", opt_d="", correct_option="C")
        self.assertEqual(q["kind"], "match")
        self.assertEqual(q["lists"]["left"], ["p1", "p2"])
        self.assertEqual(q["options"][1]["text"], "(a)-(ii)")

    def test_match_tag_with_empty_match_options(self):
        data = b64({"columnA": ["Resistance", "Potential"], "columnB": ["[ML2]", "None"], "matchOptions": {"A": "A $\\to$ Q", "B": "B", "C": "C", "D": "D"}})
        q = norm(question="Match the two columns\n\n**Column I**\nResistance\nPotential\n\n**Column II**\n[ML2]\nNone",
                 opt_a="A $\\to$ Q, B $\\to$ P", opt_b="x", opt_c="y", opt_d="z", match_options={"A": "", "B": "", "C": "", "D": ""},
                 solution_text=f"[QBP_TYPE:match][QBP_DATA:{data}]")
        self.assertEqual(q["kind"], "match")
        self.assertEqual(q["options"][0]["text"], "A $\\to$ Q, B $\\to$ P")
        self.assertEqual(q["text"], "Match the two columns")
        self.assertEqual(q["lists"]["leftKeys"][:2], ["A", "B"])
        self.assertEqual(q["lists"]["rightKeys"][:2], ["P", "Q"])

    def test_sentence_mentioning_list_is_not_cut(self):
        q = norm(question="Match List-I with List-II and choose", solution_text="[QBP_TYPE:match]", column_a=["a"], column_b=["b"],
                 opt_a="P → 1", opt_b="P → 2", opt_c="P → 3", opt_d="P → 4")
        self.assertEqual(q["text"], "Match List-I with List-II and choose")

    def test_statement_from_hidden_data(self):
        data = b64({"statement1": "First", "statement2": "Second"})
        q = norm(solution_text=f"[QBP_TYPE:statement_based][QBP_DATA:{data}]")
        self.assertEqual((q["subKind"], q["statements"], q["solution"]), ("statement", ["First", "Second"], ""))

    def test_pictures_become_references(self):
        q = norm(question="Fig {{IMG::data:image/png;base64,QUJD}}", opt_b="{{IMG::https://h/i.png}}")
        self.assertEqual(q["images"], ["ref:26"])
        self.assertEqual(q["text"], "Fig [[img:0]]")
        self.assertEqual(q["options"][1]["images"], ["ref:15"])

    def test_unusable(self):
        self.assertEqual(norm(correct_option="")["kind"], "invalid")
        self.assertEqual(norm(opt_d="")["kind"], "invalid")


class SlotTypes(TestCase):
    def test_strict(self):
        single, multi = norm(), norm(correct_option="AB")
        int7, int12 = norm(q_type="numerical", correct_option="7"), norm(q_type="numerical", correct_option="12")
        dec = norm(q_type="numerical", correct_option="2.5")
        S = lambda t, **e: {"type": t, **e}  # noqa: E731
        self.assertTrue(fits_section(single, S("single")))
        self.assertFalse(fits_section(multi, S("single")))
        self.assertFalse(fits_section(single, S("multi")))
        self.assertTrue(fits_section(multi, S("multi")))
        self.assertTrue(fits_section(int7, S("integer", answer={"min": 0, "max": 9})))
        self.assertFalse(fits_section(int12, S("integer", answer={"min": 0, "max": 9})))
        self.assertTrue(fits_section(int12, S("integer", answer={"min": 0})))
        self.assertFalse(fits_section(dec, S("integer", answer={"min": 0})))
        self.assertTrue(fits_section(dec, S("integer", answer={"roundToInteger": True})))
        self.assertTrue(fits_section(dec, S("numerical")))
        self.assertTrue(fits_section(int12, S("numerical")))
        self.assertFalse(fits_section(single, S("numerical")))
        self.assertFalse(fits_section(single, S("paragraph", set={"questionType": "single"})))
        self.assertFalse(fits_section(single, S("matrix")))
