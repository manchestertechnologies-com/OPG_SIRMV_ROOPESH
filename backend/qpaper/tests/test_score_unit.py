import math
from unittest import TestCase

from qpaper.engine.score import integer_matches, numerical_matches, parse_number, parse_options, parse_range, score

SC = {"full": 3, "unanswered": 0, "wrong": -1}
TABLE = {"full": 4, "unanswered": 0, "wrong": -2, "partial": {"rule": "table", "threeOfFour": 3, "twoOfThreeOrMore": 2, "oneOfTwoOrMore": 1}}


class Parsing(TestCase):
    def test_options_in_every_bank_format(self):
        self.assertEqual(parse_options("A"), ["A"])
        self.assertEqual(parse_options("b"), ["B"])
        self.assertEqual(parse_options("2"), ["B"])
        self.assertEqual(parse_options("A, B, C"), ["A", "B", "C"])
        self.assertEqual(parse_options("DCA"), ["A", "C", "D"])
        self.assertEqual(parse_options(["C", "A"]), ["A", "C"])
        self.assertEqual(parse_options(""), [])
        self.assertEqual(parse_options(None), [])

    def test_numbers_and_ranges(self):
        self.assertEqual(parse_number("-0.33"), -0.33)
        self.assertEqual(parse_number(".5"), 0.5)
        self.assertTrue(math.isnan(parse_number("work")))
        self.assertTrue(math.isnan(parse_number("1.2.3")))
        self.assertEqual(parse_range("1.60 to 1.62"), (1.6, 1.62))
        self.assertEqual(parse_range("-2.5 - -2.4"), (-2.5, -2.4))
        self.assertEqual(parse_range({"min": 3, "max": 4}), (3, 4))
        self.assertEqual(parse_range(7), (7, 7))


class Values(TestCase):
    def test_numerical(self):
        self.assertTrue(numerical_matches(2.345, "2.34", {"decimals": 2}))
        self.assertTrue(numerical_matches(2.345, "2.35", {"decimals": 2}))
        self.assertFalse(numerical_matches(2.345, "2.34"))
        self.assertTrue(numerical_matches(-1.236, "-1.23", {"decimals": 2}))
        self.assertTrue(numerical_matches(-1.236, "-1.24", {"decimals": 2}))
        self.assertTrue(numerical_matches("0.5", ".5"))
        self.assertFalse(numerical_matches("abc", "1"))

    def test_integer(self):
        self.assertTrue(integer_matches(5, "5"))
        self.assertFalse(integer_matches(5, "5.5"))
        self.assertFalse(integer_matches(12.4, "12"))
        self.assertTrue(integer_matches(12.4, "12", {"roundToInteger": True}))


class Choices(TestCase):
    def test_single(self):
        self.assertEqual(score("single", SC, "A", "AB"), -1)
        self.assertEqual(score("single", SC, "1", "A"), 3)
        self.assertEqual(score("match", SC, "D", "d"), 3)

    def test_multi_four_correct(self):
        for student, expected in [("ABCD", 4), ("ABC", 3), ("AD", 2), ("B", 1), ("", 0)]:
            self.assertEqual(score("multi", TABLE, "ABCD", student), expected, student)

    def test_multi_three_two_one_correct(self):
        rows = [("ABC", "ABC", 4), ("ABC", "BC", 2), ("ABC", "C", 1), ("ABC", "ABCD", -2), ("AB", "A", 1), ("AB", "AB", 4), ("A", "A", 4), ("A", "AB", -2)]
        for correct, student, expected in rows:
            self.assertEqual(score("multi", TABLE, correct, student), expected, (correct, student))

    def test_refuses_unknowns(self):
        with self.assertRaises(ValueError):
            score("essay", SC, "A", "A")
        with self.assertRaises(ValueError):
            score("single", None, "A", "A")
