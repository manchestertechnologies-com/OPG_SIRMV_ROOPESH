// Full click-through in a real browser (system Chrome/Edge) against the real question banks (read-only).
// Starts its OWN Django (port 8001, throw-away database data/e2e.sqlite3) and its own Vite (port 5174), so it never
// touches the real database or your papers.   Run:  npm run e2e
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const FRONT = fileURLToPath(new URL("..", import.meta.url));
const BACK = join(FRONT, "..", "backend");
const PY = join(BACK, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const DB = join(BACK, "data", "e2e.sqlite3");
const API = "http://127.0.0.1:8001";
const WEB = "http://localhost:5174";
const T = 300_000;
const CHROME = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => existsSync(p));

const env = { ...process.env, DATABASE_URL: "sqlite:///data/e2e.sqlite3", QPAPER_FRONTEND_URL: WEB, CORS_ALLOWED_ORIGINS: WEB, DJANGO_DEBUG: "1" };
let django, vite, browser, page;

async function waitFor(url) {
  for (let i = 0; i < 120; i++) {
    try { const r = await fetch(url); if (r.status < 500) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`${url} did not start`);
}

before(async () => {
  rmSync(DB, { force: true });
  const mig = spawnSync(PY, ["manage.py", "migrate", "--noinput"], { cwd: BACK, env, encoding: "utf8" });
  assert.equal(mig.status, 0, mig.stderr);
  django = spawn(PY, ["manage.py", "runserver", "127.0.0.1:8001", "--noreload"], { cwd: BACK, env, stdio: "ignore" });
  vite = spawn(process.execPath, [join(FRONT, "node_modules", "vite", "bin", "vite.js")], { cwd: FRONT, env: { ...env, QPAPER_API_TARGET: API, QPAPER_WEB_PORT: "5174" }, stdio: "ignore" });
  await waitFor(`${API}/api/qpaper/status/`);
  await waitFor(WEB);
  browser = await chromium.launch({ executablePath: CHROME, headless: true });
  page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  page.on("pageerror", (e) => { throw e; });
});
after(async () => {
  await browser?.close();
  django?.kill();
  vite?.kill();
  await new Promise((r) => setTimeout(r, 500));
  rmSync(DB, { force: true });
});

const go = (path) => page.goto(`${WEB}/question-papers${path}`);
const json = async (path, init) => (await fetch(`${API}/api/qpaper${path}`, init)).json();
const waitLayout = () => page.waitForFunction(() => window.__layoutDone === true, null, { timeout: T });

/** Every printed page: nothing past the bottom of a column, nothing wider than its column, no raw codes. */
const checkPages = () => page.evaluate(() => {
  const pages = [...document.querySelectorAll("#qp-pages .qp-page")];
  let wide = 0, deep = 0, raw = 0;
  const details = [];
  pages.forEach((pg, pi) => pg.querySelectorAll(".qp-col").forEach((c) => {
    const cr = c.getBoundingClientRect();
    for (const el of c.querySelectorAll(".katex, img, table, .qp-o")) { const r = el.getBoundingClientRect(); if (r.right > cr.right + 1 || r.left < cr.left - 1) wide++; }
    for (const b of c.children) { const o = b.getBoundingClientRect().bottom - cr.bottom; if (o > 1) { deep++; details.push(`page ${pi + 1}: ${Math.round(o)}px ${b.textContent.slice(0, 50)}`); } }
    raw += (c.innerText.match(/\$\$|\\frac|\\text\{|\[\[img|\{\{IMG|\[QBP_|\*\*/g) || []).length;
  }));
  return { pages: pages.length, wide, deep, raw, details };
});

async function createPaper(exam, { paper, subjects } = {}, name = "E2E paper") {
  await go("/new");
  await page.click(`[data-exam="${exam}"]`);
  if (paper) await page.click(`[data-paper="${paper}"]`);
  if (subjects) { for (const s of subjects) await page.click(`[data-s="${s}"]`); await page.click("[data-next]"); }
  await page.waitForSelector("#qp-d-name", { timeout: T });
  await page.fill("#qp-d-name", name);
  await page.click("#qp-create");
  await page.waitForURL(/\/question-papers\/paper\/[\w-]+$/, { timeout: T });
  return page.url().split("/paper/")[1];
}

async function autofillSubject(id, si) {
  await go(`/paper/${id}/subject/${si}`);
  await page.waitForSelector('[data-testid="chapters"] input', { timeout: T });
  await page.click('[data-testid="ch-all"]');
  await page.click("#qp-autofill");
  await page.waitForSelector('[data-testid="autofill-result"]', { timeout: T });
  const text = await page.textContent('[data-testid="autofill-result"]');
  await page.click("#qp-save");
  await page.waitForURL(new RegExp(`/paper/${id}$`), { timeout: T });
  return text;
}

test("NEET: create, auto-fill all four subjects, 100% complete, print views and PDF match", { timeout: 1_800_000 }, async () => {
  const id = await createPaper("neet", {}, "E2E NEET");
  for (let si = 0; si < 4; si++) assert.match(await autofillSubject(id, si), /45 questions added/, `subject ${si}`);
  const p = await json(`/papers/${id}/`);
  assert.equal(p.percent, 100);
  const keys = Object.values(p.slots).flat();
  assert.equal(new Set(keys).size, 180, "no question twice");
  for (const k of keys) assert.equal(p.questions[k].kind, "single");
  const bot = p.structure.subjects[2].sections[0];
  for (const k of p.slots[bot.id]) assert.notEqual(p.questions[k].chapter, "Human Reproduction", "Botany slots hold Botany chapters");

  await go("/");
  await page.waitForSelector('[data-testid="paper-item"]');
  assert.match(await page.textContent('[data-testid="paper-item"]'), /100% complete/);

  for (const view of ["paper", "answers", "key", "solutions"]) {
    const t0 = Date.now();
    await go(`/print/${id}?view=${view}`);
    await waitLayout();
    const ms = Date.now() - t0;
    const c = await checkPages();
    assert.equal(c.deep, 0, `${view}: content past the bottom: ${c.details.join(" | ")}`);
    assert.equal(c.wide, 0, `${view}: content wider than its column`);
    assert.equal(c.raw, 0, `${view}: raw codes on the page`);
    let job = await json(`/papers/${id}/pdf/`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ view }) });
    for (let i = 0; i < 240 && (job.status === "queued" || job.status === "running"); i++) { await new Promise((r) => setTimeout(r, 1000)); job = await json(`/pdf-jobs/${job.id}/`); }
    assert.equal(job.status, "done", job.error);
    const pdf = Buffer.from(await (await fetch(`${API}${job.file_url}`)).arrayBuffer()).toString("latin1");
    const pdfPages = (pdf.match(/\/Type\s*\/Page[^s]/g) || []).length;
    assert.equal(pdfPages, c.pages, `${view}: PDF ${pdfPages} pages, screen ${c.pages}`);
    assert.equal(job.pages, c.pages);
    console.log(`NEET ${view}: ${c.pages} pages, laid out in ${ms} ms, PDF ${pdfPages} pages`);
  }
});

test("JEE Advanced 2024 Paper 1: slot types enforced; 1 and 2 columns both fit", { timeout: 900_000 }, async () => {
  const id = await createPaper("jee-advanced", { paper: "2024-1" }, "E2E JEE Adv");
  console.log("JEE Adv Physics:", (await autofillSubject(id, 0)).replace(/\s+/g, " "));
  const p = await json(`/papers/${id}/`);
  const secs = p.structure.subjects[0].sections;
  for (const s of secs) for (const k of p.slots[s.id]) if (k) assert.equal(p.questions[k].kind, s.type, `${s.name}`);
  const single = p.slots[secs[0].id].find(Boolean);
  const bad = await fetch(`${API}/api/qpaper/papers/${id}/subjects/0/`, { method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slots: { [secs[2].id]: [single, null, null, null, null, null] } }) });
  assert.equal(bad.status, 400, "a single-correct question cannot go into an integer slot");
  await go(`/print/${id}`);
  await waitLayout();
  const two = await checkPages();
  await page.click('[data-seg="columns"] [data-v="1"]');
  await page.waitForFunction(() => window.__layoutDone === true, null, { timeout: T });
  const one = await checkPages();
  assert.equal(one.deep + one.wide + two.deep + two.wide, 0);
  assert.ok(one.pages >= two.pages);
});

test("Back always goes to the previous step", { timeout: 120_000 }, async () => {
  await go("/new");
  await page.click('[data-exam="jee-advanced"]');
  await page.click('[data-paper="2019-2"]');
  await page.waitForSelector("#qp-d-name");
  await page.click("[data-back]");
  await page.waitForURL(/\/new\/2$/);
  await page.waitForSelector('[data-paper="2019-2"].qp-primary', { timeout: 15_000 }); // choice kept
  await page.click("[data-back]");
  await page.waitForURL(/\/new$/);
  await page.click('[data-exam="jee-advanced"]');
  await page.click('[data-paper="2019-2"]');
  await page.waitForSelector("#qp-d-name");
  await page.goBack();
  await page.waitForURL(/\/new\/2$/);
});

test("Assignment with two subjects, and a custom JEE Advanced pattern", { timeout: 300_000 }, async () => {
  const a = await createPaper("assignment", { subjects: ["Chemistry", "Mathematics"] }, "E2E assignment");
  assert.deepEqual((await json(`/papers/${a}/`)).structure.subjects.map((s) => s.name), ["Chemistry", "Mathematics"]);
  const c = await createPaper("jee-advanced", { paper: "custom" }, "E2E custom");
  assert.equal((await json(`/papers/${c}/`)).structure.subjects.length, 3);
});

test("Grand test papers are listed and open read-only, with no raw codes", { timeout: 300_000 }, async () => {
  await go("/grand");
  await page.waitForSelector('[data-testid="grand-item"], .qp-empty', { timeout: T });
  if (!(await page.$('[data-testid="grand-item"]'))) return;
  assert.match(await page.textContent('[data-testid="grand-item"]'), /Grand Test Paper 1/);
  await page.click('[data-testid="grand-item"] a');
  await page.waitForSelector('[data-testid="grand-questions"] .qp-qcard', { timeout: T });
  const raw = await page.evaluate(() => (document.querySelector('[data-testid="grand-questions"]').innerText.match(/\$\$|\{\{IMG|\[QBP_/g) || []).length);
  assert.equal(raw, 0);
});

test("the module's styles are not changed by the host page's global styles", { timeout: 60_000 }, async () => {
  await go("/");
  await page.waitForSelector(".qp h1");
  const s = await page.evaluate(() => ({ h1: getComputedStyle(document.querySelector(".qp h1")).color, btn: getComputedStyle(document.querySelector(".qp .qp-btn")).fontSize }));
  assert.notEqual(s.h1, "rgb(128, 0, 128)", "host h1 colour leaked in");
  assert.notEqual(s.btn, "18px", "host button size leaked in");
});
