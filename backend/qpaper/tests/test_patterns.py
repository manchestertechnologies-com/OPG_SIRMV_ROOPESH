from unittest import TestCase

from qpaper.engine.patterns import (
    exam_structure,
    jee_advanced_structure,
    load_pattern,
    refresh_structure,
    section_instructions,
    subject_marks,
    total_marks,
    total_questions,
)

ADV = load_pattern("jee-advanced")
# Questions per subject on ExamSide (checked 2026-12-13); they match the official papers.
EXAMSIDE_COUNTS = {
    "2014-1": 20, "2014-2": 20, "2015-1": 20, "2015-2": 20, "2016-1": 18, "2016-2": 18, "2017-1": 18, "2017-2": 18,
    "2018-1": 18, "2018-2": 18, "2019-1": 18, "2019-2": 18, "2020-1": 18, "2020-2": 18, "2021-1": 19, "2021-2": 19,
    "2022-1": 18, "2022-2": 18, "2023-1": 17, "2023-2": 17, "2024-1": 17, "2024-2": 17,
}


class JeeAdvancedPatterns(TestCase):
    def test_all_years_present(self):
        ids = {p["id"] for p in ADV["papers"]}
        for y in range(2014, 2025):
            for n in (1, 2):
                self.assertIn(f"{y}-{n}", ids)
        self.assertEqual(len(ADV["papers"]), 22)

    def test_marks_per_subject_match_official_section_boxes(self):
        for p in ADV["papers"]:
            st = jee_advanced_structure(p["id"])
            for sub in st["subjects"]:
                self.assertEqual(subject_marks(sub), ADV["expectedMarksPerSubject"][p["id"]], f"{p['id']} {sub['name']}")

    def test_questions_per_subject_match_examside(self):
        for p in ADV["papers"]:
            for sub in jee_advanced_structure(p["id"])["subjects"]:
                self.assertEqual(sum(s["count"] for s in sub["sections"]), EXAMSIDE_COUNTS[p["id"]], p["id"])

    def test_only_2014_unverified(self):
        for p in ADV["papers"]:
            if p["year"] == 2014:
                self.assertFalse(p["verified"])
                self.assertIn("no marking scheme", p["unverifiedNote"])
            else:
                self.assertTrue(p["verified"], p["id"])

    def test_sections_are_well_formed(self):
        types = {"single", "multi", "integer", "numerical", "match", "matrix", "paragraph"}
        for p in ADV["papers"]:
            for s in p["sections"]:
                self.assertIn(s["type"], types)
                self.assertGreater(s["count"], 0)
                self.assertIn(s["scheme"], ADV["schemes"])
                if s["type"] == "paragraph":
                    self.assertEqual(s["set"]["sets"] * s["set"]["perSet"], s["count"])


class OtherExams(TestCase):
    def test_neet(self):
        st = exam_structure("neet")
        self.assertEqual(total_questions(st), 180)
        self.assertEqual(total_marks(st), 720)
        self.assertEqual(st["durationMin"], 180)
        self.assertEqual([s["name"] for s in st["subjects"]], ["Physics", "Chemistry", "Botany", "Zoology"])

    def test_jee_main(self):
        st = exam_structure("jee-main")
        self.assertEqual(total_questions(st), 75)
        self.assertEqual(total_marks(st), 300)
        for sub in st["subjects"]:
            self.assertEqual([s["count"] for s in sub["sections"]], [20, 5])


class Instructions(TestCase):
    def test_2019_p1_section2_text(self):
        s = jee_advanced_structure("2019-1")["subjects"][0]["sections"][1]
        self.assertEqual(s["instructions"], [
            "This section contains EIGHT (08) questions.",
            "Each question has FOUR options (A), (B), (C) and (D). ONE OR MORE THAN ONE of these four option(s) is(are) correct answer(s).",
            "Full Marks: +4 If only (all) the correct option(s) is(are) chosen;",
            "Partial Marks: +3 If all the four options are correct but ONLY three options are chosen;",
            "Partial Marks: +2 If three or more options are correct but ONLY two options are chosen, both of which are correct;",
            "Partial Marks: +1 If two or more options are correct but ONLY one option is chosen and it is a correct option;",
            "Zero Marks: 0 If none of the options is chosen (the question is unanswered);",
            "Negative Marks: −1 In all other cases.",
        ])

    def test_other_kinds(self):
        a = jee_advanced_structure("2016-1")["subjects"][0]["sections"][2]
        self.assertIn("SINGLE DIGIT INTEGER ranging from 0 to 9", a["instructions"][1])
        b = jee_advanced_structure("2016-2")["subjects"][0]["sections"][2]
        self.assertEqual(b["instructions"][0], "This section contains TWO (02) paragraphs. Based on each paragraph, there are TWO (02) questions.")
        self.assertIn("Zero Marks: 0 In all other cases.", b["instructions"])
        m = jee_advanced_structure("2015-1")["subjects"][0]["sections"][2]
        self.assertRegex(" ".join(m["instructions"]), r"Column I has 4 entries .* Column II has 5 entries")
        n = jee_advanced_structure("2018-1")["subjects"][0]["sections"][1]
        self.assertIn("truncate/round-off the value to TWO decimal places", " ".join(n["instructions"]))

    def test_editing_a_count_rebuilds(self):
        st = jee_advanced_structure("2024-1")
        st["subjects"][0]["sections"][0]["count"] = 5
        refresh_structure(st)
        self.assertEqual(st["subjects"][0]["sections"][0]["instructions"][0], "This section contains FIVE (05) questions.")
        self.assertEqual(subject_marks(st["subjects"][0]), 63)
        self.assertEqual(section_instructions(st["subjects"][1]["sections"][0])[0], "This section contains FOUR (04) questions.")
