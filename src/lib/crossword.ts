// Criss-cross layout: places as many candidate words as possible on a grid so that
// every word crosses at least one other, no two words touch side by side, and the
// result is as compact as possible. Deterministic for a given input order and seed.

export type Candidate = { answer: string; clue: string; author?: string; source?: string };

export type Placed = Candidate & {
  row: number;
  col: number;
  dir: "across" | "down";
  number: number;
};

export type Puzzle = { rows: number; cols: number; words: Placed[] };

type Cell = string | undefined;

function key(r: number, c: number) {
  return r + "," + c;
}

export function normalise(word: string) {
  return word
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Grid = Map<string, string>;
type Pl = { w: string; row: number; col: number; dir: "across" | "down"; idx: number };

function fits(grid: Grid, w: string, row: number, col: number, dir: "across" | "down") {
  const dr = dir === "down" ? 1 : 0;
  const dc = dir === "across" ? 1 : 0;
  // cell before and after must be empty
  if (grid.has(key(row - dr, col - dc))) return -1;
  if (grid.has(key(row + dr * w.length, col + dc * w.length))) return -1;
  let crossings = 0;
  for (let i = 0; i < w.length; i++) {
    const r = row + dr * i;
    const c = col + dc * i;
    const existing: Cell = grid.get(key(r, c));
    if (existing !== undefined) {
      if (existing !== w[i]) return -1;
      crossings++;
    } else {
      // neighbours perpendicular to the direction must be empty
      if (grid.has(key(r + dc, c + dr)) || grid.has(key(r - dc, c - dr))) return -1;
    }
  }
  return crossings;
}

function bounds(grid: Grid) {
  let minR = Infinity, maxR = -Infinity, minC = Infinity, maxC = -Infinity;
  for (const k of grid.keys()) {
    const [r, c] = k.split(",").map(Number);
    minR = Math.min(minR, r); maxR = Math.max(maxR, r);
    minC = Math.min(minC, c); maxC = Math.max(maxC, c);
  }
  return { minR, maxR, minC, maxC };
}

function place(grid: Grid, w: string, row: number, col: number, dir: "across" | "down") {
  const dr = dir === "down" ? 1 : 0;
  const dc = dir === "across" ? 1 : 0;
  for (let i = 0; i < w.length; i++) grid.set(key(row + dr * i, col + dc * i), w[i]);
}

function attempt(words: { w: string; idx: number }[], rand: () => number, maxSide: number) {
  const grid: Grid = new Map();
  const placed: Pl[] = [];
  const [first, ...rest] = words;
  place(grid, first.w, 0, 0, "across");
  placed.push({ w: first.w, row: 0, col: 0, dir: "across", idx: first.idx });
  let pending = rest.slice();
  let progress = true;
  while (pending.length && progress) {
    progress = false;
    const next: typeof pending = [];
    for (const cand of pending) {
      let best: { row: number; col: number; dir: "across" | "down"; score: number } | null = null;
      for (const p of placed) {
        for (let i = 0; i < p.w.length; i++) {
          for (let j = 0; j < cand.w.length; j++) {
            if (p.w[i] !== cand.w[j]) continue;
            const dir = p.dir === "across" ? "down" : "across";
            const row = p.dir === "across" ? p.row - j : p.row + i;
            const col = p.dir === "across" ? p.col + i : p.col - j;
            const x = fits(grid, cand.w, row, col, dir);
            if (x < 1) continue;
            const trial = new Map(grid);
            place(trial, cand.w, row, col, dir);
            const b = bounds(trial);
            const h = b.maxR - b.minR + 1;
            const wd = b.maxC - b.minC + 1;
            if (Math.max(h, wd) > maxSide) continue;
            const score = x * 10 - (h * wd) / 4 - Math.abs(h - wd) + rand();
            if (!best || score > best.score) best = { row, col, dir, score };
          }
        }
      }
      if (best) {
        place(grid, cand.w, best.row, best.col, best.dir);
        placed.push({ w: cand.w, row: best.row, col: best.col, dir: best.dir, idx: cand.idx });
        progress = true;
      } else next.push(cand);
    }
    pending = next;
  }
  return { grid, placed };
}

export function layout(candidates: Candidate[], opts: { seed?: number; tries?: number; maxSide?: number } = {}): Puzzle {
  const rand = mulberry32(opts.seed ?? 7);
  const maxSide = opts.maxSide ?? 13;
  const seen = new Set<string>();
  const words = candidates
    .map((c, idx) => ({ w: normalise(c.answer), idx }))
    .filter((x) => x.w.length >= 3 && x.w.length <= 12 && !seen.has(x.w) && (seen.add(x.w), true));
  if (words.length === 0) return { rows: 0, cols: 0, words: [] };

  let best: ReturnType<typeof attempt> | null = null;
  let bestScore = -Infinity;
  const tries = opts.tries ?? 60;
  for (let t = 0; t < tries; t++) {
    const order = t === 0 ? [...words].sort((a, b) => b.w.length - a.w.length) : [...words].sort(() => rand() - 0.5);
    const res = attempt(order, rand, maxSide);
    const b = bounds(res.grid);
    const area = (b.maxR - b.minR + 1) * (b.maxC - b.minC + 1);
    const score = res.placed.length * 1000 - area;
    if (score > bestScore) {
      bestScore = score;
      best = res;
    }
  }
  const { grid, placed } = best!;
  const b = bounds(grid);
  // number the words in reading order of their start cells
  const starts = new Map<string, number>();
  const sorted = placed
    .map((p) => ({ ...p, row: p.row - b.minR, col: p.col - b.minC }))
    .sort((a, b2) => a.row - b2.row || a.col - b2.col);
  let n = 0;
  const out: Placed[] = sorted.map((p) => {
    const k = key(p.row, p.col);
    if (!starts.has(k)) starts.set(k, ++n);
    const c = candidates[p.idx];
    return { ...c, answer: p.w, row: p.row, col: p.col, dir: p.dir, number: starts.get(k)! };
  });
  return { rows: b.maxR - b.minR + 1, cols: b.maxC - b.minC + 1, words: out };
}
