"""Mount in the project's urls.py:  path("api/qpaper/", include("qpaper.urls"))"""

from django.urls import path

from . import views

app_name = "qpaper"

urlpatterns = [
    path("status/", views.StatusView.as_view(), name="status"),
    path("patterns/", views.PatternsView.as_view(), name="patterns"),
    path("structure/", views.StructureView.as_view(), name="structure"),
    path("structure/refresh/", views.RefreshStructureView.as_view(), name="structure-refresh"),
    path("structure/new-section/", views.NewSectionView.as_view(), name="new-section"),
    path("papers/", views.PaperListView.as_view(), name="papers"),
    path("papers/<uuid:pk>/", views.PaperDetailView.as_view(), name="paper"),
    path("papers/<uuid:pk>/subjects/<int:si>/", views.SubjectSaveView.as_view(), name="subject-save"),
    path("papers/<uuid:pk>/autofill/", views.AutofillView.as_view(), name="autofill"),
    path("papers/<uuid:pk>/pdf/", views.PdfCreateView.as_view(), name="pdf-create"),
    path("pdf-jobs/<uuid:pk>/", views.PdfJobView.as_view(), name="pdf-job"),
    path("bank/chapters/", views.ChaptersView.as_view(), name="chapters"),
    path("bank/questions/", views.BrowseView.as_view(), name="browse"),
    path("bank/swap/", views.SwapView.as_view(), name="swap"),
    path("bank-image/<str:bank>/<str:qid>/<str:field>/<int:n>/", views.BankImageView.as_view(), name="bank-image"),
    path("questions/", views.OwnQuestionListView.as_view(), name="own-questions"),
    path("questions/<uuid:pk>/", views.OwnQuestionDetailView.as_view(), name="own-question"),
    path("ocr/read/", views.OcrReadView.as_view(), name="ocr-read"),
    path("images/", views.ImageUploadView.as_view(), name="image-upload"),
    path("grand/", views.GrandListView.as_view(), name="grand"),
    path("grand/<int:n>/", views.GrandDetailView.as_view(), name="grand-detail"),
]
