// Page packing: blocks of measured heights -> A4 pages of 1 or 2 columns. Pure (heights in, layout out),
// so the browser measures and this decides. The same code runs for the screen and for the PDF.
//
// Rules: nothing goes past the bottom of a column; a block that does not fit moves to the next column, unless it
// is splittable and at least minFill of the column is still free (then it continues in the next column instead of
// leaving a big gap); a block taller than a column always splits; a header (keepWithNext) never ends a column
// without the start of what follows it.

export interface Block {
  id: number | string;
  pieces: number[];
  keepWithNext?: boolean;
  splittable?: boolean;
}
export interface Part { id: Block["id"]; from: number; to: number }
export interface Page { cols: Part[][] }
export interface PackOptions {
  blocks: Block[];
  colHeight: number;
  columns?: number;
  firstPageTop?: number;
  gap?: number;
  minFill?: number;
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

export function paginate({ blocks, colHeight, columns = 1, firstPageTop = 0, gap = 0, minFill = 0.25 }: PackOptions): { pages: Page[]; overflow: Block["id"][] } {
  const pages: Page[] = [];
  const overflow: Block["id"][] = [];
  let page = -1;
  let col = columns;
  let used = 0;

  const splitsIn = (blk: Block, free: number, capacity: number) => {
    const p = blk.pieces;
    return blk.splittable !== false && p.length > 1 && (p[0] ?? 0) <= free && (free >= capacity * minFill || sum(p) > colHeight);
  };
  const startsIn = (blk: Block, free: number, capacity: number) => sum(blk.pieces) <= free || splitsIn(blk, free, capacity);
  const cap = () => colHeight - (page === 0 ? firstPageTop : 0);
  const newColumn = () => {
    col++;
    if (col >= columns) {
      page++;
      col = 0;
      pages.push({ cols: Array.from({ length: columns }, () => []) });
    }
    used = 0;
  };
  const put = (id: Block["id"], from: number, to: number, h: number) => {
    const list = pages[page]!.cols[col]!;
    const last = list[list.length - 1];
    if (last && last.id === id && last.to === from) last.to = to;
    else list.push({ id, from, to });
    used += h;
  };
  newColumn();

  for (let b = 0; b < blocks.length; b++) {
    const blk = blocks[b]!;
    const pieces = blk.pieces.length ? blk.pieces : [0];
    const total = sum(pieces);
    const lead = () => (used > 0 ? gap : 0);

    if (blk.keepWithNext && total <= colHeight - firstPageTop) {
      // the header stays only if what follows will really start in this same column
      const next = blocks[b + 1];
      const freeAfter = cap() - used - lead() - total;
      if (used > 0 && (freeAfter < 0 || (next && !startsIn(next, freeAfter - gap, cap())))) newColumn();
      used += lead();
      put(blk.id, 0, pieces.length, total);
      continue;
    }

    if (lead() + total <= cap() - used) {
      used += lead();
      put(blk.id, 0, pieces.length, total);
      continue;
    }

    const free = cap() - used - lead();
    if (!splitsIn({ ...blk, pieces }, free, cap()) && used > 0) newColumn();
    if (used > 0) used += gap;

    // place piece by piece, opening new columns as needed
    let i = 0;
    while (i < pieces.length) {
      let j = i;
      let h = 0;
      while (j < pieces.length && h + pieces[j]! <= cap() - used) h += pieces[j++]!;
      if (j === i) {
        if (used === 0) {
          overflow.push(blk.id); // taller than a whole column
          h = pieces[i]!;
          j = i + 1;
        } else {
          newColumn();
          continue;
        }
      }
      put(blk.id, i, j, h);
      i = j;
      if (i < pieces.length) newColumn();
    }
  }
  while (pages.length > 1 && pages[pages.length - 1]!.cols.every((c) => !c.length)) pages.pop();
  return { pages, overflow };
}

/** Seeded random numbers (tests and stable shuffles). */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
