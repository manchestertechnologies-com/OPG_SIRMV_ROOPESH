// Choose the questions of one subject: chapters -> auto-fill or pick by hand; swap, remove, move up/down;
// "Save and go back" saves the subject. Each slot only takes questions of the type its section needs.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, type ChapterRef } from "../api/client";
import type { Chapter, OwnKind, OwnQuestion, Paper, Question, Section, Slots } from "../api/types";
import { useLoad, useUi } from "../components/hooks";
// "Write or scan new" loads the form only when that tab is first opened
const QuestionEditor = lazy(() => import("../components/QuestionEditor").then((m) => ({ default: m.QuestionEditor })));
import { Dialog, Html, Loading } from "../components/ui";
import { paths } from "../lib/paths";
import { cardHTML, DIFF_LABEL, previewHTML, SUBKINDS, TYPE_LABEL } from "../lib/rich";

interface Target { sectionId: string; index: number }

const defaultDifficulty = (n: number) => {
  const easy = Math.round(n * 0.3);
  const hard = Math.round(n * 0.2);
  return { easy, medium: Math.max(0, n - easy - hard), hard };
};
const chKey = (c: { bank: string; chapter: string }) => `${c.bank}|${c.chapter}`;

export default function SubjectPage() {
  const { id = "", si: siRaw = "0" } = useParams();
  const si = Number(siRaw);
  const paper = useLoad(() => api.paper(id), [id]);
  if (!paper.data) return <Loading error={paper.error} />;
  const sub = paper.data.structure.subjects[si];
  if (!sub) return <div className="qp-note qp-bad">No such subject in this paper.</div>;
  return <Editor key={`${id}-${si}`} paper={paper.data} si={si} />;
}

function Editor({ paper, si }: { paper: Paper; si: number }) {
  const ui = useUi();
  const nav = useNavigate();
  const sub = paper.structure.subjects[si]!;
  const qmap = useRef(new Map<string, Question>(Object.entries(paper.questions ?? {})));
  const [draft, setDraft] = useState<Slots>(() => Object.fromEntries(sub.sections.map((s) => [s.id, [...(paper.slots[s.id] ?? Array<null>(s.count).fill(null))]])));
  const saved = useMemo(() => new Set(sub.sections.flatMap((s) => (paper.slots[s.id] ?? []).filter((k): k is string => !!k))), [paper, sub]);
  const [dirty, setDirty] = useState(false);
  const memKey = `qp.ch.${paper.id}.${si}`;
  const [picked, setPicked] = useState<Set<string>>(() => { try { return new Set(JSON.parse(sessionStorage.getItem(memKey) || "[]") as string[]); } catch { return new Set(); } });
  const [tab, setTab] = useState<"auto" | "hand" | "write">("auto");
  const [saving, setSaving] = useState(false);
  const chapters = useLoad(() => api.chapters(sub.name), [sub.name]);

  const firstEmpty = useCallback((slots: Slots, sectionId?: string): Target | null => {
    for (const s of sub.sections) {
      if (sectionId && s.id !== sectionId) continue;
      const i = (slots[s.id] ?? []).indexOf(null);
      if (i >= 0) return { sectionId: s.id, index: i };
    }
    return null;
  }, [sub]);
  const [target, setTarget] = useState<Target>(() => firstEmpty(draft) ?? { sectionId: sub.sections[0]!.id, index: 0 });

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => { try { sessionStorage.setItem(memKey, JSON.stringify([...picked])); } catch { /* ignore */ } }, [picked, memKey]);

  const change = (next: Slots) => { setDraft(next); setDirty(true); };
  const allKeys = () => {
    const s = new Set<string>();
    for (const sec of paper.structure.subjects.flatMap((x) => x.sections)) for (const k of draft[sec.id] ?? paper.slots[sec.id] ?? []) if (k) s.add(k);
    return s;
  };
  const filled = sub.sections.reduce((n, s) => n + (draft[s.id] ?? []).filter(Boolean).length, 0);
  const total = sub.sections.reduce((n, s) => n + s.count, 0);
  const chosen: ChapterRef[] = (chapters.data ?? []).filter((c) => picked.has(chKey(c))).map((c) => ({ bank: c.bank, chapter: c.chapter }));

  const act = (sectionId: string, i: number, what: "up" | "down" | "remove") => {
    const list = [...(draft[sectionId] ?? [])];
    if (what === "remove") list[i] = null;
    else if (what === "up" && i > 0) [list[i - 1], list[i]] = [list[i] ?? null, list[i - 1] ?? null];
    else if (what === "down" && i < list.length - 1) [list[i + 1], list[i]] = [list[i] ?? null, list[i + 1] ?? null];
    change({ ...draft, [sectionId]: list });
  };

  const [swapAt, setSwapAt] = useState<Target | null>(null);

  const saveIt = async () => {
    setSaving(true);
    try {
      await api.saveSubject(paper.id, si, draft);
      setDirty(false);
      ui.toast(`${sub.name} saved.`);
      nav(paths.paper(paper.id));
    } catch (e) { ui.toast((e as Error).message, "bad"); setSaving(false); }
  };
  const cancel = async () => {
    if (dirty && !(await ui.confirm("You have changes that are not saved. Leave without saving?", "Leave", "Stay"))) return;
    nav(paths.paper(paper.id));
  };

  const pct = total ? Math.round((filled * 100) / total) : 0;
  const MODES = [
    { id: "auto", icon: "⚡", title: "Auto fetch", sub: "Fill every empty slot at once" },
    { id: "hand", icon: "✋", title: "Manual fetch", sub: "Pick questions one by one" },
    { id: "write", icon: "✎", title: "Write or scan new", sub: "Type it or crop from a paper" },
  ] as const;
  return (
    <div className="qp-wide qp-sx">
      <div className="qp-sx-head">
        <div className="qp-sx-title">
          <div className="qp-muted qp-small">{paper.name}</div>
          <h1>{sub.name} <span className="qp-muted qp-sx-h1-sub">· choose questions</span></h1>
        </div>
        <div className="qp-sx-progress" aria-label={`${filled} of ${total} chosen`}>
          <div className="qp-row qp-small"><b data-testid="count">{filled} of {total} chosen</b><span className="qp-sp" /><span className="qp-muted">{pct}%</span></div>
          <div className="qp-progress"><i style={{ width: `${pct}%` }} /></div>
        </div>
        <div className="qp-row">
          <button className="qp-btn" onClick={() => void cancel()}>Cancel</button>
          <button className="qp-btn qp-ok qp-big" id="qp-save" disabled={saving} onClick={() => void saveIt()}>{saving ? "Saving…" : "Save and go back"}</button>
        </div>
      </div>

      <div className="qp-sx-grid">
        {/* the paper: one compact grid of numbered slots per section, then only the questions already chosen */}
        <aside className="qp-card qp-sx-paper">
          <h2>Your paper</h2>
          {sub.sections.map((s) => {
            const list = draft[s.id] ?? [];
            const got = list.filter(Boolean).length;
            return (
              <section className="qp-sx-sec" key={s.id}>
                <div className="qp-row qp-sx-sec-h">
                  <b>{s.name}</b><span className="qp-badge qp-blue">{TYPE_LABEL[s.type]}{s.set ? ` · ${s.set.questionType}` : ""}</span>
                  <span className="qp-sp" /><span className={`qp-badge ${got === s.count ? "qp-ok" : ""}`}>{got} / {s.count}</span>
                </div>
                <div className="qp-sx-tiles" role="list" aria-label={`${s.name} slots`}>
                  {list.map((k, i) => {
                    const isTarget = target.sectionId === s.id && target.index === i;
                    return (
                      <button key={i} role="listitem" className={`qp-sx-tile ${k ? "qp-filled" : ""} ${isTarget ? "qp-target" : ""}`}
                        title={k ? `Question ${i + 1}: chosen` : `Question ${i + 1}: empty${isTarget ? " (new questions go here)" : ""}`}
                        onClick={() => {
                          setTarget({ sectionId: s.id, index: i });
                          if (k) document.getElementById(`qp-row-${s.id}-${i}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                        }}>{i + 1}</button>
                    );
                  })}
                </div>
                {got === 0 ? (
                  <p className="qp-muted qp-small qp-sx-none">No questions yet. Add them with the panel on the right.</p>
                ) : (
                  <div className="qp-slot-list">
                    {list.map((k, i) => {
                      if (!k) return null;
                      const q = qmap.current.get(k);
                      const isTarget = target.sectionId === s.id && target.index === i;
                      return (
                        <div key={i} id={`qp-row-${s.id}-${i}`} className={`qp-slot-row qp-filled ${isTarget ? "qp-target" : ""}`} data-testid="slot-row" onClick={() => setTarget({ sectionId: s.id, index: i })}>
                          <span className="qp-n">{i + 1}</span>
                          <div className="qp-q">
                            {q ? <Html className="qp-pv" html={previewHTML(q)} /> : <div className="qp-pv">{k}</div>}
                            <div className="qp-small qp-muted">{q ? `${q.chapter} · ${DIFF_LABEL[q.difficulty]}` : ""}{!saved.has(k) && <> · <span className="qp-badge qp-ok">new</span></>}</div>
                          </div>
                          <div className="qp-acts" onClick={(e) => e.stopPropagation()}>
                            <button className="qp-btn qp-icon qp-sm" title="Swap for another question of the same chapter and type" data-act="swap" onClick={() => setSwapAt({ sectionId: s.id, index: i })}>⇄</button>
                            <button className="qp-btn qp-icon qp-sm" title="Move up" data-act="up" onClick={() => act(s.id, i, "up")}>↑</button>
                            <button className="qp-btn qp-icon qp-sm" title="Move down" data-act="down" onClick={() => act(s.id, i, "down")}>↓</button>
                            <button className="qp-btn qp-icon qp-sm qp-danger" title="Remove" data-act="remove" onClick={() => act(s.id, i, "remove")}>✕</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </aside>

        {/* adding questions: pick a way, then (for auto / manual) the chapters, then the details */}
        <section className="qp-card qp-sx-add">
          <h2>Add questions</h2>
          <div className="qp-sx-modes" role="tablist" aria-label="How to add questions">
            {MODES.map((m) => (
              <button key={m.id} role="tab" aria-selected={tab === m.id} className={tab === m.id ? "qp-on" : ""} data-tab={m.id} onClick={() => setTab(m.id)}>
                <span className="qp-sx-mode-ic" aria-hidden="true">{m.icon}</span><span><b>{m.title}</b><small>{m.sub}</small></span>
              </button>
            ))}
          </div>
          {tab !== "write" && <ChapterPicker chapters={chapters.data} error={chapters.error} picked={picked} setPicked={setPicked} />}
          <div className="qp-sx-body">
            {tab === "auto"
              ? <AutoFill paper={paper} si={si} sections={sub.sections} draft={draft} chosen={chosen}
                  onFilled={(r) => { r.forEach(([k, q]) => qmap.current.set(k, q)); }} change={change} firstEmpty={firstEmpty} setTarget={setTarget} />
              : tab === "hand"
              ? <PickByHand paper={paper} sections={sub.sections} chapters={chapters.data ?? []} picked={picked} chosen={chosen} target={target}
                  setTarget={setTarget} draft={draft} change={change} allKeys={allKeys} qmap={qmap.current} firstEmpty={firstEmpty} />
              : <WriteNew subject={sub.name} sections={sub.sections} target={target} setTarget={setTarget} draft={draft} change={change}
                  firstEmpty={firstEmpty} qmap={qmap.current} onSaved={() => chapters.reload()} />}
          </div>
        </section>
      </div>
      {swapAt && <SwapDialog paper={paper} at={swapAt} keyNow={draft[swapAt.sectionId]?.[swapAt.index] ?? ""} inPaper={[...allKeys()]}
        onClose={() => setSwapAt(null)}
        onPick={(q) => {
          qmap.current.set(q.key, q);
          const list = [...(draft[swapAt.sectionId] ?? [])];
          list[swapAt.index] = q.key;
          change({ ...draft, [swapAt.sectionId]: list });
          ui.toast(`Question ${swapAt.index + 1} swapped.`);
          setSwapAt(null);
        }} />}
    </div>
  );
}

const classLabel = (k: string) => (k === "Own" ? "Your own questions" : `Class ${k}`);

function ChapterPicker({ chapters, error, picked, setPicked }: { chapters: Chapter[] | null; error: string; picked: Set<string>; setPicked: (s: Set<string>) => void }) {
  const [klass, setKlass] = useState("");
  const [find, setFind] = useState("");
  const classes = useMemo(() => [...new Set((chapters ?? []).map((c) => c.klass))].sort(), [chapters]);
  const shown = useMemo(() => (chapters ?? []).filter((c) => (!klass || c.klass === klass) && c.chapter.toLowerCase().includes(find.trim().toLowerCase())), [chapters, klass, find]);
  const byClass = useMemo(() => {
    const m = new Map<string, Chapter[]>();
    for (const c of shown) m.set(c.klass, [...(m.get(c.klass) ?? []), c]);
    return [...m.entries()].sort();
  }, [shown]);
  const toggle = (k: string) => { const n = new Set(picked); if (n.has(k)) n.delete(k); else n.add(k); setPicked(n); };
  const tickedCount = (chapters ?? []).filter((c) => picked.has(chKey(c))).length;
  const tickedQs = (chapters ?? []).filter((c) => picked.has(chKey(c))).reduce((n, c) => n + c.count, 0);
  return (
    <div className="qp-sx-chapters">
      <div className="qp-row">
        <b className="qp-sx-step">Chapters</b>
        <span className={`qp-badge ${tickedCount ? "qp-ok" : "qp-warn"}`}>{tickedCount ? `${tickedCount} ticked · ${tickedQs} questions` : "tick at least one"}</span>
        <span className="qp-sp" />
        <button className="qp-btn qp-sm" data-testid="ch-all" onClick={() => setPicked(new Set([...picked, ...shown.map(chKey)]))}>Tick all{klass || find ? " shown" : ""}</button>
        <button className="qp-btn qp-sm" onClick={() => setPicked(new Set())}>Clear</button>
      </div>
      <div className="qp-row qp-sx-ch-tools">
        <div className="qp-sx-pills" role="tablist" aria-label="Class">
          <button className={!klass ? "qp-on" : ""} onClick={() => setKlass("")}>All</button>
          {classes.map((k) => <button key={k} className={klass === k ? "qp-on" : ""} onClick={() => setKlass(k)}>{classLabel(k)}</button>)}
        </div>
        <input type="search" className="qp-grow" placeholder="Find a chapter" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Find a chapter" />
      </div>
      <div className="qp-chapters qp-sx-ch-list" data-testid="chapters">
        {!chapters ? <span className={error ? "qp-bad-text" : "qp-muted"}>{error || "Loading chapters…"}</span>
          : !chapters.length ? <div className="qp-note">No chapters found for this subject in the question banks.</div>
          : !shown.length ? <span className="qp-muted qp-small">No chapter matches.</span>
          : byClass.map(([k, list]) => (
            <div key={k} className="qp-sx-ch-group">
              <div className="qp-small qp-muted qp-class"><b>{k === "Own" ? "Your own questions (typed or scanned)" : `Class ${k}`}</b></div>
              <div className="qp-sx-ch-cols">
                {list.map((c) => (
                  <label key={chKey(c)} className={picked.has(chKey(c)) ? "qp-on" : ""}>
                    <input type="checkbox" checked={picked.has(chKey(c))} onChange={() => toggle(chKey(c))} />
                    <span className="qp-sx-ch-name">{c.chapter}</span><span className="qp-muted qp-small">{c.count}</span>
                  </label>
                ))}
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}

interface FillProps {
  paper: Paper; si: number; sections: Section[]; draft: Slots; chosen: ChapterRef[];
  onFilled: (pairs: [string, Question][]) => void; change: (s: Slots) => void;
  firstEmpty: (s: Slots, sectionId?: string) => Target | null; setTarget: (t: Target) => void;
}

function AutoFill({ paper, si, sections, draft, chosen, onFilled, change, firstEmpty, setTarget }: FillProps) {
  const ui = useUi();
  const empty = sections.reduce((n, s) => n + (draft[s.id] ?? []).filter((k) => !k).length, 0);
  const singleEmpty = sections.filter((s) => s.type === "single").reduce((n, s) => n + (draft[s.id] ?? []).filter((k) => !k).length, 0);
  const [diff, setDiff] = useState(() => defaultDifficulty(empty));
  const [useTypes, setUseTypes] = useState(false);
  const [types, setTypes] = useState<Record<string, number>>({ mcq: singleEmpty, assertion_reason: 0, statement: 0 });
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ added: number; notes: string[] } | null>(null);
  useEffect(() => { setDiff(defaultDifficulty(empty)); }, [empty]);

  const run = async () => {
    if (!chosen.length) return ui.toast("Tick at least one chapter first.", "bad");
    setBusy(true);
    try {
      const r = await api.autofill(paper.id, { subject_index: si, chapters: chosen, slots: draft, difficulty: diff, ...(useTypes ? { types } : {}), seed: Math.floor(Math.random() * 1e6) });
      onFilled(Object.entries(r.questions));
      const next: Slots = Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, [...v]]));
      for (const f of r.fills) next[f.sectionId]![f.index] = f.key;
      if (r.fills.length) change(next);
      setTarget(firstEmpty(next) ?? { sectionId: sections[0]!.id, index: 0 });
      setResult({ added: r.fills.length, notes: r.shortfalls });
    } catch (e) { ui.toast((e as Error).message, "bad"); }
    setBusy(false);
  };
  const hasSingle = sections.some((s) => s.type === "single");
  return (
    <div className="qp-tabbody">
      <p className="qp-small qp-tight">Fills the <b>{empty} empty</b> slot{empty === 1 ? "" : "s"} with questions of the right type from the ticked chapters, spread over them, never repeating one, and avoiding questions used in your earlier papers.</p>
      <div className="qp-row"><b className="qp-small">How many:</b>
        {(["easy", "medium", "hard"] as const).map((k) => (
          <label className="qp-small" key={k}>{k[0]!.toUpperCase() + k.slice(1)} <input type="number" min={0} value={diff[k]} onChange={(e) => setDiff({ ...diff, [k]: Math.max(0, Number(e.target.value) || 0) })} /></label>
        ))}
      </div>
      {hasSingle && <>
        <label className="qp-small qp-row qp-gap-top"><input type="checkbox" checked={useTypes} onChange={(e) => setUseTypes(e.target.checked)} /> Also choose how many of each question type</label>
        {useTypes && <div className="qp-row">{Object.entries(SUBKINDS).map(([k, l]) => (
          <label className="qp-small" key={k}>{l} <input type="number" min={0} value={types[k] ?? 0} onChange={(e) => setTypes({ ...types, [k]: Math.max(0, Number(e.target.value) || 0) })} /></label>
        ))}</div>}
      </>}
      <div className="qp-foot"><button className="qp-btn qp-primary" id="qp-autofill" disabled={!empty || busy} onClick={() => void run()}>
        {busy ? "Filling…" : `Auto-fill ${empty} empty slot${empty === 1 ? "" : "s"}`}</button></div>
      {result && (
        <div className={`qp-note ${result.notes.length ? "" : "qp-info"}`} data-testid="autofill-result">
          {result.added} question{result.added === 1 ? "" : "s"} added. Press <b>Save and go back</b> to keep them.
          {!!result.notes.length && <ul>{result.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

interface HandProps {
  paper: Paper; sections: Section[]; chapters: Chapter[]; picked: Set<string>; chosen: ChapterRef[]; target: Target;
  setTarget: (t: Target) => void; draft: Slots; change: (s: Slots) => void; allKeys: () => Set<string>;
  qmap: Map<string, Question>; firstEmpty: (s: Slots, sectionId?: string) => Target | null;
}

function PickByHand({ paper, sections, chapters, picked, chosen, target, setTarget, draft, change, allKeys, qmap, firstEmpty }: HandProps) {
  const ui = useUi();
  const [f, setF] = useState({ topic: "", subKind: "", difficulty: "", search: "", hideUsed: false });
  const [items, setItems] = useState<Question[] | null>(null);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState(false);
  const sectionId = target.sectionId;
  const topics = useMemo(() => {
    const m = new Map<string, number>();
    chapters.filter((c) => picked.has(chKey(c))).forEach((c) => c.topics.forEach((t) => m.set(t.topic, (m.get(t.topic) ?? 0) + t.count)));
    return [...m.entries()].sort();
  }, [chapters, picked]);

  const show = async (more: boolean) => {
    if (!chosen.length) return ui.toast("Tick at least one chapter first.", "bad");
    setBusy(true);
    try {
      const r = await api.browse({ paper_id: paper.id, section_id: sectionId, chapters: chosen, topic: f.topic, sub_kind: f.subKind, difficulty: f.difficulty,
        search: f.search, hide_used: f.hideUsed, offset: more ? items?.length ?? 0 : 0, limit: 20 });
      r.items.forEach((q) => qmap.set(q.key, q));
      setItems(more ? [...(items ?? []), ...r.items] : r.items);
      setTotal(r.total);
    } catch (e) { ui.toast((e as Error).message, "bad"); }
    setBusy(false);
  };
  const add = (q: Question) => {
    const t = target.sectionId === sectionId && !draft[sectionId]?.[target.index] ? target : firstEmpty(draft, sectionId);
    if (!t) return ui.toast("This section is full. Remove a question first, or click a filled slot to replace it.", "bad");
    if (allKeys().has(q.key)) return ui.toast("This question is already in the paper.", "bad");
    const list = [...(draft[sectionId] ?? [])];
    list[t.index] = q.key;
    const next = { ...draft, [sectionId]: list };
    change(next);
    setTarget(firstEmpty(next, sectionId) ?? t);
    ui.toast(`Added as question ${t.index + 1}.`);
  };
  const inPaper = allKeys();
  return (
    <div className="qp-tabbody">
      <div className="qp-filters">
        <select aria-label="Section" value={sectionId} onChange={(e) => setTarget(firstEmpty(draft, e.target.value) ?? { sectionId: e.target.value, index: 0 })}>
          {sections.map((s) => <option key={s.id} value={s.id}>{s.name} ({TYPE_LABEL[s.type]})</option>)}
        </select>
        <select aria-label="Concept" value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })}>
          <option value="">All concepts</option>{topics.map(([t, n]) => <option key={t} value={t}>{t} ({n})</option>)}
        </select>
        <select aria-label="Question type" value={f.subKind} onChange={(e) => setF({ ...f, subKind: e.target.value })}>
          <option value="">All types</option>{Object.entries(SUBKINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select aria-label="Difficulty" value={f.difficulty} onChange={(e) => setF({ ...f, difficulty: e.target.value })}>
          <option value="">All levels</option><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option>
        </select>
        <input type="search" placeholder="Search the question text" value={f.search} onChange={(e) => setF({ ...f, search: e.target.value })}
          onKeyDown={(e) => { if (e.key === "Enter") void show(false); }} />
      </div>
      <label className="qp-small qp-row qp-gap-top"><input type="checkbox" checked={f.hideUsed} onChange={(e) => setF({ ...f, hideUsed: e.target.checked })} /> Only questions not used in earlier papers</label>
      <div className="qp-foot"><button className="qp-btn qp-primary" data-testid="hand-go" disabled={busy} onClick={() => void show(false)}>Show questions</button>
        {items && <span className="qp-muted qp-small" data-testid="hand-count">{total} question{total === 1 ? "" : "s"} fit this section</span>}</div>
      <div className="qp-results">
        {items && !items.length && <div className="qp-note">No question of this type matches. Try more chapters or fewer filters.</div>}
        {items?.map((q) => (
          <div className="qp-qcard" key={q.key} data-testid="hand-card">
            <div className="qp-meta"><Badges q={q} /><span className="qp-sp" />
              {inPaper.has(q.key) ? <span className="qp-badge qp-ok">in this paper</span> : <button className="qp-btn qp-sm qp-primary" onClick={() => add(q)}>Add</button>}</div>
            <Html html={cardHTML(q)} />
          </div>
        ))}
        {items && items.length < total && <button className="qp-btn" disabled={busy} onClick={() => void show(true)}>Show more</button>}
      </div>
    </div>
  );
}

/** Which kinds of typed question fit a section's slots. */
const KINDS_FOR: Record<string, OwnKind[]> = { single: ["single"], multi: ["multi"], integer: ["integer"], numerical: ["numerical", "integer"] };

interface WriteProps {
  subject: string; sections: Section[]; target: Target; setTarget: (t: Target) => void; draft: Slots; change: (s: Slots) => void;
  firstEmpty: (s: Slots, sectionId?: string) => Target | null; qmap: Map<string, Question>; onSaved: () => void;
}

function WriteNew({ subject, sections, target, setTarget, draft, change, firstEmpty, qmap, onSaved }: WriteProps) {
  const ui = useUi();
  const [n, setN] = useState(0);
  const section = sections.find((s) => s.id === target.sectionId) ?? sections[0]!;
  const kinds = KINDS_FOR[section.type];
  const save = (o: OwnQuestion) => {
    qmap.set(o.key, o.question);
    const t = !draft[section.id]?.[target.index] ? target : firstEmpty(draft, section.id);
    if (!t) {
      ui.toast("Saved to the question bank. This section is full, so it was not added: remove a question and use Manual fetch.");
    } else {
      const list = [...(draft[section.id] ?? [])];
      list[t.index] = o.key;
      const next = { ...draft, [section.id]: list };
      change(next);
      setTarget(firstEmpty(next, section.id) ?? t);
      ui.toast(`Saved to the question bank and added as question ${t.index + 1}.`);
    }
    setN(n + 1);
    onSaved();
  };
  return (
    <div className="qp-tabbody">
      <div className="qp-row">
        <select aria-label="Section" value={section.id} onChange={(e) => setTarget(firstEmpty(draft, e.target.value) ?? { sectionId: e.target.value, index: 0 })}>
          {sections.map((s) => <option key={s.id} value={s.id}>{s.name} ({TYPE_LABEL[s.type]})</option>)}
        </select>
        <span className="qp-small qp-muted">Goes into question {target.sectionId === section.id ? target.index + 1 : 1} (click a slot on the left to choose another).</span>
      </div>
      {!kinds ? (
        <div className="qp-note">{TYPE_LABEL[section.type]} questions cannot be written here yet. Choose a single-correct, multiple-correct, integer or numerical section.</div>
      ) : (
        <>
          <p className="qp-small qp-muted qp-gap-top">The question is saved to the question bank (so you can use it again) and put in this paper.</p>
          <Suspense fallback={<div className="qp-muted">Loading the form…</div>}>
            <QuestionEditor key={`${n}-${section.id}`} subject={subject} kinds={kinds} submitLabel="Save and add to the paper" onSaved={save} />
          </Suspense>
        </>
      )}
    </div>
  );
}

function Badges({ q }: { q: Question }) {
  return <>
    <span className="qp-badge">{q.chapter}</span>{q.topic && <span className="qp-badge">{q.topic}</span>}
    <span className="qp-badge">{DIFF_LABEL[q.difficulty]}</span>
    {SUBKINDS[q.subKind] && <span className="qp-badge qp-blue">{SUBKINDS[q.subKind]}</span>}
    {q.usedEarlier && <span className="qp-badge qp-warn">used in an earlier paper</span>}
  </>;
}

function SwapDialog({ paper, at, keyNow, inPaper, onClose, onPick }: { paper: Paper; at: Target; keyNow: string; inPaper: string[]; onClose: () => void; onPick: (q: Question) => void }) {
  const { data, error } = useLoad(() => api.swap({ paper_id: paper.id, section_id: at.sectionId, key: keyNow, in_paper: inPaper }), [keyNow]);
  return (
    <Dialog onClose={onClose} wide>
      <h2>Swap question {at.index + 1}</h2>
      <p className="qp-muted">Questions from the same chapter and of the same type. Pick one to put in its place.</p>
      {!data ? <Loading error={error} /> : !data.items.length ? <div className="qp-note">No other question of this type in this chapter.</div>
        : data.items.map((q) => (
          <div className="qp-qcard" key={q.key} data-testid="swap-card">
            <div className="qp-meta"><Badges q={q} /><span className="qp-sp" /><button className="qp-btn qp-sm qp-primary" onClick={() => onPick(q)}>Use this</button></div>
            <Html html={cardHTML(q)} />
          </div>
        ))}
      <div className="qp-foot"><span className="qp-sp" /><button className="qp-btn" onClick={onClose}>Cancel</button></div>
    </Dialog>
  );
}
