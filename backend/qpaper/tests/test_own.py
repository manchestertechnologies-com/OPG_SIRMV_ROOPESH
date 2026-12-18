"""The college's own questions (typed / scanned) and the scan reader. Separate test database; the banks and the
reader are replaced by fakes, so nothing here reaches the college banks or the internet."""

import base64
import io
import shutil
import tempfile
from unittest import mock

from django.test import TestCase, override_settings
from PIL import Image, ImageDraw
from rest_framework.test import APIClient

from qpaper import banks, ocr
from qpaper.models import OwnQuestion, QuestionSnapshot

TMP_MEDIA = tempfile.mkdtemp(prefix="qpaper-test-own-")


def mcq(**o):
    d = {"subject": "Physics", "klass": "12", "chapter": "Optics", "topic": "Lenses", "kind": "single", "difficulty": "easy",
         "text": "Focal length of a lens of power $2\\,D$ is", "options": [{"text": t} for t in ("25 cm", "50 cm", "1 m", "2 m")],
         "answer": "B", "solution": "$f = 1/P = 0.5$ m"}
    d.update(o)
    return d


def png_data_url(w=400, h=300, figure=True) -> str:
    im = Image.new("RGB", (w, h), "white")
    d = ImageDraw.Draw(im)
    d.text((10, 10), "Question text", fill="black")
    if figure:
        d.rectangle((200, 100, 380, 280), outline="black", width=3)
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


@override_settings(REST_FRAMEWORK={"DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.AllowAny"]}, MEDIA_ROOT=TMP_MEDIA)
class OwnQuestionTests(TestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(TMP_MEDIA, ignore_errors=True)

    def setUp(self):
        self.c = APIClient()
        p1 = mock.patch.object(banks, "chapters_for", return_value=[{"bank": "PHY_12", "klass": "12", "chapter": "Optics", "count": 0, "topics": []}])
        p2 = mock.patch.object(banks, "chapter_questions", return_value=[])
        p3 = mock.patch.object(banks, "question_by_key", return_value=None)
        p1.start(), p2.start(), p3.start()
        self.addCleanup(mock.patch.stopall)

    def post(self, body):
        return self.c.post("/api/qpaper/questions/", body, format="json")

    def test_create_list_edit_delete(self):
        r = self.post(mcq())
        self.assertEqual(r.status_code, 201, r.content)
        q = r.json()
        self.assertTrue(q["key"].startswith("OWN:"))
        self.assertEqual(q["question"]["kind"], "single")
        self.assertEqual(q["question"]["bank"], "OWN_PHYSICS")
        self.assertEqual(len(self.c.get("/api/qpaper/questions/?subject=Physics").json()), 1)
        r = self.c.patch(f"/api/qpaper/questions/{q['id']}/", {"answer": "C"}, format="json")
        self.assertEqual(r.json()["answer"], "C")
        self.assertEqual(self.c.delete(f"/api/qpaper/questions/{q['id']}/").status_code, 204)
        self.assertFalse(OwnQuestion.objects.exists())

    def test_validation(self):
        self.assertEqual(self.post(mcq(answer="")).status_code, 400)
        self.assertEqual(self.post(mcq(answer="AB")).status_code, 400)  # single correct: one answer
        self.assertEqual(self.post(mcq(kind="multi", answer="BA")).json()["answer"], "AB")
        self.assertEqual(self.post(mcq(options=[{"text": "a"}, {"text": "b"}])).status_code, 400)
        self.assertEqual(self.post(mcq(text="", images=[])).status_code, 400)
        self.assertEqual(self.post(mcq(kind="integer", answer="2.5")).status_code, 400)
        r = self.post(mcq(kind="numerical", answer="2.50", options=[]))
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()["question"]["kind"], "numerical")

    def test_chapters_and_paper_use(self):
        self.post(mcq())
        self.post(mcq(text="Second question", answer="A"))
        chs = self.c.get("/api/qpaper/bank/chapters/?subject=Physics").json()
        own_ch = [c for c in chs if c["bank"] == "OWN_PHYSICS"]
        self.assertEqual(own_ch[0]["count"], 2)
        self.assertEqual(own_ch[0]["klass"], "Own")
        st = self.c.post("/api/qpaper/structure/", {"exam": "assignment", "subjects": ["Physics"]}, format="json").json()
        p = self.c.post("/api/qpaper/papers/", {"name": "Own test", "structure": st["structure"]}, format="json").json()
        sec = p["structure"]["subjects"][0]["sections"][0]
        ref = [{"bank": "OWN_PHYSICS", "chapter": "Optics"}]
        got = self.c.post("/api/qpaper/bank/questions/", {"paper_id": p["id"], "section_id": sec["id"], "chapters": ref}, format="json").json()
        self.assertEqual(got["total"], 2)
        fill = self.c.post(f"/api/qpaper/papers/{p['id']}/autofill/", {"subject_index": 0, "chapters": ref}, format="json").json()
        self.assertEqual(len(fill["fills"]), 2)
        slots = {sec["id"]: [f["key"] for f in fill["fills"]] + [None] * (sec["count"] - 2)}
        r = self.c.put(f"/api/qpaper/papers/{p['id']}/subjects/0/", {"slots": slots}, format="json")
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(QuestionSnapshot.objects.filter(key__startswith="OWN:").count(), 2)
        OwnQuestion.objects.all().delete()  # the paper keeps its copies
        self.assertEqual(len(self.c.get(f"/api/qpaper/papers/{p['id']}/").json()["questions"]), 2)

    def test_image_upload(self):
        r = self.c.post("/api/qpaper/images/", {"image": png_data_url()}, format="json")
        self.assertEqual(r.status_code, 201, r.content)
        self.assertIn("/media/qpaper/own/", r.json()["url"])
        self.assertEqual(self.c.post("/api/qpaper/images/", {"image": "not a picture"}, format="json").status_code, 400)

    def test_ocr_not_configured(self):
        with override_settings(QPAPER_MATHPIX_APP_ID="", QPAPER_MATHPIX_APP_KEY=""), mock.patch.dict("os.environ", {}, clear=False):
            with mock.patch.object(ocr, "credentials", return_value=None):
                r = self.c.post("/api/qpaper/ocr/read/", {"image": png_data_url(), "mode": "question_options"}, format="json")
        self.assertEqual(r.status_code, 503)
        self.assertIn("not set up", r.json()["detail"])


class OcrShapeTests(TestCase):
    def fake(self, text, with_figure=True):
        line = [{"type": "diagram", "cnt": [[200, 100], [380, 100], [380, 280], [200, 280]]}] if with_figure else []
        return lambda body: {"text": text, "line_data": [{"type": "text", "text": "x"}] + line}

    @override_settings(MEDIA_ROOT=TMP_MEDIA)
    def test_question_with_figure_and_options(self):
        img = base64.b64decode(png_data_url().split(",", 1)[1])
        text = "11. A U-tube of base length $L$ is shown. ![](https://cdn/x.jpg)\n(a) $\\frac{aL}{2g}$ (b) $\\frac{3aL}{2g}$\n(c) $\\frac{aL}{g}$ (d) $\\frac{2aL}{3g}$"
        r = ocr.read(img, "question_options", _post_fn=self.fake(text))
        self.assertTrue(r["question"].startswith("A U-tube"))  # question number dropped
        self.assertIn("[[img:0]]", r["question"])
        self.assertEqual(len(r["questionImages"]), 1)
        self.assertEqual([o["text"] for o in r["options"]], ["$\\frac{aL}{2g}$", "$\\frac{3aL}{2g}$", "$\\frac{aL}{g}$", "$\\frac{2aL}{3g}$"])

    @override_settings(MEDIA_ROOT=TMP_MEDIA)
    def test_figure_inside_an_option_and_solution_mode(self):
        img = base64.b64decode(png_data_url().split(",", 1)[1])
        r = ocr.read(img, "question_options", _post_fn=self.fake("Which graph?\n(1) ![](u) (2) line (3) curve (4) none"))
        self.assertEqual(r["options"][0]["text"], "[[img:0]]")
        self.assertEqual(len(r["options"][0]["images"]), 1)
        self.assertEqual(r["questionImages"], [])
        s = ocr.read(img, "solution", _post_fn=self.fake("Along vertical,\n$p_1 = p_0 + 2\\rho g H$", with_figure=False))
        self.assertIn("Along vertical", s["solution"])

    @override_settings(MEDIA_ROOT=TMP_MEDIA)
    def test_unplaced_figure_goes_with_the_question(self):
        # the reader found a drawing but did not mark where it sits: it must not end up inside option (d)
        img = base64.b64decode(png_data_url().split(",", 1)[1])
        r = ocr.read(img, "question_options", _post_fn=self.fake("Work done by the system?\n(A) 1 J (B) 2 J (C) 3 J (D) 4 J"))
        self.assertIn("[[img:0]]", r["question"])
        self.assertEqual(len(r["questionImages"]), 1)
        self.assertEqual(r["options"][3], {"text": "4 J", "images": []})

    def test_reader_error_and_bad_picture(self):
        with self.assertRaises(ocr.OcrError):
            ocr.read(b"not an image", "question", _post_fn=lambda b: {})
        img = base64.b64decode(png_data_url(figure=False).split(",", 1)[1])
        with self.assertRaises(ocr.OcrError):
            ocr.read(img, "question", _post_fn=lambda b: {"error": "Mathpix: image too small"})

    def test_split_options(self):
        self.assertEqual(ocr.split_options("Q? (A) one (B) two (C) three (D) four")[1], ["one", "two", "three", "four"])
        self.assertEqual(ocr.split_options("no options here")[1], [])
