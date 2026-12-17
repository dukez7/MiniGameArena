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
/** Jump ramps: the kicker's length in points and its lip's height in metres. */
export const RAMP_LEN = 4;
export const RAMP_H = 1.4;
/** Space map: points of open void after each ramp's lip, and how often a meteor spot strikes (ticks). */
export const GAP = 7;
export const METEOR_EVERY = 300;
/** Rail bits per point: a barrier on the left / right edge. */
export const RAIL_L = 1;
export const RAIL_R = 2;

interface Shape { points: number; radius: number; jitter: number; hw: number; minR: number; hills: number; ramps: number }
const SHAPE: Record<DiffKey, Shape> = {
  easy: { points: 9, radius: 120, jitter: 0.4, hw: 9, minR: 18, hills: 5, ramps: 2 },
  medium: { points: 11, radius: 130, jitter: 0.5, hw: 7, minR: 12, hills: 8, ramps: 3 },
  hard: { points: 13, radius: 140, jitter: 0.6, hw: 5.5, minR: 9, hills: 12, ramps: 4 },
};

export interface Pad { i: number; off: number }
export interface Lane { i: number; phase: number }
/** A satellite arm on the `side` edge (1 left, -1 right) at point i, sweeping across the road. */
export interface Arm { i: number; side: number; phase: number }
/** A meteor spot: strikes at ticks ≡ phase (mod METEOR_EVERY). */
export interface Meteor { i: number; off: number; phase: number }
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
  /** Road height at each point, in metres above the sea. */
  z: Float64Array;
  /** Point index where each jump ramp starts; its lip is RAMP_LEN points later, a row of crates follows. */
  ramps: number[];
  length: number;
  /** Space map: a floating deck with gaps, open edges, arms and meteors instead of barrels. */
  space: boolean;
  rail: Uint8Array;
  arms: Arm[];
  meteors: Meteor[];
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

function build(diff: DiffKey, xs: number[], ys: number[], rng: () => number, space: boolean): Track {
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
  // Open edges instead of grass verges: a space deck is wider.
  const hw = SHAPE[diff].hw + (space ? 1.5 : 0);
  const cps = Array.from({ length: CP }, (_, k) => Math.floor((k * n) / CP));
  const t: Track = { diff, hw, n, x: Float64Array.from(xs), y: Float64Array.from(ys), tx, ty, cps, pads: [], boxes: [], crates: [], barrels: [], z: new Float64Array(n), ramps: [], length: n * STEP, space, rail: new Uint8Array(n).fill(RAIL_L | RAIL_R), arms: [], meteors: [] };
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
  // Rolling hills: three long waves around the loop, lifted so the lowest point stays above the sea.
  const waves = [2, 3, 5].map((f, k) => ({ f, a: SHAPE[diff].hills * (space ? 1.6 : 1) * [0.5, 0.3, 0.2][k], ph: rng() * 2 * Math.PI }));
  let low = Infinity;
  for (let i = 0; i < n; i++) {
    let z = 0;
    for (const w of waves) z += w.a * trig((2 * Math.PI * w.f * i) / n + w.ph)[0];
    t.z[i] = z;
    low = Math.min(low, z);
  }
  for (let i = 0; i < n; i++) t.z[i] += 0.6 - low;
  // Jump ramps on straights, best where the road drops away after the lip; crates wait on the landing side.
  const drop = (i: number) => t.z[(i + 30) % n] - t.z[(i + RAMP_LEN) % n];
  // Space jumps fly further: the landing stretch must be straight too.
  const line = (i: number) => straight(i) + (space ? straight(i + 15) + straight(i + 30) : 0);
  const sites = order.filter((i) => i < n - 60).sort((a, b) => line(a) + drop(a) * 0.05 - (line(b) + drop(b) * 0.05) || a - b);
  for (const gap of [22, 14]) for (const i of sites) {
    if (t.ramps.length === SHAPE[diff].ramps) break;
    const far = space ? 30 : 12;
    if (!away(i, gap) || !away(i + far, gap)) continue;
    taken.push(i, i + far);
    t.ramps.push(i);
    if (!space) for (const f of [-0.55, 0, 0.55]) t.crates.push({ i: (i + RAMP_LEN + 6) % n, off: f * hw });
  }
  const [crates, lanes] = space ? [6, 0] : { easy: [4, 0], medium: [6, 1], hard: [8, 2] }[diff];
  for (let tries = 0; t.crates.length < crates + (space ? 0 : 3 * t.ramps.length) && tries < 400; tries++) {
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
  if (space) spaceExtras(t, order, away, taken, rng);
  return t;
}

/** Arms, meteor spots and the rails of a space track: open stretches, but railed at the start, before ramps and on an arm's pivot side. */
function spaceExtras(t: Track, order: number[], away: (i: number, gap: number) => boolean, taken: number[], rng: () => number): void {
  const n = t.n;
  for (const i of order) {
    if (t.arms.length === 2) break;
    if (!away(i, 16)) continue;
    taken.push(i);
    t.arms.push({ i, side: rng() < 0.5 ? 1 : -1, phase: Math.floor(rng() * 240) });
  }
  for (let tries = 0; t.meteors.length < 3 && tries < 800; tries++) {
    const i = 40 + Math.floor(rng() * (n - 65));
    if (!away(i, tries < 400 ? 14 : 6)) continue;
    taken.push(i);
    t.meteors.push({ i, off: (rng() * 2 - 1) * (t.hw - 2), phase: Math.floor(rng() * METEOR_EVERY) });
  }
  for (let a = 0; a < n; a += 40) {
    const v = rng();
    const bits = v < 0.3 ? RAIL_L | RAIL_R : v < 0.65 ? RAIL_L : RAIL_R;
    for (let i = a; i < Math.min(n, a + 40); i++) t.rail[i] = bits;
  }
  const both = (from: number, to: number, bits = RAIL_L | RAIL_R) => {
    for (let i = from; i <= to; i++) t.rail[((i % n) + n) % n] = bits;
  };
  // Only straights are open: every bend keeps both rails.
  for (let i = 0; i < n; i++) {
    let b = 0;
    for (let k = -10; k <= 14; k++) b += Math.abs(turnAt(t, i + k));
    if (b > 0.16) t.rail[i] = RAIL_L | RAIL_R;
  }
  for (const r of t.ramps) both(r - 30, r + RAMP_LEN + GAP + 30);
  for (const m of t.arms) both(m.i - 12, m.i + 12, m.side > 0 ? RAIL_L : RAIL_R);
  both(-12, 24);
}

/** Space map: open void under point i (right after a ramp's lip). */
export function isGap(t: Track, i: number): boolean {
  if (!t.space) return false;
  for (const r of t.ramps) {
    const k = (i - r + t.n) % t.n;
    if (k > RAMP_LEN && k <= RAMP_LEN + GAP) return true;
  }
  return false;
}

/** Road height at (x, y) next to point `i`, ramps included; linear between neighbouring points. */
export function heightAt(t: Track, i: number, x: number, y: number): number {
  const u = ((x - t.x[i]) * t.tx[i] + (y - t.y[i]) * t.ty[i]) / STEP;
  const a = u >= 0 ? i : (i - 1 + t.n) % t.n;
  const b = (a + 1) % t.n;
  const f = u >= 0 ? Math.min(1, u) : Math.max(0, 1 + u);
  const za = t.z[a] + rampLift(t, a);
  return za + (t.z[b] + rampLift(t, b) - za) * f;
}

/** Extra height of a jump ramp under point `i`: rises over RAMP_LEN points to RAMP_H, then drops. */
export function rampLift(t: Track, i: number): number {
  for (const r of t.ramps) {
    const k = (i - r + t.n) % t.n;
    if (k <= RAMP_LEN) return (RAMP_H * k) / RAMP_LEN;
  }
  return 0;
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

export const isSpace = (diff: DiffKey, seed: number) => diff === 'hard' && mulberry32(seed ^ 0x5bace)() < 0.5;

export function makeTrack(diff: DiffKey, seed: number): Track {
  const key = `${diff}:${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const rng = mulberry32(seed ^ 0x5eed);
  const space = isSpace(diff, seed);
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
  const t = build(diff, pts[0], pts[1], rng, space);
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
