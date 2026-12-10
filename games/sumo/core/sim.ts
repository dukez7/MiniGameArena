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
export const BLAST_R = 28;
export const BOMB_R = 5;
export const BOMB_FALL = 30;
export const BOMB_FUSE = 60;
const BOMB_FIRST = 240;
const BOMB_GAP = 180;
const BOMB_GAP_SPREAD = 91;
const BOMB_SPOT = 0.7;
const BOMB_FRICTION = 0.9;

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
/** A sonic bomb: falls for BOMB_FALL ticks (no contact), then rests on the floor until `boom`. */
export interface Bomb { id: number; x: number; y: number; vx: number; vy: number; boom: number; kicker: number }
export interface Match {
  tick: number; limitTicks: number; diff: DiffKey; r: number; blobs: Blob[];
  seed: number; bombs: Bomb[]; nextBomb: number; bombN: number;
}
/** Per blob: x·10, y·10, facing dir, flags (1 dead, 2 dashing, 4 dash cooling down; bits 3+: KO'd by blob n-1, 0 = nobody). */
/** `k`, per bomb: id, x·10, y·10, ticks to boom, kicker+1. */
export interface Snap { tick: number; r: number; b: number[]; k: number[] }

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
  return { tick: 0, limitTicks: Math.round((limitSec * 1000) / TICK_MS), diff, r: FLOOR_R, blobs, seed, bombs: [], nextBomb: diff === 'hard' ? BOMB_FIRST : Infinity, bombN: 0 };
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
  explode(m);
  moveBombs(m, live);
  m.r = floorRadius(m.diff, m.tick, m.limitTicks);
  m.bombs = m.bombs.filter((b) => !landed(m, b) || Math.hypot(b.x, b.y) <= m.r);
  if (m.tick >= m.nextBomb) dropBomb(m);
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

const landed = (m: Match, b: Bomb) => m.tick >= b.boom - BOMB_FUSE;

function dropBomb(m: Match): void {
  const rnd = mulberry32(m.seed * 31 + m.bombN * 7919 + 1);
  const a = rnd() * Math.PI * 2;
  const d = Math.sqrt(rnd()) * m.r * BOMB_SPOT;
  m.bombs.push({ id: m.bombN++, x: Math.cos(a) * d, y: Math.sin(a) * d, vx: 0, vy: 0, boom: m.tick + BOMB_FALL + BOMB_FUSE, kicker: -1 });
  m.nextBomb = m.tick + BOMB_GAP + Math.floor(rnd() * BOMB_GAP_SPREAD);
}

/** Bombs due this tick blow live blobs and resting bombs in range outward; only a kicked bomb gives KO credit. */
function explode(m: Match): void {
  const due = m.bombs.filter((b) => m.tick >= b.boom);
  if (!due.length) return;
  m.bombs = m.bombs.filter((b) => m.tick < b.boom);
  for (const bomb of due) {
    const push = (o: { x: number; y: number; vx: number; vy: number }) => {
      const dx = o.x - bomb.x;
      const dy = o.y - bomb.y;
      const d = Math.hypot(dx, dy);
      if (d >= BLAST_R) return false;
      const [nx, ny] = d === 0 ? [1, 0] : [dx / d, dy / d];
      const k = 3 + 5 * (1 - d / BLAST_R);
      o.vx += nx * k;
      o.vy += ny * k;
      return true;
    };
    m.blobs.forEach((b, i) => {
      if (!b.dead && push(b)) Object.assign(b, { lastHit: bomb.kicker === i ? -1 : bomb.kicker, lastHitTick: m.tick });
    });
    for (const o of m.bombs) if (landed(m, o)) push(o);
  }
}

function moveBombs(m: Match, live: Blob[]): void {
  for (const bomb of m.bombs) {
    if (!landed(m, bomb)) continue;
    bomb.x += bomb.vx;
    bomb.y += bomb.vy;
    bomb.vx *= BOMB_FRICTION;
    bomb.vy *= BOMB_FRICTION;
    for (const b of live) {
      let nx = bomb.x - b.x;
      let ny = bomb.y - b.y;
      const d = Math.hypot(nx, ny);
      if (d >= BLOB_R + BOMB_R) continue;
      [nx, ny] = d === 0 ? [1, 0] : [nx / d, ny / d];
      const over = (BLOB_R + BOMB_R - d) / 2;
      b.x -= nx * over;
      b.y -= ny * over;
      bomb.x += nx * over;
      bomb.y += ny * over;
      const closing = (b.vx - bomb.vx) * nx + (b.vy - bomb.vy) * ny;
      if (closing > 0) {
        const j = ((1 + BOUNCE) * closing) / 2;
        bomb.vx += nx * (j + (b.dashT > 0 ? DASH_BONUS : 0));
        bomb.vy += ny * (j + (b.dashT > 0 ? DASH_BONUS : 0));
        b.vx -= nx * j;
        b.vy -= ny * j;
      }
      bomb.kicker = m.blobs.indexOf(b);
    }
  }
}

export const aliveCount = (m: Match) => m.blobs.filter((b) => !b.dead).length;

export function snapshot(m: Match): Snap {
  const b: number[] = [];
  for (const p of m.blobs) b.push(Math.round(p.x * 10), Math.round(p.y * 10), p.dir, (p.dead ? 1 : 0) | (p.dashT > 0 ? 2 : 0) | (p.dashCd > 0 ? 4 : 0) | ((p.koBy + 1) << 3));
  const k: number[] = [];
  for (const o of m.bombs) k.push(o.id, Math.round(o.x * 10), Math.round(o.y * 10), o.boom - m.tick, o.kicker + 1);
  return { tick: m.tick, r: Math.round(m.r * 10) / 10, b, k };
}

/** Chases the nearest blob, backs off from the edge, dashes when close and safe. Works from a snapshot. */
export function autopilot(s: Snap, i: number): Input {
  const at = (k: number) => [s.b[k * 4] / 10, s.b[k * 4 + 1] / 10, s.b[k * 4 + 3]] as const;
  const [x, y, flags] = at(i);
  if (flags & 1) return { dir: IDLE, dash: false };
  const d = Math.hypot(x, y);
  if (d > s.r - 18) return { dir: toDir(-x, -y), dash: false };
  for (let j = 0; j < s.k.length; j += 5) {
    const [bx, by] = [s.k[j + 1] / 10, s.k[j + 2] / 10];
    if (s.k[j + 3] <= BOMB_FUSE && Math.hypot(x - bx, y - by) < BLAST_R + 4) return { dir: toDir(x - bx, y - by), dash: false };
  }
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
