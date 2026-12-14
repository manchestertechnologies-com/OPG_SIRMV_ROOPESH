from unittest import TestCase

from qpaper.banks import ReadOnlyViolation, assert_read_only, banks_for


class ReadOnlyGuard(TestCase):
    def test_select_allowed(self):
        self.assertTrue(assert_read_only("SELECT * FROM public.questions WHERE chapter = %s"))
        self.assertTrue(assert_read_only("  with x as (select 1) select * from x;"))
        self.assertTrue(assert_read_only("SELECT 'please delete me' AS note"))

    def test_writes_refused(self):
        for sql in ["INSERT INTO questions VALUES (1)", "UPDATE questions SET x=1", "DELETE FROM questions", "DROP TABLE questions",
                    "ALTER TABLE questions ADD c int", "TRUNCATE questions", "CREATE TABLE t (a int)",
                    "WITH d AS (DELETE FROM questions RETURNING *) SELECT * FROM d", "SELECT 1; DROP TABLE questions"]:
            with self.assertRaises(ReadOnlyViolation, msg=sql):
                assert_read_only(sql)


class SubjectsToBanks(TestCase):
    def test_mapping(self):
        self.assertEqual(banks_for("Physics")[0], ["PHY_11", "PHY_12"])
        self.assertEqual(banks_for("Mathematics")[0], ["MATH_11", "MATH_12"])
        bot_keys, bot = banks_for("Botany")
        _, zoo = banks_for("Zoology")
        self.assertEqual(bot_keys, ["BIO_11", "BIO_12"])
        self.assertIn("Plant Kingdom", bot)
        self.assertNotIn("Human Reproduction", bot)
        self.assertIn("Human Reproduction", zoo)
        self.assertIsNone(banks_for("Biology")[1])
