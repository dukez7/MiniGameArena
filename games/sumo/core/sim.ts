// Neon Sumo: everyone on one shrinking disc, bump the others off. Runs on the server only, 30 Hz.
import type { DiffKey } from '../../liquid/core/types.ts';

export const TICK_MS = 1000 / 30;
export const IDLE = -1;
export const DIRS = 16;
export const FLOOR_R = 100;
export const BLOB_R = 6;
const SPAWN_R = 60;
const DASH_KICK = 4;
const DASH_TICKS = 6;
const DASH_CD = 45;
const DASH_BONUS = 2.5;
const BOUNCE = 0.9;
const KO_TICKS = 60;
const FULL_UNTIL = 0.2;

const TUNING: Record<DiffKey, { accel: number; friction: number; minR: number; minAt: number }> = {
  easy: { accel: 0.25, friction: 0.88, minR: 30, minAt: 0.85 },
  medium: { accel: 0.25, friction: 0.88, minR: 24, minAt: 0.85 },
  hard: { accel: 0.22, friction: 0.91, minR: 18, minAt: 0.75 },
};

export interface Input { dir: number; dash: boolean }
export interface Blob {
  x: number; y: number; vx: number; vy: number;
  dir: number; dashCd: number; dashT: number;
  dead: boolean; deadTick: number; ko: number;
  /** Who got the KO when this blob fell, or -1. */
  koBy: number;
  lastHit: number; lastHitTick: number;
}
export interface Match { tick: number; limitTicks: number; diff: DiffKey; r: number; blobs: Blob[] }
/** Per blob: x·10, y·10, facing dir, flags (1 dead, 2 dashing, 4 dash cooling down; bits 3+: KO'd by blob n-1, 0 = nobody). */
export interface Snap { tick: number; r: number; b: number[] }

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const toDir = (x: number, y: number) => ((Math.round(Math.atan2(y, x) / (Math.PI / 8)) % DIRS) + DIRS) % DIRS;

export function createMatch(diff: DiffKey, seed: number, n: number, limitSec: number): Match {
  const rnd = mulberry32(seed);
  const slots = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }
  const blobs = slots.map((s): Blob => {
    const a = (s / n) * Math.PI * 2;
    const x = Math.cos(a) * SPAWN_R;
    const y = Math.sin(a) * SPAWN_R;
    return { x, y, vx: 0, vy: 0, dir: toDir(-x, -y), dashCd: 0, dashT: 0, dead: false, deadTick: -1, ko: 0, koBy: -1, lastHit: -1, lastHitTick: -1 };
  });
  return { tick: 0, limitTicks: Math.round((limitSec * 1000) / TICK_MS), diff, r: FLOOR_R, blobs };
}

export function floorRadius(diff: DiffKey, tick: number, limitTicks: number): number {
  const { minR, minAt } = TUNING[diff];
  const f = (tick / limitTicks - FULL_UNTIL) / (minAt - FULL_UNTIL);
  return f <= 0 ? FLOOR_R : f >= 1 ? minR : FLOOR_R - (FLOOR_R - minR) * f;
}

/** Advances one tick; returns the blobs that fell off on it. */
export function step(m: Match, inputs: readonly Input[]): number[] {
  const { accel, friction } = TUNING[m.diff];
  m.tick++;
  const live = m.blobs.filter((b) => !b.dead);
  m.blobs.forEach((b, i) => {
    if (b.dead) return;
    const inp = inputs[i] ?? { dir: IDLE, dash: false };
    if (b.dashCd > 0) b.dashCd--;
    if (b.dashT > 0) b.dashT--;
    if (inp.dir >= 0 && inp.dir < DIRS) {
      b.dir = inp.dir;
      const a = (inp.dir * Math.PI) / 8;
      b.vx += Math.cos(a) * accel;
      b.vy += Math.sin(a) * accel;
      if (inp.dash && b.dashCd === 0) {
        b.vx += Math.cos(a) * DASH_KICK;
        b.vy += Math.sin(a) * DASH_KICK;
        b.dashT = DASH_TICKS;
        b.dashCd = DASH_CD;
      }
    }
    b.vx *= friction;
    b.vy *= friction;
    b.x += b.vx;
    b.y += b.vy;
  });
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) collide(m, live[i], live[j]);
  }
  m.r = floorRadius(m.diff, m.tick, m.limitTicks);
  const fell: number[] = [];
  m.blobs.forEach((b, i) => {
    if (b.dead || Math.hypot(b.x, b.y) <= m.r) return;
    b.dead = true;
    b.deadTick = m.tick;
    b.vx = b.vy = 0;
    if (b.lastHit >= 0 && m.tick - b.lastHitTick <= KO_TICKS) {
      m.blobs[b.lastHit].ko++;
      b.koBy = b.lastHit;
    }
    fell.push(i);
  });
  return fell;
}

function collide(m: Match, a: Blob, b: Blob): void {
  let nx = b.x - a.x;
  let ny = b.y - a.y;
  const d = Math.hypot(nx, ny);
  if (d >= BLOB_R * 2) return;
  if (d === 0) [nx, ny] = [1, 0];
  else [nx, ny] = [nx / d, ny / d];
  const push = (BLOB_R * 2 - d) / 2;
  a.x -= nx * push;
  a.y -= ny * push;
  b.x += nx * push;
  b.y += ny * push;
  const closing = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
  if (closing > 0) {
    const j = ((1 + BOUNCE) * closing) / 2;
    a.vx -= nx * j;
    a.vy -= ny * j;
    b.vx += nx * j;
    b.vy += ny * j;
    if (a.dashT > 0) [b.vx, b.vy] = [b.vx + nx * DASH_BONUS, b.vy + ny * DASH_BONUS];
    if (b.dashT > 0) [a.vx, a.vy] = [a.vx - nx * DASH_BONUS, a.vy - ny * DASH_BONUS];
  }
  const ia = m.blobs.indexOf(a);
  const ib = m.blobs.indexOf(b);
  Object.assign(a, { lastHit: ib, lastHitTick: m.tick });
  Object.assign(b, { lastHit: ia, lastHitTick: m.tick });
}

export const aliveCount = (m: Match) => m.blobs.filter((b) => !b.dead).length;

export function snapshot(m: Match): Snap {
  const b: number[] = [];
  for (const p of m.blobs) b.push(Math.round(p.x * 10), Math.round(p.y * 10), p.dir, (p.dead ? 1 : 0) | (p.dashT > 0 ? 2 : 0) | (p.dashCd > 0 ? 4 : 0) | ((p.koBy + 1) << 3));
  return { tick: m.tick, r: Math.round(m.r * 10) / 10, b };
}

/** Chases the nearest blob, backs off from the edge, dashes when close and safe. Works from a snapshot. */
export function autopilot(s: Snap, i: number): Input {
  const at = (k: number) => [s.b[k * 4] / 10, s.b[k * 4 + 1] / 10, s.b[k * 4 + 3]] as const;
  const [x, y, flags] = at(i);
  if (flags & 1) return { dir: IDLE, dash: false };
  const d = Math.hypot(x, y);
  if (d > s.r - 18) return { dir: toDir(-x, -y), dash: false };
  let best = -1;
  let bd = Infinity;
  for (let k = 0; k < s.b.length / 4; k++) {
    const [ox, oy, of] = at(k);
    const dd = Math.hypot(ox - x, oy - y);
    if (k !== i && !(of & 1) && dd < bd) [best, bd] = [k, dd];
  }
  if (best < 0) return { dir: toDir(-x, -y), dash: false };
  const [tx, ty] = at(best);
  return { dir: toDir(tx - x, ty - y), dash: bd < 22 && d < s.r * 0.6 && !(flags & 4) };
}
