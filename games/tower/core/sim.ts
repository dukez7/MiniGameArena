// Sky Tower: a deterministic 60 Hz slab-stacking sim shared by the page, the server judge and the bots.
// One Run holds a player's whole round: with a goal, a miss can be followed by RESTART (the clock keeps going).
import { mulberry32 } from '../../liquid/core/generator.ts';
import type { DiffKey } from '../../liquid/core/types.ts';

export const TICK_MS = 1000 / 60;
export const BASE = 1000;
export const RANGE = 1400;
export const MAX_BOUNCES = 4;
export const DROP = 0;
export const RESTART = 1;
export type Input = [number, number];
export const PERFECT: Record<DiffKey, number> = { easy: 40, medium: 30, hard: 24 };
const SPEED: Record<DiffKey, { v0: number; inc: number; max: number }> = {
  easy: { v0: 16, inc: 0.35, max: 34 },
  medium: { v0: 22, inc: 0.45, max: 46 },
  hard: { v0: 26, inc: 0.5, max: 52 },
};

/** Centre and size in units; centres may land on half units (exact in doubles). */
export interface Slab { x: number; z: number; w: number; d: number }
/** The last drop, for the page's effects: `cut` is the piece that fell (the whole slab on a miss). */
export interface Drop { perfect: boolean; cut: Slab | null; tick: number }

export interface Run {
  diff: DiffKey;
  seed: number;
  /** Height to reach; 0 = one life. */
  goal: number;
  tick: number;
  rng: () => number;
  layers: Slab[];
  /** The sliding slab, kept in step with `off` for the page. */
  cur: Slab;
  /** 0: slides along x, 1: along z. */
  axis: 0 | 1;
  /** Offset of the sliding slab from the top's centre along `axis`, and its speed per tick. */
  off: number;
  v: number;
  bounces: number;
  combo: number;
  tries: number;
  last: Drop | null;
  best: number;
  doneAt: number;
  dead: boolean;
  deadTick: number;
}

export const height = (r: Run) => r.layers.length - 1;
export const baseSpeed = (diff: DiffKey, h: number) => {
  const s = SPEED[diff];
  return Math.min(s.max, s.v0 + Math.floor(h * s.inc));
};
export const goalFor = (diff: DiffKey, limitSec: number) =>
  Math.max(8, Math.round(limitSec / { easy: 4, medium: 4.5, hard: 5 }[diff]));
export const runOver = (r: Run) => r.doneAt >= 0 || (r.dead && !r.goal);

const top = (r: Run) => r.layers[r.layers.length - 1];
const along = (s: Slab, axis: number, off: number): Slab => (axis ? { ...s, z: s.z + off } : { ...s, x: s.x + off });

function spawn(r: Run): void {
  r.axis = (r.layers.length % 2) as 0 | 1;
  const side = r.rng() < 0.5 ? -1 : 1;
  let v = baseSpeed(r.diff, height(r));
  if (r.diff === 'hard') v = Math.max(8, Math.floor(v * (0.7 + 0.7 * r.rng())));
  r.off = side * RANGE;
  r.v = -side * v;
  r.bounces = 0;
  r.cur = along(top(r), r.axis, r.off);
}

function build(r: Run): void {
  r.rng = mulberry32(r.seed);
  r.layers = [{ x: 0, z: 0, w: BASE, d: BASE }];
  spawn(r);
}

export function createRun(diff: DiffKey, seed: number, goal: number): Run {
  const r = {
    diff, seed, goal, tick: 0, combo: 0, tries: 0, last: null, best: 0, doneAt: -1, dead: false, deadTick: -1,
  } as unknown as Run;
  build(r);
  return r;
}

function miss(r: Run): void {
  r.dead = true;
  r.deadTick = r.tick;
  r.combo = 0;
  r.last = { perfect: false, cut: along(top(r), r.axis, r.off), tick: r.tick };
}

function drop(r: Run): void {
  const t = top(r);
  const size = r.axis ? t.d : t.w;
  const a = Math.abs(r.off);
  if (a >= size) return miss(r);
  let layer: Slab;
  let cut: Slab | null = null;
  if (a <= PERFECT[r.diff]) {
    layer = { ...t };
    r.combo++;
  } else {
    const keep = size - a;
    layer = along(r.axis ? { ...t, d: keep } : { ...t, w: keep }, r.axis, r.off / 2);
    cut = along(r.axis ? { ...t, d: a } : { ...t, w: a }, r.axis, r.off / 2 + (Math.sign(r.off) * size) / 2);
    r.combo = 0;
  }
  r.layers.push(layer);
  r.last = { perfect: !cut, cut, tick: r.tick };
  r.best = Math.max(r.best, height(r));
  if (r.goal && height(r) >= r.goal) r.doneAt = r.tick;
  else spawn(r);
}

export function applyInput(r: Run, action: number): void {
  if (runOver(r)) return;
  if (action === DROP && !r.dead) drop(r);
  else if (action === RESTART && r.dead && r.goal) {
    r.dead = false;
    r.deadTick = -1;
    r.combo = 0;
    r.last = null;
    r.tries++;
    build(r);
  }
}

export function step(r: Run): void {
  if (runOver(r)) return;
  r.tick++;
  if (r.dead) return;
  r.off += r.v;
  if (Math.abs(r.off) > RANGE) {
    r.off = Math.sign(r.off) * 2 * RANGE - r.off;
    r.v = -r.v;
    r.bounces++;
  }
  r.cur = along(top(r), r.axis, r.off);
  if (r.bounces >= MAX_BOUNCES) miss(r);
}

/** Steps `r` up to `untilTick` applying inputs from `idx` on; returns the next input index. */
export function advance(r: Run, inputs: readonly Input[], idx: number, untilTick: number): number {
  for (;;) {
    // Inputs at untilTick itself apply too: a drop there can end the run without another step.
    while (idx < inputs.length && inputs[idx][0] <= r.tick) applyInput(r, inputs[idx++][1]);
    if (runOver(r) || r.tick >= untilTick) return idx;
    step(r);
  }
}

/** True when dropping now lands within half a tick's travel of `aim` (bots, e2e, debug). */
export const autopilot = (r: Run, aim = 0) => !r.dead && Math.abs(r.off - aim) <= Math.ceil(Math.abs(r.v) / 2);

/** Plays `r` dead-centre up to `untilTick`, restarting after a miss; returns the input log. */
export function autoplay(r: Run, untilTick: number, log: Input[] = []): Input[] {
  while (!runOver(r) && r.tick < untilTick) {
    const a = r.dead ? RESTART : autopilot(r) ? DROP : -1;
    if (a >= 0) {
      log.push([r.tick, a]);
      applyInput(r, a);
    }
    step(r);
  }
  return log;
}
