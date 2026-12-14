from drf_spectacular.utils import extend_schema_serializer
from rest_framework import serializers

from . import choices
from .models import Paper, PdfJob


@extend_schema_serializer(component_name="QPaperPaperList")
class PaperListSerializer(serializers.ModelSerializer):
    percent = serializers.IntegerField(read_only=True)
    question_count = serializers.IntegerField(read_only=True)
    verified = serializers.SerializerMethodField()

    class Meta:
        model = Paper
        fields = ["id", "name", "exam_label", "date", "klass", "duration_min", "percent", "question_count", "verified", "updated_at"]

    def get_verified(self, obj: Paper) -> bool:
        return obj.structure.get("verified", True) is not False


@extend_schema_serializer(component_name="QPaperPaper")
class PaperSerializer(serializers.ModelSerializer):
    percent = serializers.IntegerField(read_only=True)
    question_count = serializers.IntegerField(read_only=True)
    questions = serializers.SerializerMethodField()

    class Meta:
        model = Paper
        fields = ["id", "name", "exam_label", "date", "duration_min", "klass", "institute", "structure", "slots", "settings",
                  "percent", "question_count", "questions", "created_at", "updated_at"]
        read_only_fields = ["id", "structure", "slots", "percent", "question_count", "questions", "created_at", "updated_at"]

    def get_questions(self, obj: Paper) -> dict:
        return self.context.get("questions", {})


@extend_schema_serializer(component_name="QPaperPaperCreate")
class PaperCreateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=200)
    exam_label = serializers.CharField(max_length=200, required=False, allow_blank=True)
    date = serializers.DateField(required=False, allow_null=True)
    duration_min = serializers.IntegerField(min_value=5, max_value=600, required=False)
    klass = serializers.CharField(max_length=100, required=False, allow_blank=True)
    institute = serializers.CharField(max_length=200, required=False, allow_blank=True)
    structure = serializers.JSONField()

    def validate_name(self, v: str) -> str:
        if not v.strip():
            raise serializers.ValidationError("Give the paper a name.")
        return v.strip()

    def validate_structure(self, st):
        if not isinstance(st, dict) or not st.get("subjects"):
            raise serializers.ValidationError("The paper has no subjects.")
        for sub in st["subjects"]:
            if not sub.get("sections"):
                raise serializers.ValidationError(f"{sub.get('name', 'A subject')} has no sections.")
            for s in sub["sections"]:
                if not isinstance(s.get("count"), int) or not 1 <= s["count"] <= 300:
                    raise serializers.ValidationError(f"{sub.get('name')} {s.get('name')}: number of questions must be 1-300.")
                if "marking" not in s or "type" not in s:
                    raise serializers.ValidationError(f"{sub.get('name')} {s.get('name')}: missing type or marking.")
        return st


@extend_schema_serializer(component_name="QPaperStructureRequest")
class StructureRequestSerializer(serializers.Serializer):
    exam = serializers.ChoiceField(choices=choices.EXAMS)
    paper_id = serializers.CharField(required=False, allow_blank=True, help_text="JEE Advanced year-paper, e.g. 2019-2")
    subjects = serializers.ListField(child=serializers.CharField(), required=False, help_text="Assignment subjects")


@extend_schema_serializer(component_name="QPaperNewSection")
class NewSectionSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=60)
    type = serializers.ChoiceField(choices=choices.SECTION_TYPES)
    count = serializers.IntegerField(min_value=1, max_value=300)


@extend_schema_serializer(component_name="QPaperSubjectSave")
class SubjectSaveSerializer(serializers.Serializer):
    slots = serializers.DictField(child=serializers.ListField(child=serializers.CharField(allow_null=True)))


@extend_schema_serializer(component_name="QPaperChapterRef")
class ChapterRefSerializer(serializers.Serializer):
    bank = serializers.CharField()
    chapter = serializers.CharField()


@extend_schema_serializer(component_name="QPaperAutofillRequest")
class AutofillRequestSerializer(serializers.Serializer):
    subject_index = serializers.IntegerField(min_value=0)
    chapters = ChapterRefSerializer(many=True)
    slots = serializers.DictField(child=serializers.ListField(child=serializers.CharField(allow_null=True)), required=False)
    difficulty = serializers.DictField(child=serializers.IntegerField(min_value=0), required=False)
    types = serializers.DictField(child=serializers.IntegerField(min_value=0), required=False)
    seed = serializers.IntegerField(required=False)

    def validate_chapters(self, v):
        if not v:
            raise serializers.ValidationError("Choose at least one chapter first.")
        return v


@extend_schema_serializer(component_name="QPaperAutofillResponse")
class AutofillResponseSerializer(serializers.Serializer):
    fills = serializers.ListField(child=serializers.DictField())
    shortfalls = serializers.ListField(child=serializers.CharField())
    questions = serializers.DictField(child=serializers.DictField())


@extend_schema_serializer(component_name="QPaperBrowseRequest")
class BrowseRequestSerializer(serializers.Serializer):
    paper_id = serializers.UUIDField()
    section_id = serializers.CharField()
    chapters = ChapterRefSerializer(many=True)
    topic = serializers.CharField(required=False, allow_blank=True)
    difficulty = serializers.ChoiceField(choices=choices.DIFFICULTIES, required=False, allow_blank=True)
    sub_kind = serializers.CharField(required=False, allow_blank=True)
    search = serializers.CharField(required=False, allow_blank=True)
    hide_used = serializers.BooleanField(required=False, default=False)
    offset = serializers.IntegerField(min_value=0, required=False, default=0)
    limit = serializers.IntegerField(min_value=1, max_value=100, required=False, default=30)


@extend_schema_serializer(component_name="QPaperSwapRequest")
class SwapRequestSerializer(serializers.Serializer):
    paper_id = serializers.UUIDField()
    section_id = serializers.CharField()
    key = serializers.CharField()
    in_paper = serializers.ListField(child=serializers.CharField(), required=False)


@extend_schema_serializer(component_name="QPaperQuestionPage")
class QuestionPageSerializer(serializers.Serializer):
    total = serializers.IntegerField()
    items = serializers.ListField(child=serializers.DictField())


@extend_schema_serializer(component_name="QPaperChapter")
class ChapterSerializer(serializers.Serializer):
    bank = serializers.CharField()
    klass = serializers.CharField()
    chapter = serializers.CharField()
    count = serializers.IntegerField()
    topics = serializers.ListField(child=serializers.DictField())


@extend_schema_serializer(component_name="QPaperGrandPaper")
class GrandPaperSerializer(serializers.Serializer):
    n = serializers.IntegerField()
    title = serializers.CharField()
    source = serializers.CharField()
    count = serializers.IntegerField()
    subjects = serializers.ListField(child=serializers.CharField())
    questions = serializers.ListField(child=serializers.DictField(), required=False)


@extend_schema_serializer(component_name="QPaperPdfRequest")
class PdfRequestSerializer(serializers.Serializer):
    view = serializers.ChoiceField(choices=choices.VIEWS, default="paper")


@extend_schema_serializer(component_name="QPaperPdfJob")
class PdfJobSerializer(serializers.ModelSerializer):
    file_url = serializers.SerializerMethodField()

    class Meta:
        model = PdfJob
        fields = ["id", "paper", "view", "status", "pages", "error", "file_url", "created_at"]

    def get_file_url(self, obj: PdfJob) -> str | None:
        return obj.file.url if obj.file else None
