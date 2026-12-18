"""Read a cropped part of a scanned paper (question, options, solution) with the online reader the college's
OCR app uses (Mathpix v3/text, the same request as examocr/ocr/mathpix.py in the OCR repository).

Only the crop is sent, never the page. The key is read from settings or the environment
(MATHPIX_APP_ID / MATHPIX_APP_KEY) and is never logged or sent to the browser.

Result: text with maths as $...$, each drawing cut out of the crop and stored as a picture, placed in the text as
an [[img:N]] marker (the same marker bank questions use). With mode "question_options" the four options are split
off ((a)-(d), (A)-(D) or (1)-(4)) and each option keeps its own pictures.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import os
import re
import time
import urllib.error
import urllib.request

from django.conf import settings

from . import own

log = logging.getLogger(__name__)
API = "https://api.mathpix.com/v3/text"
FIGURE_TYPES = {"diagram", "chart", "chemistry", "chemical_diagram", "figure", "image"}
MAX_SIDE = 3200
TIMEOUT_S = 20


class OcrError(Exception):
    """The crop could not be read (no key, network, refused key, bad picture). Shown to the teacher as-is."""


def credentials() -> tuple[str, str] | None:
    app_id = getattr(settings, "QPAPER_MATHPIX_APP_ID", "") or os.environ.get("MATHPIX_APP_ID", "")
    app_key = getattr(settings, "QPAPER_MATHPIX_APP_KEY", "") or os.environ.get("MATHPIX_APP_KEY", "")
    return (app_id.strip(), app_key.strip()) if app_id.strip() and app_key.strip() else None


def configured() -> bool:
    return credentials() is not None


# ------------------------------------------------------------------ request
def _prepare(data: bytes):
    """Picture bytes -> (Pillow image in colour for cutting drawings, PNG data URL in grey for the reader, scale)."""
    from PIL import Image, UnidentifiedImageError

    try:
        im = Image.open(io.BytesIO(data))
        im.load()
    except (UnidentifiedImageError, OSError):
        raise OcrError("The crop is not a picture the reader can open.") from None
    if im.mode not in ("RGB", "L"):
        bg = Image.new("RGB", im.size, "white")
        bg.paste(im.convert("RGBA"), mask=im.convert("RGBA").split()[-1])
        im = bg
    scale = 1.0
    grey = im.convert("L")
    if max(grey.size) > MAX_SIDE:
        scale = MAX_SIDE / max(grey.size)
        grey = grey.resize((round(grey.width * scale), round(grey.height * scale)), Image.LANCZOS)
    buf = io.BytesIO()
    grey.save(buf, "PNG", optimize=True)
    return im, "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode(), scale


def _post(body: dict, cred: tuple[str, str]) -> dict:
    req = urllib.request.Request(API, data=json.dumps(body).encode(), method="POST",
                                 headers={"app_id": cred[0], "app_key": cred[1], "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r:  # noqa: S310 (fixed https URL)
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise OcrError("The reader's API key was refused. Check MATHPIX_APP_ID / MATHPIX_APP_KEY.") from None
        if e.code == 429:
            raise OcrError("Too many reads at once. Try again in a moment.") from None
        raise OcrError(f"The reader failed (HTTP {e.code}).") from None
    except (urllib.error.URLError, TimeoutError):
        raise OcrError("The reader could not be reached. Check the internet connection.") from None
    except ValueError:
        raise OcrError("The reader sent an answer that could not be read.") from None


def read(data: bytes, mode: str, _post_fn=None) -> dict:
    """Crop bytes -> {text, question, options, solution, images, seconds}. _post_fn(body) is a test hook."""
    cred = credentials()
    if cred is None and _post_fn is None:
        raise OcrError("Scanning is not set up on this server: add MATHPIX_APP_ID and MATHPIX_APP_KEY to the backend .env.")
    im, src, scale = _prepare(data)
    body = {"src": src, "formats": ["text"], "math_inline_delimiters": ["$", "$"], "math_display_delimiters": ["$$", "$$"],
            "rm_spaces": True, "include_line_data": True, "idiomatic_eqn_arrays": True}
    t0 = time.perf_counter()
    res = (_post_fn or (lambda b: _post(b, cred)))(body)  # type: ignore[arg-type]
    secs = round(time.perf_counter() - t0, 2)
    if res.get("error"):
        info = res.get("error_info") or {}
        raise OcrError("The reader could not read this crop: " + re.sub(r"(?i)mathpix", "reader", str(info.get("message") or res["error"])))
    text, images, loose = _figures(res, im, scale)
    return {**shape(text, images, mode, loose), "seconds": secs}


def _figures(res: dict, im, scale: float) -> tuple[str, list[str], list[int]]:
    """Cut every drawing the reader found out of the (colour) crop, store it, and put [[img:N]] where the reader
    placed it in the text (it marks drawings with an image link). Drawings it did not place are returned as
    `loose`: they belong to the question stem, never to the last option."""
    pics: list[str] = []
    for ln in res.get("line_data") or []:
        if str(ln.get("type") or "").lower() not in FIGURE_TYPES:
            continue
        pts = ln.get("cnt") or []
        if len(pts) < 2:
            continue
        xs, ys = [p[0] / scale for p in pts], [p[1] / scale for p in pts]
        box = (max(0, int(min(xs)) - 2), max(0, int(min(ys)) - 2), min(im.width, int(max(xs)) + 3), min(im.height, int(max(ys)) + 3))
        if box[2] - box[0] < 6 or box[3] - box[1] < 6:
            continue
        buf = io.BytesIO()
        im.crop(box).save(buf, "PNG", optimize=True)
        pics.append(own.save_image_bytes(buf.getvalue(), ".png"))
    text = str(res.get("text") or "")
    n = 0

    def place(_m) -> str:
        nonlocal n
        if n < len(pics):
            n += 1
            return f" [[img:{n - 1}]] "
        return " "
    text = re.sub(r"!\[[^\]]*\]\([^)]*\)", place, text)
    text = re.sub(r"<smiles[^>]*>.*?</smiles>", place, text, flags=re.S | re.I)
    return _tidy(text), pics, list(range(n, len(pics)))


def _tidy(t: str) -> str:
    t = t.replace("\r\n", "\n")
    t = re.sub(r"[ \t]+\n", "\n", t)
    t = re.sub(r"[ \t]{2,}", " ", t)
    return re.sub(r"\n{3,}", "\n\n", t).strip()


# ------------------------------------------------------------------ question / options
_QNUM = re.compile(r"^\s*(?:Q\.?\s*)?\d{1,3}(?:\s*[.)]\s+|\s+(?=[A-Z(]))")
_OPT = re.compile(r"(?:(?<=\s)|^)(?:\(\s*([a-dA-D1-4])\s*\)|([a-dA-D1-4])\s*[.)])\s+")


def split_options(text: str) -> tuple[str, list[str]]:
    """The last run of four markers in order: (a)-(d), (A)-(D) or (1)-(4)."""
    marks = [(m.start(), m.end(), (m.group(1) or m.group(2)).lower()) for m in _OPT.finditer(text)]
    for seq in ("abcd", "1234"):
        chosen = None
        for i, (_, _, lab) in enumerate(marks):
            if lab != seq[0]:
                continue
            run = [marks[i]]
            for m in marks[i + 1:]:
                if len(run) < 4 and m[2] == seq[len(run)]:
                    run.append(m)
            if len(run) == 4:
                chosen = run
        if chosen:
            parts = [text[chosen[j][1]: chosen[j + 1][0] if j < 3 else len(text)].strip() for j in range(4)]
            return text[: chosen[0][0]].strip(), parts
    return text.strip(), []


def _renumber(text: str, images: list[str]) -> tuple[str, list[str]]:
    """Keep only the pictures a piece of text uses, numbered from 0."""
    used: list[str] = []

    def sub(m) -> str:
        i = int(m.group(1))
        if i >= len(images):
            return ""
        used.append(images[i])
        return f"[[img:{len(used) - 1}]]"
    return re.sub(r"\[\[img:(\d+)\]\]", sub, text).strip(), used


def shape(text: str, images: list[str], mode: str, loose: list[int] | None = None) -> dict:
    """loose: pictures the reader did not place in the text; they go with the question (or the whole text)."""
    tail = "".join(f"\n[[img:{i}]]" for i in loose or [])
    # text / images: the whole crop ([[img:N]] point into images); the other fields each number their own pictures
    out = {"text": text + tail, "images": images, "question": "", "questionImages": [], "options": [], "solution": "", "solutionImages": []}
    if mode == "solution":
        out["solution"], out["solutionImages"] = _renumber(text + tail, images)
        return out
    body = _QNUM.sub("", text, count=1)
    if mode == "question_options":
        stem, opts = split_options(body)
        out["question"], out["questionImages"] = _renumber(stem + tail, images)
        out["options"] = [dict(zip(("text", "images"), _renumber(o, images), strict=True)) for o in opts]
        return out
    out["question"], out["questionImages"] = _renumber((body if mode == "question" else text) + tail, images)
    return out
