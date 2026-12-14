"""Background jobs (Celery worker, as in the project's stack)."""

from __future__ import annotations

import logging

from celery import shared_task
from django.core.files.base import ContentFile

log = logging.getLogger(__name__)


@shared_task(name="qpaper.make_pdf", soft_time_limit=300)
def make_pdf(job_id: str) -> str:
    from .models import PdfJob
    from .pdf import print_url, render_pdf
    from .views import make_print_token

    job = PdfJob.objects.select_related("paper").get(pk=job_id)
    job.status = PdfJob.Status.RUNNING
    job.save(update_fields=["status"])
    try:
        pdf, pages = render_pdf(print_url(str(job.paper_id), job.view, make_print_token(job.paper_id)))
        safe = "".join(c for c in job.paper.name if c.isalnum() or c in " -_").strip() or "paper"
        job.file.save(f"{safe} - {job.view}.pdf", ContentFile(pdf), save=False)
        job.pages = pages
        job.status = PdfJob.Status.DONE
    except Exception as e:  # the job records the failure; the teacher sees the message
        log.exception("PDF failed")
        job.status = PdfJob.Status.FAILED
        job.error = str(e)[:2000]
    job.save()
    return job.status
