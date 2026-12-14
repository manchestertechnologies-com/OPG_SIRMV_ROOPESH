"""API tests. They run on Django's separate test database; the question banks are replaced by fakes, so these
tests never touch the college's banks."""

import json
import shutil
import tempfile
from unittest import mock

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from qpaper import banks
from qpaper.models import Paper, PdfJob, QuestionSnapshot
from qpaper.views import make_print_token


def Q(n: int, kind: str = "single", chapter: str = "Optics", **o) -> dict:
    q = {"key": f"PHY_12:{n}", "bank": "PHY_12", "id": str(n), "subject": "Physics", "klass": "12", "chapter": chapter, "topic": "Lenses",
         "exams": [], "source": "", "year": None, "kind": kind, "subKind": "mcq" if kind == "single" else kind, "difficulty": "medium",
         "text": f"Question {n}", "images": [], "options": [{"text": x, "images": []} for x in "abcd"], "answer": "A" if kind != "integer" else "5",
         "solution": "", "solutionImages": []}
    q.update(o)
    return q


BANK = [Q(i) for i in range(1, 31)] + [Q(100 + i, "integer") for i in range(10)] + [Q(200 + i, "multi", answer="AB") for i in range(5)]
BY_KEY = {q["key"]: q for q in BANK}


def fake_chapter_questions(bank, chapter):
    return [q for q in BANK if q["chapter"] == chapter]


TMP_MEDIA = tempfile.mkdtemp(prefix="qpaper-test-media-")


@override_settings(REST_FRAMEWORK={"DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.AllowAny"]}, MEDIA_ROOT=TMP_MEDIA)
class ApiTests(TestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(TMP_MEDIA, ignore_errors=True)

    def setUp(self):
        self.c = APIClient()
        p1 = mock.patch.object(banks, "chapter_questions", side_effect=fake_chapter_questions)
        p2 = mock.patch.object(banks, "question_by_key", side_effect=lambda k: BY_KEY.get(k))
        p1.start(), p2.start()
        self.addCleanup(mock.patch.stopall)

    def make(self, exam="jee-advanced", paper_id="2024-1", name="Test paper"):
        st = self.c.post("/api/qpaper/structure/", {"exam": exam, "paper_id": paper_id}, format="json").json()
        r = self.c.post("/api/qpaper/papers/", {"name": name, "structure": st["structure"], "exam_label": st["examLabel"]}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        return r.json()

    def test_structures_for_every_choice(self):
        for body, subjects in [({"exam": "neet"}, 4), ({"exam": "jee-main"}, 3), ({"exam": "jee-advanced", "paper_id": "2019-2"}, 3),
                               ({"exam": "jee-advanced", "paper_id": "custom"}, 3), ({"exam": "assignment", "subjects": ["Chemistry", "Mathematics"]}, 2)]:
            r = self.c.post("/api/qpaper/structure/", body, format="json")
            self.assertEqual(r.status_code, 200, body)
            self.assertEqual(len(r.json()["structure"]["subjects"]), subjects, body)
        self.assertEqual(self.c.post("/api/qpaper/structure/", {"exam": "assignment"}, format="json").status_code, 400)

    def test_create_list_detail_patch_delete(self):
        p = self.make()
        self.assertEqual(p["percent"], 0)
        self.assertEqual(p["question_count"], 51)
        self.assertEqual(self.c.get("/api/qpaper/papers/").json()[0]["name"], "Test paper")
        r = self.c.patch(f"/api/qpaper/papers/{p['id']}/", {"name": "Renamed", "klass": "II PUC"}, format="json")
        self.assertEqual(r.json()["name"], "Renamed")
        self.assertEqual(self.c.delete(f"/api/qpaper/papers/{p['id']}/").status_code, 204)
        self.assertEqual(Paper.objects.count(), 0)

    def test_create_refuses_bad_input(self):
        st = self.c.post("/api/qpaper/structure/", {"exam": "neet"}, format="json").json()["structure"]
        self.assertEqual(self.c.post("/api/qpaper/papers/", {"name": " ", "structure": st}, format="json").status_code, 400)
        st["subjects"][0]["sections"][0]["count"] = 0
        self.assertEqual(self.c.post("/api/qpaper/papers/", {"name": "x", "structure": st}, format="json").status_code, 400)

    def test_year_patterns_are_locked(self):
        """Every JEE Advanced year paper: any change to count, type, marks, sections or subjects is refused."""
        from qpaper.engine.patterns import load_pattern

        url = "/api/qpaper/papers/"
        for paper in load_pattern("jee-advanced")["papers"]:
            st = self.c.post("/api/qpaper/structure/", {"exam": "jee-advanced", "paper_id": paper["id"]}, format="json").json()["structure"]
            self.assertTrue(st["locked"], paper["id"])
            edits = [
                lambda s: s["subjects"][0]["sections"][0].update(count=s["subjects"][0]["sections"][0]["count"] + 1),
                lambda s: s["subjects"][1]["sections"][0].update(type="numerical" if s["subjects"][1]["sections"][0]["type"] != "numerical" else "single"),
                lambda s: s["subjects"][2]["sections"][-1]["marking"].update(full=s["subjects"][2]["sections"][-1]["marking"].get("full", 3) + 1),
                lambda s: s["subjects"][0]["sections"].pop(),
                lambda s: s["subjects"].pop(),
            ]
            for i, edit in enumerate(edits):
                changed = json.loads(json.dumps(st))
                edit(changed)
                r = self.c.post(url, {"name": "x", "structure": changed}, format="json")
                self.assertEqual(r.status_code, 400, f"{paper['id']} edit {i}")
                self.assertIn("official pattern", r.json()["detail"])
            r = self.c.post(url, {"name": "ok", "structure": st}, format="json")
            self.assertEqual(r.status_code, 201, paper["id"])
            self.assertEqual(r.json()["question_count"], sum(s["count"] for s in paper["sections"]) * 3, paper["id"])

    def test_custom_pattern_stays_editable(self):
        st = self.c.post("/api/qpaper/structure/", {"exam": "jee-advanced", "paper_id": "custom"}, format="json").json()["structure"]
        self.assertFalse(st.get("locked", False))
        st["subjects"][0]["sections"][0]["count"] = 7
        self.assertEqual(self.c.post("/api/qpaper/papers/", {"name": "c", "structure": st}, format="json").status_code, 201)

    def test_autofill_and_save_subject(self):
        p = self.make()
        r = self.c.post(f"/api/qpaper/papers/{p['id']}/autofill/", {"subject_index": 0, "chapters": [{"bank": "PHY_12", "chapter": "Optics"}], "seed": 4}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        body = r.json()
        slots = {s["id"]: [None] * s["count"] for s in p["structure"]["subjects"][0]["sections"]}
        for f in body["fills"]:
            slots[f["sectionId"]][f["index"]] = f["key"]
        saved = self.c.put(f"/api/qpaper/papers/{p['id']}/subjects/0/", {"slots": slots}, format="json")
        self.assertEqual(saved.status_code, 200, saved.content)
        self.assertGreater(saved.json()["percent"], 0)
        self.assertEqual(QuestionSnapshot.objects.count(), len(body["fills"]))
        self.assertEqual(set(saved.json()["questions"]), {f["key"] for f in body["fills"]})

    def test_save_refuses_wrong_type_and_repeats(self):
        p = self.make()
        secs = p["structure"]["subjects"][0]["sections"]        # 2024-1: single, multi, integer, match
        bad = self.c.put(f"/api/qpaper/papers/{p['id']}/subjects/0/", {"slots": {secs[2]["id"]: ["PHY_12:1"]}}, format="json")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("does not fit", bad.json()["detail"])
        twice = self.c.put(f"/api/qpaper/papers/{p['id']}/subjects/0/", {"slots": {secs[0]["id"]: ["PHY_12:1", "PHY_12:1"]}}, format="json")
        self.assertEqual(twice.status_code, 400)
        self.assertIn("twice", twice.json()["detail"])

    def test_browse_returns_only_fitting_questions(self):
        p = self.make()
        sec = p["structure"]["subjects"][0]["sections"][2]      # integer section
        r = self.c.post("/api/qpaper/bank/questions/", {"paper_id": p["id"], "section_id": sec["id"], "chapters": [{"bank": "PHY_12", "chapter": "Optics"}]}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["total"], 10)
        self.assertTrue(all(q["kind"] == "integer" for q in r.json()["items"]))

    def test_used_earlier_is_marked(self):
        a, b = self.make(name="A"), self.make(name="B")
        sec = a["structure"]["subjects"][0]["sections"][0]
        self.c.put(f"/api/qpaper/papers/{a['id']}/subjects/0/", {"slots": {sec["id"]: ["PHY_12:1", None, None, None]}}, format="json")
        sec_b = b["structure"]["subjects"][0]["sections"][0]
        r = self.c.post("/api/qpaper/bank/questions/", {"paper_id": b["id"], "section_id": sec_b["id"], "chapters": [{"bank": "PHY_12", "chapter": "Optics"}], "limit": 100}, format="json")
        marked = [q["key"] for q in r.json()["items"] if q["usedEarlier"]]
        self.assertEqual(marked, ["PHY_12:1"])

    def test_swap_offers_same_chapter_and_type(self):
        p = self.make()
        sec = p["structure"]["subjects"][0]["sections"][0]
        r = self.c.post("/api/qpaper/bank/swap/", {"paper_id": p["id"], "section_id": sec["id"], "key": "PHY_12:1", "in_paper": ["PHY_12:1"]}, format="json")
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()["items"])
        self.assertTrue(all(q["kind"] == "single" and q["key"] != "PHY_12:1" for q in r.json()["items"]))

    def test_print_token_opens_only_its_paper(self):
        a, b = self.make(name="A"), self.make(name="B")
        token = make_print_token(a["id"])
        with override_settings(REST_FRAMEWORK={"DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"]}):
            anon = APIClient()
            self.assertEqual(anon.get(f"/api/qpaper/papers/{a['id']}/").status_code, 403)
            self.assertEqual(anon.get(f"/api/qpaper/papers/{a['id']}/?print_token={token}").status_code, 200)
            self.assertEqual(anon.get(f"/api/qpaper/papers/{b['id']}/?print_token={token}").status_code, 403)

    def test_pdf_job_runs_and_records_pages(self):
        p = self.make()
        with mock.patch("qpaper.pdf.render_pdf", return_value=(b"%PDF-1.4 fake", 7)), self.captureOnCommitCallbacks(execute=True):
            r = self.c.post(f"/api/qpaper/papers/{p['id']}/pdf/", {"view": "solutions"}, format="json")
        self.assertEqual(r.status_code, 202)
        job = PdfJob.objects.get(pk=r.json()["id"])
        self.assertEqual((job.status, job.pages, job.view), ("done", 7, "solutions"))
        got = self.c.get(f"/api/qpaper/pdf-jobs/{job.pk}/").json()
        self.assertTrue(got["file_url"].endswith(".pdf"))

    def test_bank_down_is_a_clear_503(self):
        p = self.make()
        with mock.patch.object(banks, "chapter_questions", side_effect=LookupError("Question bank PHY_12 is not configured.")):
            r = self.c.post(f"/api/qpaper/papers/{p['id']}/autofill/", {"subject_index": 0, "chapters": [{"bank": "PHY_12", "chapter": "Optics"}]}, format="json")
        self.assertEqual(r.status_code, 503)
        self.assertIn("not configured", r.json()["detail"])

    def test_openapi_schema_builds(self):
        r = self.c.get("/api/schema/?format=json")
        self.assertEqual(r.status_code, 200)
        self.assertIn("/api/qpaper/papers/", r.json()["paths"])


class PdfPageCountTests(TestCase):
    def test_counts_page_objects_not_the_page_tree(self):
        from qpaper.pdf import count_pdf_pages

        pdf = b"%PDF-1.4\n1 0 obj<</Type /Pages /Count 2>>\n2 0 obj<</Type /Page>>\n3 0 obj<</Type/Page /Parent 1 0 R>>"
        self.assertEqual(count_pdf_pages(pdf), 2)
