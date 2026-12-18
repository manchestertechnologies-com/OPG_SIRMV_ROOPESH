"""Development project for the qpaper app. In the Campus ERP the app is added to the main Django project instead:
see README "Adding it to the main project"."""

import os
from pathlib import Path
from urllib.parse import unquote, urlparse

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default)


DEBUG = env("DJANGO_DEBUG", "1") == "1"
SECRET_KEY = env("DJANGO_SECRET_KEY")
if not SECRET_KEY:
    if not DEBUG:
        raise RuntimeError("DJANGO_SECRET_KEY must be set when DJANGO_DEBUG is not 1.")  # no hard-coded fallback in production
    SECRET_KEY = "dev-only-not-secret"
ALLOWED_HOSTS = [h for h in env("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",") if h]

INSTALLED_APPS = [
    "django.contrib.admin", "django.contrib.auth", "django.contrib.contenttypes", "django.contrib.sessions",
    "django.contrib.messages", "django.contrib.staticfiles",
    "corsheaders", "rest_framework", "drf_spectacular",
    "qpaper",
]
MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
ROOT_URLCONF = "config.urls"
TEMPLATES = [{"BACKEND": "django.template.backends.django.DjangoTemplates", "DIRS": [], "APP_DIRS": True,
              "OPTIONS": {"context_processors": ["django.template.context_processors.request", "django.contrib.auth.context_processors.auth",
                                                 "django.contrib.messages.context_processors.messages"]}}]
WSGI_APPLICATION = "config.wsgi.application"


def database_from_url(url: str) -> dict:
    """postgresql://user:pass@host:port/db  or  sqlite:///relative/path.sqlite3"""
    if url.startswith("sqlite"):
        return {"ENGINE": "django.db.backends.sqlite3", "NAME": BASE_DIR / url.split(":///", 1)[1]}
    u = urlparse(url)
    return {"ENGINE": "django.db.backends.postgresql", "NAME": (u.path or "/postgres").lstrip("/"), "USER": unquote(u.username or ""),
            "PASSWORD": unquote(u.password or ""), "HOST": u.hostname, "PORT": u.port or 5432, "CONN_MAX_AGE": 60,
            "OPTIONS": {"sslmode": env("DATABASE_SSLMODE", "require")}}


# This app's own data. In the ERP this is the Supabase Postgres. The local file is never committed (.gitignore).
DATABASES = {"default": database_from_url(env("DATABASE_URL", "sqlite:///data/dev.sqlite3"))}

REDIS_URL = env("REDIS_URL")
CACHES = ({"default": {"BACKEND": "django.core.cache.backends.redis.RedisCache", "LOCATION": REDIS_URL}} if REDIS_URL
          else {"default": {"BACKEND": "django.core.cache.backends.locmem.LocMemCache", "OPTIONS": {"MAX_ENTRIES": 20000}}})

CELERY_BROKER_URL = REDIS_URL or "memory://"
CELERY_TASK_ALWAYS_EAGER = not REDIS_URL          # no Redis locally: jobs run in the web process
CELERY_TASK_EAGER_PROPAGATES = False

REST_FRAMEWORK = {
    "DEFAULT_SCHEMA_CLASS": "drf_spectacular.openapi.AutoSchema",
    # The ERP sets its own authentication; locally anyone may use the API.
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.AllowAny"] if DEBUG else ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_AUTHENTICATION_CLASSES": ["rest_framework.authentication.SessionAuthentication"],
}
from qpaper.choices import QPAPER_ENUM_NAME_OVERRIDES  # noqa: E402

SPECTACULAR_SETTINGS = {"TITLE": "Question papers API", "VERSION": "1.0.0", "COMPONENT_SPLIT_REQUEST": True,
                        "ENUM_NAME_OVERRIDES": QPAPER_ENUM_NAME_OVERRIDES}

CORS_ALLOWED_ORIGINS = [o for o in env("CORS_ALLOWED_ORIGINS", "http://localhost:5173").split(",") if o]   # the frontend only
CORS_ALLOW_CREDENTIALS = True
CSRF_TRUSTED_ORIGINS = CORS_ALLOWED_ORIGINS

STATIC_URL = "static/"
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "data" / "media"   # in the ERP: Cloudflare R2 through STORAGES["default"]
DATA_UPLOAD_MAX_MEMORY_SIZE = 20 * 1024 * 1024   # scanned crops arrive as data URLs (set the same in the ERP)
QPAPER_MATHPIX_APP_ID = env("MATHPIX_APP_ID", "")    # the scan reader (the same service as the college OCR app)
QPAPER_MATHPIX_APP_KEY = env("MATHPIX_APP_KEY", "")

LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = True
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# qpaper settings (see qpaper/banks.py and qpaper/pdf.py)
QPAPER_FRONTEND_URL = env("QPAPER_FRONTEND_URL", "http://localhost:5173")
QPAPER_PRINT_PATH = env("QPAPER_PRINT_PATH", "/question-papers/print/{id}")
QPAPER_DB_SSLROOTCERT = env("QPAPER_DB_SSLROOTCERT")
QPAPER_OWNER_ONLY = env("QPAPER_OWNER_ONLY", "0") == "1"

LOGGING = {"version": 1, "disable_existing_loggers": False, "handlers": {"console": {"class": "logging.StreamHandler"}},
           "loggers": {"qpaper": {"handlers": ["console"], "level": "INFO"}}}
