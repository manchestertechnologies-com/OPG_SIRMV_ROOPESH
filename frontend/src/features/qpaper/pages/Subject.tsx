// Choose the questions of one subject: chapters -> auto-fill or pick by hand; swap, remove, move up/down;
// "Save and go back" saves the subject. Each slot only takes questions of the type its section needs.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, type ChapterRef } from "../api/client";
import type { Chapter, OwnKind, OwnQuestion, Paper, Question, Section, Slots } from "../api/types";
import { useLoad, useUi } from "../components/hooks";
// "Write or scan new" loads the form only when that tab is first opened
const QuestionEditor = lazy(() => import("../components/QuestionEditor").then((m) => ({ default: m.QuestionEditor })));
import { Dialog, Html, Loading, PageHead } from "../components/ui";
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

  return (
    <div className="qp-wide">
      <PageHead title={`${sub.name}: choose questions`} sub={<>{paper.name} · <b data-testid="count">{filled} of {total} chosen</b></>}>
        <button className="qp-btn" onClick={() => void cancel()}>Cancel</button>
        <button className="qp-btn qp-ok qp-big" id="qp-save" disabled={saving} onClick={() => void saveIt()}>{saving ? "Saving…" : "Save and go back"}</button>
      </PageHead>
      <div className="qp-editor">
        <div>
          {sub.sections.map((s) => (
            <div className="qp-card" key={s.id}>
              <h3>{s.name} · {TYPE_LABEL[s.type]}{s.set ? ` (${s.set.questionType})` : ""}</h3>
              <p className="qp-muted qp-small qp-tight">{s.count} questions · only {TYPE_LABEL[s.type]?.toLowerCase()} questions fit here</p>
              <div className="qp-slot-list">
                {(draft[s.id] ?? []).map((k, i) => {
                  const q = k ? qmap.current.get(k) : undefined;
                  const isTarget = target.sectionId === s.id && target.index === i;
                  return (
                    <div key={i} className={`qp-slot-row ${k ? "qp-filled" : ""} ${isTarget ? "qp-target" : ""}`} data-testid="slot-row"
                      onClick={() => setTarget({ sectionId: s.id, index: i })}>
                      <span className="qp-n">{i + 1}</span>
                      <div className="qp-q">
                        {k ? (
                          <>
                            {q ? <Html className="qp-pv" html={previewHTML(q)} /> : <div className="qp-pv">{k}</div>}
                            <div className="qp-small qp-muted">{q ? `${q.chapter} · ${DIFF_LABEL[q.difficulty]}` : ""}{!saved.has(k) && <> · <span className="qp-badge qp-ok">new</span></>}</div>
                          </>
                        ) : <span className="qp-muted">Empty{isTarget ? " · questions you add go here" : ""}</span>}
                      </div>
                      <div className="qp-acts" onClick={(e) => e.stopPropagation()}>
                        {k && <>
                          <button className="qp-btn qp-icon qp-sm" title="Swap for another question of the same chapter and type" data-act="swap" onClick={() => setSwapAt({ sectionId: s.id, index: i })}>⇄</button>
                          <button className="qp-btn qp-icon qp-sm" title="Move up" data-act="up" onClick={() => act(s.id, i, "up")}>↑</button>
                          <button className="qp-btn qp-icon qp-sm" title="Move down" data-act="down" onClick={() => act(s.id, i, "down")}>↓</button>
                          <button className="qp-btn qp-icon qp-sm qp-danger" title="Remove" data-act="remove" onClick={() => act(s.id, i, "remove")}>✕</button>
                        </>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        <div className="qp-sticky">
          <ChapterPicker chapters={chapters.data} error={chapters.error} picked={picked} setPicked={setPicked} />
          <div className="qp-card">
            <div className="qp-row"><h2>2. Fill the slots</h2></div>
            <div className="qp-modes" role="tablist" aria-label="How to fill the slots">
              <button role="tab" aria-selected={tab === "auto"} className={tab === "auto" ? "qp-on" : ""} data-tab="auto" onClick={() => setTab("auto")}>
                <b>⚡ Auto fetch</b><span>Fills every empty slot from the ticked chapters</span></button>
              <button role="tab" aria-selected={tab === "hand"} className={tab === "hand" ? "qp-on" : ""} data-tab="hand" onClick={() => setTab("hand")}>
                <b>✋ Manual fetch</b><span>Pick each question yourself</span></button>
              <button role="tab" aria-selected={tab === "write"} className={tab === "write" ? "qp-on" : ""} data-tab="write" onClick={() => setTab("write")}>
                <b>✎ Write or scan new</b><span>Type a question or crop it from a scanned paper</span></button>
            </div>
            {tab === "auto"
              ? <AutoFill paper={paper} si={si} sections={sub.sections} draft={draft} chosen={chosen}
                  onFilled={(r) => { r.forEach(([k, q]) => qmap.current.set(k, q)); }} change={change} firstEmpty={firstEmpty} setTarget={setTarget} />
              : tab === "hand"
              ? <PickByHand paper={paper} sections={sub.sections} chapters={chapters.data ?? []} picked={picked} chosen={chosen} target={target}
                  setTarget={setTarget} draft={draft} change={change} allKeys={allKeys} qmap={qmap.current} firstEmpty={firstEmpty} />
              : <WriteNew subject={sub.name} sections={sub.sections} target={target} setTarget={setTarget} draft={draft} change={change}
                  firstEmpty={firstEmpty} qmap={qmap.current} onSaved={() => chapters.reload()} />}
          </div>
        </div>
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

function ChapterPicker({ chapters, error, picked, setPicked }: { chapters: Chapter[] | null; error: string; picked: Set<string>; setPicked: (s: Set<string>) => void }) {
  const byClass = useMemo(() => {
    const m = new Map<string, Chapter[]>();
    for (const c of chapters ?? []) m.set(c.klass, [...(m.get(c.klass) ?? []), c]);
    return [...m.entries()].sort();
  }, [chapters]);
  const toggle = (k: string) => { const n = new Set(picked); if (n.has(k)) n.delete(k); else n.add(k); setPicked(n); };
  return (
    <div className="qp-card">
      <div className="qp-row"><h2>1. Chapters</h2><span className="qp-sp" />
        <button className="qp-btn qp-sm" data-testid="ch-all" onClick={() => setPicked(new Set((chapters ?? []).map(chKey)))}>All</button>
        <button className="qp-btn qp-sm" onClick={() => setPicked(new Set())}>None</button>
      </div>
      <p className="qp-muted qp-small qp-tight">Questions come only from the chapters you tick.</p>
      <div className="qp-chapters" data-testid="chapters">
        {!chapters ? <span className={error ? "qp-bad-text" : "qp-muted"}>{error || "Loading chapters…"}</span>
          : !chapters.length ? <div className="qp-note">No chapters found for this subject in the question banks.</div>
          : byClass.map(([k, list]) => (
            <div key={k}>
              <div className="qp-small qp-muted qp-class"><b>{k === "Own" ? "Your own questions (typed or scanned)" : `Class ${k}`}</b></div>
              {list.map((c) => (
                <label key={chKey(c)}><input type="checkbox" checked={picked.has(chKey(c))} onChange={() => toggle(chKey(c))} /> {c.chapter} <span className="qp-muted qp-small">({c.count})</span></label>
              ))}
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
