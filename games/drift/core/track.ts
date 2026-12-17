// Neon Drift tracks: a closed loop generated from the round's seed, sampled every STEP metres.
// Only + - * / and sqrt here (no Math.sin/cos): the page, the server judge and the bots must get the same bits.
import { mulberry32 } from '../../liquid/core/generator.ts';
import type { DiffKey } from '../../liquid/core/types.ts';
import { dsin } from '../../runner/core/sim.ts';

export const STEP = 2;
/** Grass strip between the tarmac's edge and the barrier. */
export const VERGE = 3;
/** Checkpoints per lap; a power of two, so progress in laps (cp / CP) is exact. */
export const CP = 16;

interface Shape { points: number; radius: number; jitter: number; hw: number; minR: number }
const SHAPE: Record<DiffKey, Shape> = {
  easy: { points: 9, radius: 120, jitter: 0.4, hw: 9, minR: 18 },
  medium: { points: 11, radius: 130, jitter: 0.5, hw: 7, minR: 12 },
  hard: { points: 13, radius: 140, jitter: 0.6, hw: 5.5, minR: 9 },
};

export interface Pad { i: number; off: number }
export interface Lane { i: number; phase: number }
export interface Track {
  diff: DiffKey;
  /** Half the tarmac's width. */
  hw: number;
  n: number;
  x: Float64Array;
  y: Float64Array;
  /** Unit tangent at each point; the normal (left of travel) is (-ty, tx). */
  tx: Float64Array;
  ty: Float64Array;
  /** Point index of each checkpoint; checkpoint 0 is the start/finish line. */
  cps: number[];
  pads: Pad[];
  /** Item boxes: 3 rows of 4 across the road. */
  boxes: Pad[];
  /** Crate stacks that spin a car out unless it boosts through. */
  crates: Pad[];
  /** Lanes where a barrel rolls across the road and back. */
  barrels: Lane[];
  length: number;
}

/** [sin, cos] of any angle. */
export function trig(a: number): [number, number] {
  const TAU = 2 * Math.PI;
  const s = (v: number) => {
    v -= Math.floor(v / TAU) * TAU;
    return v > Math.PI ? -dsin(v - Math.PI) : dsin(v);
  };
  return [s(a), s(a + Math.PI / 2)];
}

function spline(cx: number[], cy: number[]): [number[], number[]] {
  const k = cx.length;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < k; i++) {
    const [a, b, c, d] = [(i + k - 1) % k, i, (i + 1) % k, (i + 2) % k];
    for (let s = 0; s < 40; s++) {
      const t = s / 40;
      const t2 = t * t;
      const t3 = t2 * t;
      const f = (p: number[]) => 0.5 * (2 * p[b] + (p[c] - p[a]) * t + (2 * p[a] - 5 * p[b] + 4 * p[c] - p[d]) * t2 + (3 * p[b] - p[a] - 3 * p[c] + p[d]) * t3);
      xs.push(f(cx));
      ys.push(f(cy));
    }
  }
  return [xs, ys];
}

/** Resamples the closed polyline every STEP metres. */
function resample(xs: number[], ys: number[]): [number[], number[]] {
  const ox = [xs[0]];
  const oy = [ys[0]];
  let left = STEP;
  for (let i = 0; i < xs.length; i++) {
    let [ax, ay] = [xs[i], ys[i]];
    const [bx, by] = [xs[(i + 1) % xs.length], ys[(i + 1) % xs.length]];
    let seg = Math.sqrt((bx - ax) ** 2 + (by - ay) ** 2);
    while (seg >= left) {
      const f = left / seg;
      ax += (bx - ax) * f;
      ay += (by - ay) * f;
      ox.push(ax);
      oy.push(ay);
      seg -= left;
      left = STEP;
    }
    left -= seg;
  }
  // The last sample sits near the first; drop it when the gap is short.
  if (left > STEP / 2) {
    ox.pop();
    oy.pop();
  }
  return [ox, oy];
}

function build(diff: DiffKey, xs: number[], ys: number[], rng: () => number): Track {
  const n = xs.length;
  const tx = new Float64Array(n);
  const ty = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const dx = xs[(i + 1) % n] - xs[(i + n - 1) % n];
    const dy = ys[(i + 1) % n] - ys[(i + n - 1) % n];
    const l = Math.sqrt(dx * dx + dy * dy);
    tx[i] = dx / l;
    ty[i] = dy / l;
  }
  const hw = SHAPE[diff].hw;
  const cps = Array.from({ length: CP }, (_, k) => Math.floor((k * n) / CP));
  const t: Track = { diff, hw, n, x: Float64Array.from(xs), y: Float64Array.from(ys), tx, ty, cps, pads: [], boxes: [], crates: [], barrels: [], length: n * STEP };
  // Boost pads on the three straightest stretches, away from each other and the start.
  const straight = (i: number) => {
    let c = 0;
    for (let j = 0; j < 15; j++) c += Math.abs(turnAt(t, i + j));
    return c;
  };
  const order = Array.from({ length: n }, (_, i) => i).filter((i) => i > 30 && i < n - 20).sort((a, b) => straight(a) - straight(b) || a - b);
  for (const i of order) {
    if (t.pads.length === 3) break;
    if (t.pads.every((p) => Math.abs(p.i - i) > n / 6)) t.pads.push({ i, off: (rng() * 2 - 1) * hw * 0.5 });
  }
  const away = (i: number, gap: number) => taken.every((j) => Math.min(Math.abs(i - j), n - Math.abs(i - j)) > gap);
  const taken = [0, ...t.pads.map((p) => p.i)];
  for (let k = 0; k < 3; k++) {
    let i = Math.floor((n * (2 * k + 1)) / 6);
    while (!away(i, 10)) i = (i + 7) % n;
    taken.push(i);
    for (const f of [-0.75, -0.25, 0.25, 0.75]) t.boxes.push({ i, off: f * hw });
  }
  const [crates, lanes] = { easy: [4, 0], medium: [6, 1], hard: [8, 2] }[diff];
  for (let tries = 0; t.crates.length < crates && tries < 400; tries++) {
    const i = 40 + Math.floor(rng() * (n - 65));
    if (!away(i, 12)) continue;
    taken.push(i);
    t.crates.push({ i, off: (rng() * 2 - 1) * (hw - 2.5) });
  }
  for (const i of order) {
    if (t.barrels.length === lanes) break;
    if (!away(i, 15)) continue;
    taken.push(i);
    t.barrels.push({ i, phase: Math.floor(rng() * 240) });
  }
  return t;
}

/** sin of the turn between the tangents at i and i+1 (left positive). */
export const turnAt = (t: Track, i: number) => {
  const a = ((i % t.n) + t.n) % t.n;
  const b = (a + 1) % t.n;
  return t.tx[a] * t.ty[b] - t.ty[a] * t.tx[b];
};

function valid(diff: DiffKey, xs: number[], ys: number[]): boolean {
  const n = xs.length;
  const { hw, minR } = SHAPE[diff];
  // Tightest corner, over 3 steps.
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [(i + n - 3) % n, i, (i + 3) % n];
    const ux = xs[b] - xs[a], uy = ys[b] - ys[a], vx = xs[c] - xs[b], vy = ys[c] - ys[b];
    const cross = Math.abs(ux * vy - uy * vx) / (Math.sqrt(ux * ux + uy * uy) * Math.sqrt(vx * vx + vy * vy));
    if (cross > 0 && (3 * STEP) / cross < minR) return false;
  }
  // Parts of the loop far apart along it must stay far apart on the ground, barriers included.
  const gap = 2 * (hw + VERGE) + 8;
  const near = Math.ceil((3 * gap) / STEP);
  for (let i = 0; i < n; i++) {
    for (let j = i + near; j < n; j++) {
      if (n - (j - i) < near) break;
      if ((xs[i] - xs[j]) ** 2 + (ys[i] - ys[j]) ** 2 < gap * gap) return false;
    }
  }
  return true;
}

const cache = new Map<string, Track>();

export function makeTrack(diff: DiffKey, seed: number): Track {
  const key = `${diff}:${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const rng = mulberry32(seed ^ 0x5eed);
  const s = SHAPE[diff];
  let pts: [number[], number[]] | null = null;
  for (let tries = 0; tries < 60 && !pts; tries++) {
    const jitter = tries < 40 ? s.jitter : s.jitter / 2;
    const cx: number[] = [];
    const cy: number[] = [];
    for (let k = 0; k < s.points; k++) {
      const a = ((k + (rng() - 0.5) * 0.5) / s.points) * 2 * Math.PI;
      const r = s.radius * (1 + (rng() * 2 - 1) * jitter);
      const [sn, cs] = trig(a);
      cx.push(r * cs);
      cy.push(r * sn);
    }
    const p = resample(...spline(cx, cy));
    if (valid(diff, ...p)) pts = p;
  }
  if (!pts) {
    // shortcut: a plain oval when 60 random shapes fail; has never happened in tests.
    const cx: number[] = [];
    const cy: number[] = [];
    for (let k = 0; k < s.points; k++) {
      const [sn, cs] = trig((k / s.points) * 2 * Math.PI);
      cx.push(s.radius * 1.2 * cs);
      cy.push(s.radius * 0.8 * sn);
    }
    pts = resample(...spline(cx, cy));
  }
  const t = build(diff, pts[0], pts[1], rng);
  if (cache.size > 16) cache.delete(cache.keys().next().value!);
  cache.set(key, t);
  return t;
}

/** Nearest track point to (x, y), searching from `from` a few points back and ahead. */
export function nearest(t: Track, x: number, y: number, from: number, back = 6, ahead = 10): number {
  let best = from;
  let bd = Infinity;
  for (let k = -back; k <= ahead; k++) {
    const i = (((from + k) % t.n) + t.n) % t.n;
    const d = (t.x[i] - x) ** 2 + (t.y[i] - y) ** 2;
    if (d < bd) [bd, best] = [d, i];
  }
  return best;
}

/** Signed distance from the centre line at point i (left of travel positive). */
export const offset = (t: Track, i: number, x: number, y: number) => (y - t.y[i]) * t.tx[i] - (x - t.x[i]) * t.ty[i];
