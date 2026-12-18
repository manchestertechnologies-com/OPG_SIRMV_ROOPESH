"""Question paper API. Permissions follow the project's REST_FRAMEWORK DEFAULT_PERMISSION_CLASSES, except the
print view, which a short-lived signed token can open (the PDF worker uses it)."""

from __future__ import annotations

import base64
import binascii
import logging
import random
import re

from django.conf import settings
from django.core import signing
from django.db import transaction
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils.module_loading import import_string
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.settings import api_settings
from rest_framework.views import APIView

from . import banks, ocr, own, services
from .engine.autofill import autofill
from .engine.patterns import (
    LockedPatternError,
    custom_structure,
    enforce_locked,
    exam_structure,
    jee_advanced_structure,
    load_pattern,
    new_section,
    refresh_structure,
)
from .engine.question import fits_section
from .models import OwnQuestion, Paper, PdfJob
from .serializers import (
    AutofillRequestSerializer,
    AutofillResponseSerializer,
    BrowseRequestSerializer,
    ChapterSerializer,
    GrandPaperSerializer,
    ImageUploadSerializer,
    NewSectionSerializer,
    OcrRequestSerializer,
    OcrResultSerializer,
    OwnQuestionSerializer,
    PaperCreateSerializer,
    PaperListSerializer,
    PaperSerializer,
    PdfJobSerializer,
    PdfRequestSerializer,
    QuestionPageSerializer,
    StructureRequestSerializer,
    SubjectSaveSerializer,
    SwapRequestSerializer,
)

log = logging.getLogger(__name__)
PRINT_SALT = "qpaper-print"


class QPaperAPIView(APIView):
    """Permissions are read when a request comes in (not when this module is imported), from
    QPAPER_PERMISSION_CLASSES if the project sets it, else REST_FRAMEWORK["DEFAULT_PERMISSION_CLASSES"]."""

    def get_permissions(self):
        names = getattr(settings, "QPAPER_PERMISSION_CLASSES", None)
        classes = [import_string(n) for n in names] if names else api_settings.DEFAULT_PERMISSION_CLASSES
        return [c() for c in classes]


def make_print_token(paper_id) -> str:
    return signing.TimestampSigner(salt=PRINT_SALT).sign(str(paper_id))


def _valid_print_token(token: str, paper_id) -> bool:
    try:
        return signing.TimestampSigner(salt=PRINT_SALT).unsign(token, max_age=900) == str(paper_id)
    except signing.BadSignature:
        return False


def _owned(qs, request):
    """Papers the user may see. QPAPER_OWNER_ONLY=True limits each user to their own papers."""
    if getattr(settings, "QPAPER_OWNER_ONLY", False) and request.user.is_authenticated:
        return qs.filter(created_by=request.user)
    return qs


def _bad(e: Exception, code=status.HTTP_400_BAD_REQUEST) -> Response:
    return Response({"detail": str(e)}, status=code)


def _bank_down(e: Exception) -> Response:
    log.warning("question bank error: %s", e)
    return Response({"detail": f"The question bank could not be reached: {e}"}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


# ------------------------------------------------------------------ patterns and structures
class PatternsView(QPaperAPIView):
    @extend_schema(responses=inline_serializer("QPaperPatterns", {"jeeAdvanced": serializers.ListField(child=serializers.DictField()),
                                                            "neet": serializers.DictField(), "jeeMain": serializers.DictField()}))
    def get(self, request: Request) -> Response:
        adv = load_pattern("jee-advanced")
        neet, main = load_pattern("neet"), load_pattern("jee-main")
        return Response({
            "jeeAdvanced": [{"id": p["id"], "year": p["year"], "paper": p["paper"], "verified": p["verified"],
                             "marksPerSubject": adv["expectedMarksPerSubject"][p["id"]]} for p in adv["papers"]],
            "neet": {"label": neet["papers"][0]["label"], "source": neet["sources"]},
            "jeeMain": {"label": main["papers"][0]["label"], "source": main["sources"]},
        })


class StructureView(QPaperAPIView):
    """The pre-filled structure for the details screen."""

    @extend_schema(request=StructureRequestSerializer, responses=inline_serializer("QPaperStructure", {"structure": serializers.DictField(), "examLabel": serializers.CharField()}))
    def post(self, request: Request) -> Response:
        s = StructureRequestSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        exam, pid = s.validated_data["exam"], s.validated_data.get("paper_id", "")
        try:
            if exam in ("neet", "jee-main"):
                st = exam_structure(exam)
                return Response({"structure": st, "examLabel": st["label"], "note": st.get("note", "")})
            if exam == "jee-advanced" and pid and pid != "custom":
                y, n = pid.split("-")
                return Response({"structure": jee_advanced_structure(pid), "examLabel": f"JEE Advanced {y} pattern, Paper {n}"})
            if exam == "jee-advanced":
                subs = [{"name": n, "sections": [new_section("Section 1", "single", 4), new_section("Section 2", "multi", 4)]} for n in ("Physics", "Chemistry", "Mathematics")]
                return Response({"structure": custom_structure("jee-advanced", subs, 180), "examLabel": "JEE Advanced (custom pattern)"})
            subjects = s.validated_data.get("subjects") or []
            if not subjects:
                return _bad(ValueError("Tick at least one subject."))
            subs = [{"name": n, "sections": [new_section("Section 1", "single", 10)]} for n in subjects]
            return Response({"structure": custom_structure("assignment", subs, 60), "examLabel": f"Assignment ({', '.join(subjects)})"})
        except ValueError as e:
            return _bad(e)


class NewSectionView(QPaperAPIView):
    """A new custom section (default marks for its type)."""

    @extend_schema(request=NewSectionSerializer, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        s = NewSectionSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        return Response(new_section(s.validated_data["name"], s.validated_data["type"], s.validated_data["count"]))


class RefreshStructureView(QPaperAPIView):
    """Re-check edited counts and marks, and rebuild each section's printed instructions."""

    @extend_schema(request=OpenApiTypes.OBJECT, responses=OpenApiTypes.OBJECT)
    def post(self, request: Request) -> Response:
        try:
            return Response(refresh_structure(request.data))
        except (KeyError, TypeError, ValueError) as e:
            return _bad(ValueError(f"The structure is not valid: {e}"))


# ------------------------------------------------------------------ papers
class PaperListView(QPaperAPIView):
    @extend_schema(responses=PaperListSerializer(many=True))
    def get(self, request: Request) -> Response:
        return Response(PaperListSerializer(_owned(Paper.objects.all(), request), many=True).data)

    @extend_schema(request=PaperCreateSerializer, responses={201: PaperSerializer})
    def post(self, request: Request) -> Response:
        s = PaperCreateSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        try:
            st = enforce_locked(refresh_structure(d["structure"]))
        except LockedPatternError as e:
            return _bad(e)
        except (KeyError, TypeError, ValueError) as e:
            return _bad(ValueError(f"The structure is not valid: {e}"))
        slots = {sec["id"]: [None] * sec["count"] for sub in st["subjects"] for sec in sub["sections"]}
        p = Paper.objects.create(
            name=d["name"], exam_label=d.get("exam_label") or st.get("exam", ""), date=d.get("date"),
            duration_min=d.get("duration_min") or st.get("durationMin") or 180, klass=d.get("klass", ""), institute=d.get("institute", ""),
            structure=st, slots=slots, created_by=request.user if request.user.is_authenticated else None)
        return Response(PaperSerializer(p, context={"questions": {}}).data, status=status.HTTP_201_CREATED)


class PaperDetailView(QPaperAPIView):
    def get_permissions(self):
        token = self.request.query_params.get("print_token")
        if self.request.method == "GET" and token and _valid_print_token(token, self.kwargs.get("pk")):
            return [AllowAny()]
        return super().get_permissions()

    def _paper(self, request, pk) -> Paper:
        token = request.query_params.get("print_token")
        qs = Paper.objects.all() if token and _valid_print_token(token, pk) else _owned(Paper.objects.all(), request)
        return get_object_or_404(qs, pk=pk)

    @extend_schema(parameters=[OpenApiParameter("print_token", str, required=False)], responses=PaperSerializer)
    def get(self, request: Request, pk) -> Response:
        p = self._paper(request, pk)
        return Response(PaperSerializer(p, context={"questions": services.paper_questions(p)}).data)

    @extend_schema(request=PaperSerializer, responses=PaperSerializer)
    def patch(self, request: Request, pk) -> Response:
        p = self._paper(request, pk)
        s = PaperSerializer(p, data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
        return Response(PaperSerializer(p, context={"questions": services.paper_questions(p)}).data)

    @extend_schema(responses={204: None})
    def delete(self, request: Request, pk) -> Response:
        self._paper(request, pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class SubjectSaveView(QPaperAPIView):
    """'Save and go back': save one subject's slots."""

    @extend_schema(request=SubjectSaveSerializer, responses=PaperSerializer)
    def put(self, request: Request, pk, si: int) -> Response:
        p = get_object_or_404(_owned(Paper.objects.all(), request), pk=pk)
        s = SubjectSaveSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                services.save_subject(p, si, s.validated_data["slots"])
        except services.PaperError as e:
            return _bad(e)
        except (LookupError, OSError) as e:
            return _bank_down(e)
        return Response(PaperSerializer(p, context={"questions": services.paper_questions(p)}).data)


def _candidates(chapters: list[dict]) -> list[dict]:
    out: list[dict] = []
    for c in chapters:
        out.extend(services.chapter_questions(c["bank"], c["chapter"]))
    return out


class AutofillView(QPaperAPIView):
    @extend_schema(request=AutofillRequestSerializer, responses=AutofillResponseSerializer)
    def post(self, request: Request, pk) -> Response:
        p = get_object_or_404(_owned(Paper.objects.all(), request), pk=pk)
        s = AutofillRequestSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        subs = p.structure["subjects"]
        if d["subject_index"] >= len(subs):
            return _bad(ValueError("No such subject."))
        slots = d.get("slots") or {}
        chosen = {k for si, _, sec in services.sections(p) for k in (slots.get(sec["id"]) if si == d["subject_index"] and sec["id"] in slots else p.slots.get(sec["id"], [])) if k}
        try:
            cands = _candidates(d["chapters"])
        except (LookupError, OSError) as e:
            return _bank_down(e)
        sub = subs[d["subject_index"]]
        r = autofill([{"section": sec, "slots": list(slots.get(sec["id"]) or p.slots.get(sec["id"]) or [None] * sec["count"])} for sec in sub["sections"]],
                     cands, chosen, services.used_keys(p.pk), d.get("difficulty"), d.get("types"), d.get("seed") or random.randint(1, 10**6))
        by_key = {q["key"]: q for q in cands}
        return Response({**r, "questions": {f["key"]: by_key[f["key"]] for f in r["fills"]}})


# ------------------------------------------------------------------ banks
class ChaptersView(QPaperAPIView):
    @extend_schema(parameters=[OpenApiParameter("subject", str, required=True)], responses=ChapterSerializer(many=True))
    def get(self, request: Request) -> Response:
        try:
            return Response(services.chapters_for(request.query_params.get("subject", "")))
        except (LookupError, OSError) as e:
            return _bank_down(e)


def _section_of(p: Paper, section_id: str) -> dict | None:
    return next((s for _, _, s in services.sections(p) if s["id"] == section_id), None)


class BrowseView(QPaperAPIView):
    """Questions for a slot of a section: only questions of the right type come back."""

    @extend_schema(request=BrowseRequestSerializer, responses=QuestionPageSerializer)
    def post(self, request: Request) -> Response:
        s = BrowseRequestSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        p = get_object_or_404(_owned(Paper.objects.all(), request), pk=d["paper_id"])
        section = _section_of(p, d["section_id"])
        if not section:
            return _bad(ValueError("No such section."))
        try:
            lst = [q for q in _candidates(d["chapters"]) if fits_section(q, section)]
        except (LookupError, OSError) as e:
            return _bank_down(e)
        used = services.used_keys(p.pk)
        if d.get("topic"):
            lst = [q for q in lst if q["topic"] == d["topic"]]
        if d.get("difficulty"):
            lst = [q for q in lst if q["difficulty"] == d["difficulty"]]
        if d.get("sub_kind"):
            lst = [q for q in lst if q["subKind"] == d["sub_kind"]]
        needle = (d.get("search") or "").strip().lower()
        if needle:
            lst = [q for q in lst if needle in (q["text"] + " " + " ".join(o["text"] for o in q["options"])).lower()]
        if d.get("hide_used"):
            lst = [q for q in lst if q["key"] not in used]
        page = lst[d["offset"]: d["offset"] + d["limit"]]
        return Response({"total": len(lst), "items": [{**q, "usedEarlier": q["key"] in used} for q in page]})


class SwapView(QPaperAPIView):
    """Questions of the same chapter and type as one slot's question."""

    @extend_schema(request=SwapRequestSerializer, responses=QuestionPageSerializer)
    def post(self, request: Request) -> Response:
        s = SwapRequestSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        d = s.validated_data
        p = get_object_or_404(_owned(Paper.objects.all(), request), pk=d["paper_id"])
        section = _section_of(p, d["section_id"])
        try:
            cur = services.lookup(d["key"])
            if not section or not cur:
                return _bad(ValueError("Nothing to swap."))
            in_paper = set(d.get("in_paper") or [])
            used = services.used_keys(p.pk)
            lst = [q for q in services.chapter_questions(cur["bank"], cur["chapter"])
                   if q["key"] != cur["key"] and q["key"] not in in_paper and fits_section(q, section) and q["subKind"] == cur["subKind"]]
        except (LookupError, OSError) as e:
            return _bank_down(e)
        lst.sort(key=lambda q: q["key"] in used)
        return Response({"total": len(lst), "items": [{**q, "usedEarlier": q["key"] in used} for q in lst[:40]]})


class BankImageView(QPaperAPIView):
    """A picture from inside a bank question (read on demand; cached for a long time by the browser and CDN)."""

    @extend_schema(responses={(200, "image/*"): bytes})
    def get(self, request: Request, bank: str, qid: str, field: str, n: int) -> HttpResponse:
        try:
            got = banks.bank_image(bank, qid, field, n)
        except (LookupError, OSError) as e:
            log.warning("bank image error: %s", e)
            got = None
        if not got:
            raise Http404
        data, mime = got
        resp = HttpResponse(data, content_type=mime)
        resp["Cache-Control"] = "public, max-age=31536000, immutable"
        return resp


class StatusView(QPaperAPIView):
    @extend_schema(responses=inline_serializer("QPaperStatus", {"banks": serializers.ListField(child=serializers.CharField()), "grand": serializers.BooleanField(),
                                                            "ocr": serializers.BooleanField()}))
    def get(self, request: Request) -> Response:
        return Response({"banks": banks.configured_banks(), "grand": "QBP_CONTROL" in banks.bank_urls(), "ocr": ocr.configured()})


# ------------------------------------------------------------------ the college's own questions (typed or scanned)
def _own_qs(request):
    """Own questions the user may see. QPAPER_OWNER_ONLY=True limits each user to the questions they made."""
    qs = OwnQuestion.objects.all()
    if getattr(settings, "QPAPER_OWNER_ONLY", False) and request.user.is_authenticated:
        qs = qs.filter(created_by=request.user)
    return qs


class OwnQuestionListView(QPaperAPIView):
    @extend_schema(parameters=[OpenApiParameter(n, str, required=False) for n in ("subject", "chapter", "source", "search")],
                   responses=OwnQuestionSerializer(many=True))
    def get(self, request: Request) -> Response:
        qs = _own_qs(request)
        qp = request.query_params
        if qp.get("subject"):
            qs = qs.filter(subject=qp["subject"])
        if qp.get("chapter"):
            qs = qs.filter(chapter=qp["chapter"])
        if qp.get("source"):
            qs = qs.filter(source=qp["source"])
        if qp.get("search"):
            qs = qs.filter(text__icontains=qp["search"])
        return Response(OwnQuestionSerializer(qs[:500], many=True).data)

    @extend_schema(request=OwnQuestionSerializer, responses={201: OwnQuestionSerializer})
    def post(self, request: Request) -> Response:
        s = OwnQuestionSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        o = s.save(created_by=request.user if request.user.is_authenticated else None)
        return Response(OwnQuestionSerializer(o).data, status=status.HTTP_201_CREATED)


class OwnQuestionDetailView(QPaperAPIView):
    @extend_schema(responses=OwnQuestionSerializer)
    def get(self, request: Request, pk) -> Response:
        return Response(OwnQuestionSerializer(get_object_or_404(_own_qs(request), pk=pk)).data)

    @extend_schema(request=OwnQuestionSerializer, responses=OwnQuestionSerializer)
    def patch(self, request: Request, pk) -> Response:
        o = get_object_or_404(_own_qs(request), pk=pk)
        s = OwnQuestionSerializer(o, data=request.data, partial=True)
        s.is_valid(raise_exception=True)
        s.save()
        return Response(OwnQuestionSerializer(o).data)

    @extend_schema(responses={204: None})
    def delete(self, request: Request, pk) -> Response:
        # papers keep printing it: a paper uses its own copy (QuestionSnapshot) of every question
        get_object_or_404(_own_qs(request), pk=pk).delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


def _data_url_bytes(data_url: str) -> bytes:
    m = re.match(r"^data:image/[a-z+.-]+;base64,(.+)$", data_url or "", re.S)
    if not m:
        raise ValueError("Send the crop as a PNG or JPEG data URL.")
    try:
        return base64.b64decode(m.group(1))
    except (binascii.Error, ValueError):
        raise ValueError("The crop could not be read.") from None


class OcrReadView(QPaperAPIView):
    """Read a crop of a scanned paper: text with maths, drawings cut out and stored, options split off."""

    @extend_schema(request=OcrRequestSerializer, responses=OcrResultSerializer)
    def post(self, request: Request) -> Response:
        s = OcrRequestSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            data = _data_url_bytes(s.validated_data["image"])
            if len(data) > 15 * 1024 * 1024:
                return _bad(ValueError("The crop is larger than 15 MB. Crop a smaller part."))
            return Response(ocr.read(data, s.validated_data["mode"]))
        except ValueError as e:
            return _bad(e)
        except ocr.OcrError as e:
            return Response({"detail": str(e)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


class ImageUploadView(QPaperAPIView):
    """Store a picture (a cropped diagram) for a question; returns its URL."""

    @extend_schema(request=ImageUploadSerializer, responses={201: inline_serializer("QPaperImageUrl", {"url": serializers.CharField()})})
    def post(self, request: Request) -> Response:
        s = ImageUploadSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        try:
            return Response({"url": own.save_data_url(s.validated_data["image"])}, status=status.HTTP_201_CREATED)
        except own.ImageError as e:
            return _bad(e)


# ------------------------------------------------------------------ grand tests (read-only)
class GrandListView(QPaperAPIView):
    @extend_schema(responses=GrandPaperSerializer(many=True))
    def get(self, request: Request) -> Response:
        try:
            return Response([{k: v for k, v in g.items() if k != "questions"} for g in banks.grand_papers()])
        except (LookupError, OSError) as e:
            return _bank_down(e)


class GrandDetailView(QPaperAPIView):
    @extend_schema(responses=GrandPaperSerializer)
    def get(self, request: Request, n: int) -> Response:
        try:
            g = next((x for x in banks.grand_papers() if x["n"] == n), None)
        except (LookupError, OSError) as e:
            return _bank_down(e)
        if not g:
            raise Http404
        return Response(g)


# ------------------------------------------------------------------ PDFs (made by the Celery worker)
class PdfCreateView(QPaperAPIView):
    @extend_schema(request=PdfRequestSerializer, responses={202: PdfJobSerializer})
    def post(self, request: Request, pk) -> Response:
        from .tasks import make_pdf

        p = get_object_or_404(_owned(Paper.objects.all(), request), pk=pk)
        s = PdfRequestSerializer(data=request.data)
        s.is_valid(raise_exception=True)
        job = PdfJob.objects.create(paper=p, view=s.validated_data["view"])
        transaction.on_commit(lambda: make_pdf.delay(str(job.pk)))
        return Response(PdfJobSerializer(job).data, status=status.HTTP_202_ACCEPTED)


class PdfJobView(QPaperAPIView):
    @extend_schema(responses=PdfJobSerializer)
    def get(self, request: Request, pk) -> Response:
        job = get_object_or_404(PdfJob.objects.filter(paper__in=_owned(Paper.objects.all(), request)), pk=pk)
        return Response(PdfJobSerializer(job).data)
