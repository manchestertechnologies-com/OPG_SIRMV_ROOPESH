"""PDF: the React print screen is opened in headless Chrome and printed. The print screen lays out the A4 pages
itself (one .page element per sheet, exactly 210 x 297 mm), so the PDF has exactly the pages shown on screen.

Settings:
    QPAPER_FRONTEND_URL   e.g. "https://erp.example.com" (where the React app runs)
    QPAPER_PRINT_PATH     path of the print screen, default "/question-papers/print/{id}"
    QPAPER_CHROME_PATH    a Chrome/Chromium binary; empty = Playwright's own Chromium ("playwright install chromium")
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from urllib.parse import urlencode

from django.conf import settings

_CANDIDATES = [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
]


def chrome_path() -> str | None:
    p = getattr(settings, "QPAPER_CHROME_PATH", "") or os.environ.get("QPAPER_CHROME_PATH", "")
    if p:
        return p
    return next((c for c in _CANDIDATES if Path(c).exists()), None)


def print_url(paper_id: str, view: str, token: str) -> str:
    base = (getattr(settings, "QPAPER_FRONTEND_URL", "") or os.environ.get("QPAPER_FRONTEND_URL", "http://localhost:5173")).rstrip("/")
    path = getattr(settings, "QPAPER_PRINT_PATH", "/question-papers/print/{id}").format(id=paper_id)
    return f"{base}{path}?{urlencode({'view': view, 'pdf': '1', 'token': token})}"


def render_pdf(url: str, timeout_ms: int = 180_000) -> tuple[bytes, int]:
    """(pdf bytes, number of pages laid out on screen)."""
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        exe = chrome_path()
        browser = pw.chromium.launch(executable_path=exe, headless=True) if exe else pw.chromium.launch(headless=True)
        try:
            page = browser.new_page()
            page.goto(url, wait_until="load")
            page.wait_for_function("window.__layoutDone === true", timeout=timeout_ms)
            pages = page.evaluate("document.querySelectorAll('#qp-pages .qp-page').length")
            pdf = page.pdf(prefer_css_page_size=True, print_background=True)
        finally:
            browser.close()
    printed = count_pdf_pages(pdf)
    if printed != int(pages):
        raise RuntimeError(f"The PDF has {printed} pages but the screen has {pages}; the PDF was not kept.")
    return pdf, int(pages)


def count_pdf_pages(pdf: bytes) -> int:
    """Pages in a PDF printed by Chrome (page objects are not compressed)."""
    return len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", pdf))
