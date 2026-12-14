import { assert, test } from "vitest";
import { paginate, rng, type Block } from "./packer";

const B = (id: string, ...pieces: number[]): Block => ({ id, pieces });
const colHeights = (res: ReturnType<typeof paginate>, blocks: Block[], gap: number) => res.pages.map((p) => p.cols.map((c) => c.reduce((h, part, k) => {
  const blk = blocks.find((b) => b.id === part.id)!;
  return h + (k ? gap : 0) + blk.pieces.slice(part.from, part.to).reduce((a, x) => a + x, 0);
}, 0)));

test("blocks that fit stay together, in order", () => {
  const r = paginate({ blocks: [B("q1", 100), B("q2", 100), B("q3", 100)], colHeight: 1000 });
  assert.equal(r.pages.length, 1);
  assert.deepEqual(r.pages[0]!.cols[0]!.map((x) => x.id), ["q1", "q2", "q3"]);
});

test("two columns fill left then right, then a new page", () => {
  const blocks = [1, 2, 3, 4, 5].map((i) => B(`q${i}`, 400));
  const r = paginate({ blocks, colHeight: 1000, columns: 2 });
  assert.deepEqual(r.pages.map((p) => p.cols.map((c) => c.map((x) => x.id))), [[["q1", "q2"], ["q3", "q4"]], [["q5"], []]]);
});

test("a block that does not fit and cannot split moves to the next column", () => {
  const r = paginate({ blocks: [B("a", 700), { id: "b", pieces: [200, 200], splittable: false }], colHeight: 1000, columns: 2 });
  assert.deepEqual(r.pages[0]!.cols.map((c) => c.map((x) => x.id)), [["a"], ["b"]]);
});

test("a long question continues in the next column instead of leaving a big gap", () => {
  const r = paginate({ blocks: [B("a", 500), B("long", 150, 150, 150, 150, 150)], colHeight: 1000, columns: 2 });
  assert.deepEqual(r.pages[0]!.cols[0]!, [{ id: "a", from: 0, to: 1 }, { id: "long", from: 0, to: 3 }]);
  assert.deepEqual(r.pages[0]!.cols[1]!, [{ id: "long", from: 3, to: 5 }]);
});

test("a small leftover gap is not used for splitting (less than a quarter of the column)", () => {
  const r = paginate({ blocks: [B("a", 850), B("b", 100, 100)], colHeight: 1000, columns: 2 });
  assert.deepEqual(r.pages[0]!.cols[1]!, [{ id: "b", from: 0, to: 2 }]);
});

test("a solution taller than a whole column runs over several columns and pages", () => {
  const r = paginate({ blocks: [B("sol", ...Array(30).fill(100))], colHeight: 1000, columns: 2 });
  assert.equal(r.pages.length, 2);
  assert.deepEqual(r.pages.flatMap((p) => p.cols.flat()).map((x) => [x.from, x.to]), [[0, 10], [10, 20], [20, 30]]);
});

test("a section header is never left alone at the bottom of a column", () => {
  const blocks = [B("q1", 900), { id: "head", pieces: [60], keepWithNext: true }, B("q2", 200)];
  const r = paginate({ blocks, colHeight: 1000, columns: 2 });
  assert.deepEqual(r.pages[0]!.cols[1]!.map((x) => x.id), ["head", "q2"]);
});

test("a header moves with the question after it when that question would not start in the small gap left", () => {
  // after q1 + header only 150 px are free: q2 (4 x 100) could put one piece there, but 150 < 25% of 1000, so q2 moves on
  const blocks = [B("q1", 790), { id: "head", pieces: [60], keepWithNext: true }, B("q2", 100, 100, 100, 100)];
  const r = paginate({ blocks, colHeight: 1000, columns: 2 });
  assert.deepEqual(r.pages[0]!.cols[0]!.map((x) => x.id), ["q1"]);
  assert.deepEqual(r.pages[0]!.cols[1]!.map((x) => x.id), ["head", "q2"]);
});

test("random papers: a header is always followed in the same column by the start of the next block", () => {
  const rand = rng(7);
  for (let run = 0; run < 200; run++) {
    const blocks: Block[] = [...Array(40)].map((_, i) => ({ id: `b${i}`, keepWithNext: i % 7 === 0,
      pieces: i % 7 === 0 ? [40 + Math.floor(rand() * 80)] : [...Array(1 + Math.floor(rand() * 6))].map(() => 20 + Math.floor(rand() * 250)) }));
    const r = paginate({ blocks, colHeight: 1000, columns: 2, gap: 12 });
    for (const page of r.pages) for (const col of page.cols) {
      const last = col[col.length - 1];
      if (last && blocks.find((b) => b.id === last.id)!.keepWithNext) {
        const idx = blocks.findIndex((b) => b.id === last.id);
        assert.ok(idx === blocks.length - 1, `run ${run}: header ${last.id} ends a column`);
      }
    }
  }
});

test("the paper header takes space on the first page only", () => {
  const blocks = [1, 2, 3].map((i) => B(`q${i}`, 400));
  const r = paginate({ blocks, colHeight: 1000, columns: 1, firstPageTop: 300 });
  assert.deepEqual(r.pages.map((p) => p.cols[0]!.map((x) => x.id)), [["q1"], ["q2", "q3"]]);
});

test("gaps between questions are counted", () => {
  const r = paginate({ blocks: [B("a", 480), B("b", 480), B("c", 10)], colHeight: 1000, gap: 30 });
  assert.deepEqual(r.pages[0]!.cols[0]!.map((x) => x.id), ["a", "b"]);
  assert.deepEqual(r.pages[1]!.cols[0]!.map((x) => x.id), ["c"]);
});

test("a single picture taller than a column is reported, not silently cut", () => {
  const r = paginate({ blocks: [B("pic", 1200)], colHeight: 1000 });
  assert.deepEqual(r.overflow, ["pic"]);
});

test("random papers: nothing ever goes past the bottom, every piece is placed once, in order", () => {
  const rand = rng(42);
  for (let run = 0; run < 200; run++) {
    const columns = rand() < 0.5 ? 1 : 2, gap = Math.floor(rand() * 30), colHeight = 900 + Math.floor(rand() * 200);
    const blocks: Block[] = [...Array(5 + Math.floor(rand() * 60))].map((_, i) => ({
      id: `b${i}`, keepWithNext: rand() < 0.08, splittable: rand() < 0.8,
      pieces: [...Array(1 + Math.floor(rand() * 8))].map(() => 10 + Math.floor(rand() * 300)),
    }));
    const firstPageTop = Math.floor(rand() * 250);
    const r = paginate({ blocks, colHeight, columns, gap, firstPageTop });
    const heights = colHeights(r, blocks, gap);
    heights.forEach((cols, p) => cols.forEach((h) => assert.ok(h <= colHeight - (p === 0 ? firstPageTop : 0) || r.overflow.length, `run ${run}: column of ${h}px`)));
    const placed = r.pages.flatMap((p) => p.cols.flat());
    for (const b of blocks) {
      const parts = placed.filter((x) => x.id === b.id);
      let next = 0;
      for (const part of parts) { assert.equal(part.from, next, `run ${run} ${b.id} order`); next = part.to; }
      assert.equal(next, b.pieces.length, `run ${run} ${b.id} all pieces placed`);
    }
    assert.deepEqual([...new Set(placed.map((x) => x.id))], blocks.map((b) => b.id), `run ${run}: block order`);
  }
});
