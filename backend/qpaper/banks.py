"""READ-ONLY access to the college question banks (8 subject banks + the grand test bank).

These databases belong to a live college system: this module only ever runs SELECT. Two guards: every statement
is checked before it is sent (assert_read_only), and every connection is opened read-only (conn.read_only).

Settings (all optional, read from the environment by default):
    QPAPER_BANK_URLS   {"PHY_11": "postgresql://...", ..., "QBP_CONTROL": "postgresql://..."}
                       default: env DB_<KEY>_URL, and DB_QBP_CONTROL_PG for the grand bank
    QPAPER_DB_SSLROOTCERT  path to the CA certificate -> sslmode=verify-full (certificate checked)
    QPAPER_DB_SSLMODE      default "require" (encrypted) when no CA certificate is given
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import re
import threading
from typing import Any

from django.conf import settings
from django.core.cache import cache
from django.urls import reverse

from .engine.patterns import load_pattern
from .engine.question import extract_images, normalize_row

log = logging.getLogger(__name__)

BANKS = {
    "PHY_11": ("Physics", "11"), "PHY_12": ("Physics", "12"),
    "CHEM_11": ("Chemistry", "11"), "CHEM_12": ("Chemistry", "12"),
    "MATH_11": ("Mathematics", "11"), "MATH_12": ("Mathematics", "12"),
    "BIO_11": ("Biology", "11"), "BIO_12": ("Biology", "12"),
}
GRAND = "GRAND"
CACHE_SECONDS = 30 * 60
IMAGE_FIELDS = {"question", "solution_text", "opt_a", "opt_b", "opt_c", "opt_d", "assertion", "reason", "statement1", "statement2"}

# ------------------------------------------------------------------ read-only guard
_WRITE_WORDS = re.compile(r"\b(insert|update|delete|merge|alter|drop|create|truncate|grant|revoke|comment|copy|vacuum|reindex|lock|call|do|set\s+role|refresh)\b", re.I)


class ReadOnlyViolation(Exception):
    pass


def assert_read_only(sql: str) -> bool:
    """Raises unless sql is a single SELECT (or WITH ... SELECT) statement."""
    s = str(sql).strip().rstrip(";").strip()
    if not re.match(r"^(select|with)\b", s, re.I):
        raise ReadOnlyViolation("Refused: only SELECT is allowed on the question banks.")
    if ";" in s:
        raise ReadOnlyViolation("Refused: one statement at a time.")
    if _WRITE_WORDS.search(re.sub(r"'[^']*'", "''", s)):
        raise ReadOnlyViolation("Refused: the question banks are read-only.")
    return True


# ------------------------------------------------------------------ connections
def bank_urls() -> dict[str, str]:
    urls = getattr(settings, "QPAPER_BANK_URLS", None)
    if urls:
        return {k: v for k, v in urls.items() if v}
    out = {k: os.environ.get(f"DB_{k}_URL", "") for k in BANKS}
    out["QBP_CONTROL"] = os.environ.get("DB_QBP_CONTROL_PG", "")
    return {k: v for k, v in out.items() if v}


def _ssl_kwargs() -> dict[str, str]:
    ca = getattr(settings, "QPAPER_DB_SSLROOTCERT", "") or os.environ.get("QPAPER_DB_SSLROOTCERT", "")
    if ca:
        return {"sslmode": "verify-full", "sslrootcert": ca}
    return {"sslmode": getattr(settings, "QPAPER_DB_SSLMODE", "") or os.environ.get("QPAPER_DB_SSLMODE", "require")}


_pools: dict[str, Any] = {}
_lock = threading.Lock()
_driver: str | None = None


def driver() -> str:
    """'psycopg' (the ERP's driver) when it loads; otherwise 'pg8000', a pure-Python driver with no compiled files
    (for machines where the psycopg binary cannot be loaded, e.g. blocked by an application-control policy)."""
    global _driver
    if _driver is None:
        try:
            import psycopg  # noqa: F401  (raises ImportError when no libpq wrapper can be loaded)
            from psycopg_pool import ConnectionPool  # noqa: F401
            _driver = "psycopg"
        except ImportError:
            _driver = "pg8000"
            log.info("qpaper: psycopg is not available here; using pg8000 for the question banks")
    return _driver


def _url(name: str) -> str:
    url = bank_urls().get(name)
    if not url:
        raise LookupError(f"Question bank {name} is not configured.")
    return url


# --- psycopg (pooled)
def _psycopg_pool(name: str):
    from psycopg_pool import ConnectionPool

    def configure(conn):
        conn.read_only = True
        conn.autocommit = False

    return ConnectionPool(_url(name), min_size=0, max_size=3, kwargs={**_ssl_kwargs(), "connect_timeout": 20},
                          configure=configure, open=True, timeout=30)


def _psycopg_query(name: str, sql: str, params) -> list[dict]:
    from psycopg.rows import dict_row

    with _lock:
        pool = _pools.get(name) or _pools.setdefault(name, _psycopg_pool(name))
    with pool.connection() as conn:
        with conn.cursor(row_factory=dict_row) as cur:
            cur.execute(sql, params)
            rows = cur.fetchall()
        conn.rollback()  # nothing to keep: end the read-only transaction
    return rows


# --- pg8000 (a small pool of read-only connections)
class _Pg8000Pool:
    def __init__(self, url: str, size: int = 3):
        import ssl
        from urllib.parse import unquote, urlparse

        u = urlparse(url)
        kw = _ssl_kwargs()
        ctx = ssl.create_default_context(cafile=kw.get("sslrootcert"))
        if kw["sslmode"] != "verify-full":  # "require": encrypted, certificate not checked
            ctx.check_hostname = False
            ctx.verify_mode = ssl.CERT_NONE
        self._args = {"user": unquote(u.username or ""), "password": unquote(u.password or ""), "host": u.hostname,
                      "port": u.port or 5432, "database": (u.path or "/postgres").lstrip("/"), "ssl_context": ctx, "timeout": 60}
        self._free: list = []
        self._sem = threading.BoundedSemaphore(size)
        self._lock = threading.Lock()

    def _connect(self):
        import pg8000.dbapi

        conn = pg8000.dbapi.connect(**self._args)
        cur = conn.cursor()
        cur.execute("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY")
        conn.commit()
        return conn

    def query(self, sql: str, params) -> list[dict]:
        with self._sem:
            with self._lock:
                conn = self._free.pop() if self._free else None
            try:
                conn = conn or self._connect()
                cur = conn.cursor()
                cur.execute(sql, tuple(params))
                cols = [d[0] for d in cur.description or []]
                rows = [dict(zip(cols, r, strict=True)) for r in cur.fetchall()]
                conn.rollback()
            except Exception:
                if conn is not None:
                    try:
                        conn.close()
                    except Exception:  # the connection is already broken
                        pass
                raise
            with self._lock:
                self._free.append(conn)
            return rows

    def close(self) -> None:
        with self._lock:
            for c in self._free:
                try:
                    c.close()
                except Exception:  # already closed
                    pass
            self._free.clear()


def query(name: str, sql: str, params: tuple | list = ()) -> list[dict]:
    """Run one SELECT on a bank (read-only) and return rows as dicts."""
    assert_read_only(sql)
    if driver() == "psycopg":
        return _psycopg_query(name, sql, params)
    with _lock:
        pool = _pools.get(name) or _pools.setdefault(name, _Pg8000Pool(_url(name)))
    return pool.query(sql, params)


def close_pools() -> None:
    with _lock:
        for p in _pools.values():
            p.close()
        _pools.clear()


def configured_banks() -> list[str]:
    urls = bank_urls()
    return [k for k in BANKS if k in urls]


# ------------------------------------------------------------------ subjects -> banks
def banks_for(subject: str) -> tuple[list[str], set[str] | None]:
    """Subject of a paper -> bank keys and (for Botany/Zoology) the chapters that belong to it."""
    s = subject.lower()
    stem = ("PHY" if s.startswith("phys") else "CHEM" if s.startswith("chem") else "MATH" if s.startswith("math")
            else "BIO" if s[:3] in ("bio", "bot", "zoo") else None)
    if not stem:
        return [], None
    split = load_pattern("biology-split")
    only = set(split["Botany"]) if s.startswith("bot") else set(split["Zoology"]) if s.startswith("zoo") else None
    return [f"{stem}_11", f"{stem}_12"], only


# ------------------------------------------------------------------ pictures
def _image_ref(bank: str, qid: str):
    def save(src: str, field: str, n: int) -> str:
        if not src.startswith("data:"):
            return src  # http(s) pictures stay where they are
        return reverse("qpaper:bank-image", kwargs={"bank": bank, "qid": qid, "field": field, "n": n})
    return save


def bank_image(bank: str, qid: str, field: str, n: int) -> tuple[bytes, str] | None:
    """Bytes and type of picture n in a bank row's field (read on demand, cached)."""
    if field not in IMAGE_FIELDS and not re.fullmatch(r"column_[ab]\.\d+", field):
        return None
    key = f"qpaper:img:{bank}:{qid}:{field}:{n}"
    hit = cache.get(key)
    if hit:
        return hit
    rows = grand_rows() if bank == GRAND else None
    if rows is not None:
        row = next((r for r in rows if str(r.get("id")) == qid), None)
    else:
        if bank not in BANKS:
            return None
        col = field.split(".")[0]
        got = query(bank, f"SELECT {col} FROM public.questions WHERE id::text = %s", (qid,))  # col is whitelisted above
        row = got[0] if got else None
    if not row:
        return None
    value = row.get(field.split(".")[0])
    if "." in field:
        items = value if isinstance(value, list) else []
        i = int(field.split(".")[1])
        value = items[i] if i < len(items) else ""
    _, images = extract_images(value)
    if n >= len(images) or not images[n].startswith("data:"):
        return None
    src = images[n]
    comma = src.find(",")
    mime = src[5:comma].split(";")[0] or "image/png"
    out = (base64.b64decode(src[comma + 1:]), mime)
    cache.set(key, out, 24 * 3600)
    return out


# ------------------------------------------------------------------ chapters and questions
def _cache_key(*parts: str) -> str:
    return "qpaper:" + hashlib.sha1("|".join(parts).encode()).hexdigest()


def chapters_for(subject: str) -> list[dict]:
    """[{bank, klass, chapter, count, topics: [{topic, count}]}] for a subject."""
    keys, only = banks_for(subject)
    out: list[dict] = []
    for bank in keys:
        if bank not in bank_urls():
            continue
        ck = _cache_key("chapters", bank)
        rows = cache.get(ck)
        if rows is None:
            rows = query(bank, "SELECT chapter, topic, count(*)::int AS n FROM public.questions GROUP BY chapter, topic ORDER BY chapter, topic")
            cache.set(ck, rows, CACHE_SECONDS)
        by_ch: dict[str, dict] = {}
        for r in rows:
            ch = (r["chapter"] or "").strip()
            if not ch or (only is not None and ch not in only):
                continue
            c = by_ch.setdefault(ch, {"bank": bank, "klass": BANKS[bank][1], "chapter": ch, "count": 0, "topics": []})
            c["count"] += r["n"]
            if r["topic"]:
                c["topics"].append({"topic": r["topic"].strip(), "count": r["n"]})
        out.extend(by_ch.values())
    return out


def _normalize(row: dict, bank: str) -> dict:
    subject, klass = BANKS.get(bank, ("", ""))
    return normalize_row(row, bank, _image_ref(bank, str(row.get("id"))), subject, klass)


def chapter_questions(bank: str, chapter: str) -> list[dict]:
    """All questions of one chapter of one bank, normalised (cached)."""
    if bank not in BANKS:
        raise LookupError(f"Unknown bank {bank}")
    ck = _cache_key("q", bank, chapter)
    qs = cache.get(ck)
    if qs is None:
        rows = query(bank, "SELECT * FROM public.questions WHERE btrim(chapter) = %s ORDER BY created_at, id", (chapter,))
        qs = [_normalize(r, bank) for r in rows]
        cache.set(ck, qs, CACHE_SECONDS)
    return qs


def question_by_key(key: str) -> dict | None:
    """One question by key (bank:id), from the bank (snapshots are looked up by the caller)."""
    bank, _, qid = key.partition(":")
    if bank == GRAND:
        return next((q for q in grand_questions() if q["key"] == key), None)
    if bank not in BANKS:
        return None
    rows = query(bank, "SELECT * FROM public.questions WHERE id::text = %s", (qid,))
    return _normalize(rows[0], bank) if rows else None


# ------------------------------------------------------------------ grand test bank
def grand_rows() -> list[dict]:
    ck = _cache_key("grand-rows")
    rows = cache.get(ck)
    if rows is None:
        if "QBP_CONTROL" not in bank_urls():
            return []
        rows = query("QBP_CONTROL", "SELECT * FROM public.questions ORDER BY created_at, id")
        rows = json.loads(json.dumps(rows, default=str))  # dates -> strings, so the rows cache cleanly
        cache.set(ck, rows, CACHE_SECONDS)
    return rows


def grand_questions() -> list[dict]:
    return [normalize_row(r, GRAND, _image_ref(GRAND, str(r.get("id")))) for r in grand_rows()]


def grand_papers() -> list[dict]:
    """One grand test paper per `source`, numbered in the order they were added."""
    by_source: dict[str, list[dict]] = {}
    for q in grand_questions():
        by_source.setdefault(q["source"] or "(no source)", []).append(q)
    return [{"n": i + 1, "title": f"Grand Test Paper {i + 1}", "source": src, "count": len(qs),
             "subjects": sorted({q["subject"] for q in qs}), "questions": qs} for i, (src, qs) in enumerate(by_source.items())]
