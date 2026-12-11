// Block Drop: a deterministic 60 Hz falling-blocks sim shared by the page, the server judge and the bots.
// A race to the host's points goal on one life: the run ends at the goal or when a new piece cannot spawn. Integer math only, so replays match everywhere.
import { mulberry32 } from '../../liquid/core/generator.ts';
import type { DiffKey } from '../../liquid/core/types.ts';

export const TICK_MS = 1000 / 60;
export const W = 10;
export const H = 20;

export const LEFT = 0;
export const RIGHT = 1;
export const ROTATE = 2;
export const SOFT = 3;
export const HARD = 4;
export type Input = [number, number];

/** Cells of each shape in its box at rotation 0, then the box size. Kinds 0..6. */
const BASE: [number, number][][] = [
  [[0, 1], [1, 1], [2, 1], [3, 1]],
  [[0, 0], [1, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [2, 0], [1, 1]],
  [[1, 0], [2, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [1, 1], [2, 1]],
  [[0, 0], [0, 1], [1, 1], [2, 1]],
  [[2, 0], [0, 1], [1, 1], [2, 1]],
];
const BOX = [4, 2, 3, 3, 3, 3, 3];
/** SHAPES[kind][rot] = cells; clockwise turns inside the box. */
export const SHAPES: [number, number][][][] = BASE.map((cells, k) => {
  const rots = [cells];
  for (let r = 1; r < 4; r++) rots.push(rots[r - 1].map(([x, y]) => [BOX[k] - 1 - y, x] as [number, number]));
  return rots;
});
const KICKS = [0, -1, 1, -2, 2];

/** Ticks per row: fixed for the whole round by difficulty. */
const FALL: Record<DiffKey, number> = { easy: 36, medium: 18, hard: 18 };
/** Speed shown on the page (1 = easy). */
export const SPEED: Record<DiffKey, number> = { easy: 1, medium: 2, hard: 2 };
const LOCK_TICKS = 20;
/** Points for clearing 0..4 rows with one piece. */
export const POINTS = [0, 1, 3, 5, 8];
/** The goal when the host leaves it empty: about one point every 6 s of the round. */
export const goalFor = (limitSec: number) => Math.max(5, Math.round(limitSec / 6));
const MAX_RESETS = 10;

export interface Piece { k: number; r: number; x: number; y: number; }

export interface Run {
  diff: DiffKey;
  /** Kind + 1 per cell (0 = empty), row-major from the top. */
  cells: number[];
  /** Which placed piece each cell came from (the page draws pieces whole). */
  ids: number[];
  placed: number;
  cur: Piece;
  next: number;
  bag: number[];
  rng: () => number;
  tick: number;
  /** Ticks until gravity pulls the piece one row. */
  fall: number;
  /** Ticks the piece has rested on something; locks at LOCK_TICKS. */
  rest: number;
  resets: number;
  lines: number;
  points: number;
  /** Points to reach (0: no goal, play until topping out). */
  goal: number;
  /** Tick the goal was reached at, or -1. */
  doneAt: number;
  /** Rows cleared by the last lock (the page flashes them). */
  cleared: number[];
  dead: boolean;
  deadTick: number;
}

export const fallTicks = (diff: DiffKey) => FALL[diff];

function draw(r: Run): number {
  if (!r.bag.length) {
    r.bag = [0, 1, 2, 3, 4, 5, 6];
    for (let i = 6; i > 0; i--) {
      const j = Math.floor(r.rng() * (i + 1));
      [r.bag[i], r.bag[j]] = [r.bag[j], r.bag[i]];
    }
  }
  return r.bag.pop()!;
}

export const pieceCells = (p: Piece) => SHAPES[p.k][p.r].map(([x, y]) => [p.x + x, p.y + y] as [number, number]);

export function fits(r: Run, p: Piece): boolean {
  return pieceCells(p).every(([x, y]) => x >= 0 && x < W && y < H && (y < 0 || !r.cells[y * W + x]));
}

function spawn(r: Run): void {
  const k = r.next;
  r.next = draw(r);
  r.cur = { k, r: 0, x: Math.floor((W - BOX[k]) / 2), y: 0 };
  r.fall = fallTicks(r.diff);
  r.rest = 0;
  r.resets = 0;
  if (!fits(r, r.cur)) {
    r.dead = true;
    r.deadTick = r.tick;
  }
}

/** Nothing can change any more: goal reached or topped out. */
export const runOver = (r: Run) => r.dead || r.doneAt >= 0;

export function createRun(diff: DiffKey, seed: number, goal = 0): Run {
  const r: Run = {
    diff, cells: new Array(W * H).fill(0), ids: new Array(W * H).fill(-1), placed: 0,
    cur: { k: 0, r: 0, x: 0, y: 0 }, next: 0, bag: [], rng: mulberry32(seed), tick: 0,
    fall: 0, rest: 0, resets: 0, lines: 0, points: 0, goal, doneAt: -1, cleared: [], dead: false, deadTick: -1,
  };
  r.next = draw(r);
  spawn(r);
  return r;
}

function lock(r: Run): void {
  const id = r.placed++;
  for (const [x, y] of pieceCells(r.cur)) {
    if (y < 0) continue;
    r.cells[y * W + x] = r.cur.k + 1;
    r.ids[y * W + x] = id;
  }
  r.cleared = [];
  for (let y = 0; y < H; y++) if (r.cells.slice(y * W, y * W + W).every(Boolean)) r.cleared.push(y);
  for (const y of r.cleared) {
    r.cells.splice(y * W, W);
    r.cells.unshift(...new Array(W).fill(0));
    r.ids.splice(y * W, W);
    r.ids.unshift(...new Array(W).fill(-1));
  }
  r.lines += r.cleared.length;
  r.points += POINTS[r.cleared.length];
  if (r.goal && r.points >= r.goal) r.doneAt = r.tick;
  else spawn(r);
}

/** Moves the piece if it fits there; a successful move while resting delays the lock (a few times). */
function shift(r: Run, p: Piece): boolean {
  if (!fits(r, p)) return false;
  r.cur = p;
  if (r.rest && r.resets < MAX_RESETS) {
    r.rest = 0;
    r.resets++;
  }
  return true;
}

export function applyInput(r: Run, action: number): void {
  if (runOver(r)) return;
  const c = r.cur;
  if (action === LEFT || action === RIGHT) shift(r, { ...c, x: c.x + (action === LEFT ? -1 : 1) });
  else if (action === ROTATE) KICKS.some((dx) => shift(r, { ...c, r: (c.r + 1) % 4, x: c.x + dx }));
  else if (action === SOFT) {
    if (fits(r, { ...c, y: c.y + 1 })) {
      r.cur = { ...c, y: c.y + 1 };
      r.fall = fallTicks(r.diff);
    }
  } else if (action === HARD) {
    r.cur = dropped(r);
    lock(r);
  }
}

/** Where the current piece lands if dropped straight down (the ghost). */
export function dropped(r: Run): Piece {
  let p = r.cur;
  while (fits(r, { ...p, y: p.y + 1 })) p = { ...p, y: p.y + 1 };
  return p;
}

export function step(r: Run): void {
  if (runOver(r)) return;
  r.tick++;
  const c = r.cur;
  if (fits(r, { ...c, y: c.y + 1 })) {
    r.rest = 0;
    if (--r.fall <= 0) {
      r.cur = { ...c, y: c.y + 1 };
      r.fall = fallTicks(r.diff);
    }
  } else if (++r.rest >= LOCK_TICKS) lock(r);
}

/** Steps `r` up to `untilTick` applying inputs from `idx` on; returns the next input index. */
export function advance(r: Run, inputs: readonly Input[], idx: number, untilTick: number): number {
  for (;;) {
    // Inputs at untilTick itself apply too: a slam there can end the run without another step.
    while (idx < inputs.length && inputs[idx][0] <= r.tick) applyInput(r, inputs[idx++][1]);
    if (runOver(r) || r.tick >= untilTick) return idx;
    step(r);
  }
}

// ---------------------------------------------------------------- autopilot (bots, e2e, debug)
function score(cells: number[], lines: number): number {
  let agg = 0;
  let holes = 0;
  let bump = 0;
  let prev = -1;
  for (let x = 0; x < W; x++) {
    let y = 0;
    while (y < H && !cells[y * W + x]) y++;
    const h = H - y;
    for (let yy = y + 1; yy < H; yy++) if (!cells[yy * W + x]) holes++;
    agg += h;
    if (prev >= 0) bump += Math.abs(h - prev);
    prev = h;
  }
  return -0.51 * agg + 0.76 * lines - 0.36 * holes - 0.18 * bump;
}

/** Actions that put the current piece in the best spot found (rotations, then moves, then a hard drop). */
export function autopilot(r: Run): number[] {
  let best: number[] = [HARD];
  let bestScore = -Infinity;
  for (let rot = 0; rot < 4; rot++) {
    const turned = { ...r.cur, r: (r.cur.r + rot) % 4 };
    if (!fits(r, turned)) continue;
    for (let dx = -W; dx <= W; dx++) {
      const p = { ...turned, x: turned.x + dx };
      // The path along the row must be clear too.
      let ok = fits(r, p);
      for (let s = Math.sign(dx), x = turned.x; ok && x !== p.x; x += s) ok = fits(r, { ...turned, x });
      if (!ok) continue;
      let land = p;
      while (fits(r, { ...land, y: land.y + 1 })) land = { ...land, y: land.y + 1 };
      const cells = r.cells.slice();
      for (const [x, y] of pieceCells(land)) if (y >= 0) cells[y * W + x] = 1;
      let lines = 0;
      for (let y = 0; y < H; y++) {
        if (!cells.slice(y * W, y * W + W).every(Boolean)) continue;
        lines++;
        cells.splice(y * W, W);
        cells.unshift(...new Array(W).fill(0));
      }
      const sc = score(cells, lines);
      if (sc > bestScore) {
        bestScore = sc;
        best = [...new Array(rot).fill(ROTATE), ...new Array(Math.abs(dx)).fill(dx < 0 ? LEFT : RIGHT), HARD];
      }
    }
  }
  return best;
}

/** Plays `r` with the autopilot (one action every `gap` ticks) up to `untilTick`; returns the input log. */
export function autoplay(r: Run, untilTick: number, gap = 4, log: Input[] = []): Input[] {
  let queue: number[] = [];
  let wait = 0;
  let piece = -1;
  while (!runOver(r) && r.tick < untilTick) {
    if (--wait <= 0) {
      if (piece !== r.placed) [queue, piece] = [autopilot(r), r.placed];
      const a = queue.shift()!;
      log.push([r.tick, a]);
      applyInput(r, a);
      wait = gap;
    }
    step(r);
  }
  return log;
}
