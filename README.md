# Question papers module for SIR MV Campus ERP

Make a complete, correctly marked NEET, JEE Main, JEE Advanced (any year 2014-2024, Paper 1 or 2, or Custom)
or assignment paper in a few minutes, from the college's question banks.

Each subject of a paper is filled three ways:

- **Auto fetch**: every empty slot filled from the ticked chapters (difficulty and question-type split).
- **Manual fetch**: browse the ticked chapters and add questions one by one.
- **Write or scan new**: type a question, or press **Scan / crop** beside a field to crop it from a scanned paper (PDF or
  image). The crop is read online (Mathpix, the reader the college's OCR app uses): text and maths come back as `$…$`,
  drawings are cut out as pictures, and "Question & Options" splits the four options. The question is saved to this
  app's database (**Question bank** tab, table `qpaper_ownquestion`) and put in the paper. Saved questions show up in
  every paper of that subject under "Your own questions", for auto and manual fetch too.

Built on the ERP's stack (SIR MV Campus ERP Final Tech Stack, Dec 2026):

| Layer | Here |
| --- | --- |
| Backend | Django 5.2 + Django REST Framework app **`backend/qpaper/`**, OpenAPI schema by drf-spectacular |
| Frontend | React 18 + TypeScript (Vite) module **`frontend/src/features/qpaper/`**, typed from the OpenAPI schema |
| Background jobs | Celery task `qpaper.make_pdf` (PDFs), Redis broker |
| Database | the ERP database (Supabase Postgres) through Django migrations; the question banks are read-only |
| Files and images | Django `default_storage` (Cloudflare R2 in the ERP) |
| Grading engine | Python (`qpaper/engine/score.py`) |

## Adding it to the main project

### Backend (Django)

1. Copy `backend/qpaper/` into the Django project.
2. Requirements (most are already in the ERP): `djangorestframework`, `drf-spectacular`, `psycopg[binary]`, `psycopg-pool`,
   `celery`, `playwright`, `Pillow` (see `backend/requirements.txt`). On the Celery worker run `playwright install --with-deps chromium`
   once, or set `QPAPER_CHROME_PATH` to an installed Chrome.
3. `settings.py`:
   ```python
   INSTALLED_APPS += ["qpaper"]
   from qpaper.choices import QPAPER_ENUM_NAME_OVERRIDES
   SPECTACULAR_SETTINGS["ENUM_NAME_OVERRIDES"] = {**SPECTACULAR_SETTINGS.get("ENUM_NAME_OVERRIDES", {}), **QPAPER_ENUM_NAME_OVERRIDES}
   QPAPER_FRONTEND_URL = "https://<erp web app>"          # the PDF worker opens the print screen here
   QPAPER_PRINT_PATH = "/question-papers/print/{id}"      # where the React route is mounted
   QPAPER_DB_SSLROOTCERT = "<path to Supabase CA cert>"   # checks the banks' TLS certificate (verify-full)
   # optional: QPAPER_PERMISSION_CLASSES = ["..."]  (default: REST_FRAMEWORK DEFAULT_PERMISSION_CLASSES)
   # optional: QPAPER_OWNER_ONLY = True             (each user sees only the papers and questions they made)
   QPAPER_MATHPIX_APP_ID = os.environ["MATHPIX_APP_ID"]    # Scan / crop reader (or set the env vars; never commit the key)
   QPAPER_MATHPIX_APP_KEY = os.environ["MATHPIX_APP_KEY"]
   DATA_UPLOAD_MAX_MEMORY_SIZE = 20 * 1024 * 1024       # scanned crops arrive as data URLs (Django's default is 2.5 MB)
   ```
   Without the Mathpix key everything works except **Convert** in the crop window (it says scanning is not set up);
   **Question Image** (the crop saved as a picture) and typing still work.
   The bank links are read from the environment: `DB_PHY_11_URL`, `DB_PHY_12_URL`, `DB_CHEM_11_URL`, `DB_CHEM_12_URL`,
   `DB_MATH_11_URL`, `DB_MATH_12_URL`, `DB_BIO_11_URL`, `DB_BIO_12_URL`, `DB_QBP_CONTROL_PG` (or set `QPAPER_BANK_URLS`).
4. `urls.py`: `path("api/qpaper/", include("qpaper.urls"))`
5. `python manage.py migrate qpaper` (4 tables: `qpaper_paper`, `qpaper_questionsnapshot`, `qpaper_pdfjob`, `qpaper_ownquestion`).
6. The Celery worker finds `qpaper.tasks` through `autodiscover_tasks()`.

### Frontend (React + TypeScript)

1. Copy `frontend/src/features/qpaper/` into the web app's `src/features/`.
2. `npm install katex cropperjs@1.6.2 pdfjs-dist@4.10.38` (React, React DOM and React Router 6.4+ are already there).
   The crop window, Cropper.js and pdf.js load only when a teacher first opens them.
3. Add the route and, once at start-up, the API address:
   ```tsx
   import { QPaperRoutes, configureQPaper } from "@/features/qpaper";
   configureQPaper({ apiUrl: import.meta.env.VITE_API_URL, basePath: "/question-papers" });
   <Route path="/question-papers/*" element={<QPaperRoutes />} />
   ```
   Requests send cookies (`credentials: "include"`) and Django's `X-CSRFToken`; `configureQPaper({ headers })` can add
   any other header the ERP's login needs.
4. The module's TypeScript types come from the API schema: after changing the API run
   `python manage.py spectacular --format openapi-json --file openapi.json` and `npm run gen:api`.

Styles: everything is scoped under `.qp`, and every class and CSS variable starts with `qp-`, so the module cannot
change the ERP's look and the ERP's global styles cannot break the module (checked by the click-through test).
Theme: SIR MV maroon, red and gold (Poppins headings, Inter text), green for chosen questions.

## Running it on its own (development)

```
cd backend
py -3.11 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
copy .env.example .env          # fill in the bank links
.venv\Scripts\python manage.py migrate
.venv\Scripts\python manage.py runserver 127.0.0.1:8000

cd frontend
npm install
npm run dev                     # http://localhost:5173 (forwards /api and /media to Django)
```

Without `REDIS_URL` the cache is in memory and PDF jobs run inside the web process.

## Checks (all must pass before integrating)

```
cd backend
.venv\Scripts\python manage.py test qpaper          # 77 tests, separate test database, banks and the scan reader replaced by fakes
.venv\Scripts\python -m ruff check .
.venv\Scripts\python manage.py makemigrations --check --dry-run
.venv\Scripts\python manage.py spectacular --validate --fail-on-warn --format openapi-json --file ../frontend/openapi.json

cd frontend
npm run check        # generate types, typecheck (strict), lint (0 warnings), unit tests, build
npm run e2e          # full click-through in Chrome on its own servers and throw-away database (real banks, read-only)
```

## Patterns

`qpaper/patterns/jee-advanced.json`: one entry per year and paper with sections, question types, counts and the
marking scheme (full / partial / zero / negative). A new year is added as data. Year papers are locked: the
sections, question types, counts and marks cannot be changed (the server refuses any change; only Custom is editable). Checked on 2026-12-13 against the
section boxes of the official papers (jeeadv.ac.in) and the question counts on ExamSide. **2014 is marked
unverified**: the official 2014 file prints no marking scheme; the app shows this.
`neet.json` (NEET UG 2026 bulletin) and `jee-main.json` (JEE Main 2027 bulletin). The Botany/Zoology split of
Biology (`biology-split.json`) is an editable default: the bulletin gives Biology as one block of 90 questions.

## The question banks are read-only

The banks belong to the college system in use. `qpaper/banks.py` only runs SELECT: each statement is checked first
and every connection is opened read-only. It uses psycopg (pooled) and falls back to the pure-Python pg8000 driver where
the psycopg binary cannot load. Pictures inside bank text (`{{IMG::...}}`) are taken out in one linear pass
and served on demand; when a question is saved into a paper its pictures are copied to file storage (R2).

What the banks hold (checked 2026-12-13): almost all single correct, numerical, assertion-reason, statement-based and
matching-list questions; very few one-or-more-correct; **no paragraph or matrix-match questions**, so those JEE
Advanced slots cannot be filled from the banks today (the app says so). The grand test bank held one source
("JEE Main", 75 questions).
