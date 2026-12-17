// Sunset Drift: a deterministic 60 Hz arcade kart on a flat seeded track, shared by the page, the server judge and the bots.
// One Run is one player's round: race `goal` laps. Inputs are the held keys as a mask, sent when it changes, plus USE.
// Other racers reach a run only through the room's event log (missile hits, oil traps), which the server writes.
import { mulberry32 } from '../../liquid/core/generator.ts';
import type { DiffKey } from '../../liquid/core/types.ts';
import { CP, makeTrack, nearest, offset, VERGE, type Lane, type Track } from './track.ts';

export const TICK_MS = 1000 / 60;
export const LEFT = 1;
export const RIGHT = 2;
export const BRAKE = 4;
export const DRIFT = 8;
export const MAX_MASK = 15;
/** Action SENS + s (s = 1..10) sets the steering sensitivity: how fast the yaw follows the keys, never the most it turns. */
export const SENS = 16;
export const SENS_DEFAULT = 5;
/** Spends the held item. */
export const USE = SENS + 11;
export const MAX_ACTION = USE;
export type Input = [number, number];

export const BOOST = 1;
export const SHIELD = 2;
export const MISSILE = 3;
export const TRAP = 4;
/** Room event: [tick, kind, from slot, target slot, x·10, y·10]. HIT: a missile lands on `target`. TRAP: oil at (x, y), live from `tick`. */
export type Ev = number[];
export const EV_HIT = 0;
export const EV_TRAP = 1;
/** A missile lands this long after it is fired; a trap is live this long after it is dropped, and for TRAP_LIFE ticks. */
export const MISSILE_TICKS = 60;
export const TRAP_ARM = 30;
export const TRAP_LIFE = 900;
export const STUN_TICKS = 45;
const ITEM_BOOST = 90;
const SHIELD_TICKS = 360;
const BOX_BACK = 120;
const BOX_R = 1.8;
const CRATE_R = 1.7;
const BARREL_R = 1.5;
const TRAP_R = 2.2;

/** Top speed in m/tick (0.6 = 36 m/s), and while boosting. */
export const VMAX = 0.6;
export const VBOOST = 0.82;
const ACCEL = 0.028;
const BRAKING = 0.02;
/** Most yaw per tick with grip, and in a drift steering into it / out of it. */
const TURN = 0.046;
const DRIFT_IN = 0.07;
const DRIFT_OUT = 0.018;
/** How fast the yaw rate follows the keys, by sensitivity 1..10 (5 = 0.31). */
export const yawFollow = (sens: number) => 0.08 + ((sens - 1) * 0.52) / 9;
const DRIFT_MIN = 0.28;
/** Drift charge (2 a tick steering into the drift, 1 otherwise) for boost levels 1..3, and each level's boost ticks. */
export const CHARGE = [70, 160, 280];
const BOOST_TICKS = [40, 70, 100];
const PAD_TICKS = 60;
/** Sideways speed kept per tick: low = on rails. */
const GRIP: Record<DiffKey, number> = { easy: 0.6, medium: 0.65, hard: 0.72 };

export interface Run {
  diff: DiffKey;
  seed: number;
  /** Laps to race. */
  goal: number;
  track: Track;
  tick: number;
  keys: number;
  /** Steering sensitivity, 1..10. */
  sens: number;
  x: number;
  y: number;
  /** Unit heading. */
  hx: number;
  hy: number;
  /** Yaw rate, radians a tick (left positive). */
  yaw: number;
  vx: number;
  vy: number;
  /** Nearest track point. */
  seg: number;
  /** Checkpoints passed; laps done = floor(cp / CP). */
  cp: number;
  /** Drift direction (1 left, -1 right, 0 none) and its charge. */
  drift: number;
  charge: number;
  boost: number;
  /** Ticks of the last boost start, pad hit and wall hit, for the page's effects. */
  boostAt: number;
  padAt: number;
  wallAt: number;
  /** Pad the car is on, so one pass boosts once. */
  onPad: number;
  offroad: boolean;
  lapTicks: number[];
  doneAt: number;
  /** Racer slot in the room, and the room's event log (shared, sorted by tick). */
  slot: number;
  events: Ev[];
  item: number;
  itemAt: number;
  pickups: number;
  /** Ticks left of shield and of spin-out (no control). */
  shield: number;
  stun: number;
  /** Ticks of the last spin-out and of the last hit a shield took, for the page. */
  hitAt: number;
  blockAt: number;
  /** Tick each box is back for this car. */
  boxAt: number[];
  cratesGone: boolean[];
  barrelHit: number[];
  /** Traps that already caught this car, as tick·64 + owner slot. */
  trapsHit: number[];
  /** Missiles and traps this car fired, for the server to turn into events. */
  used: Used[];
}
export interface Used { tick: number; item: number; x: number; y: number }

export function createRun(diff: DiffKey, seed: number, goal: number, slot = 0, events: Ev[] = []): Run {
  const t = makeTrack(diff, seed);
  return {
    slot, events, item: 0, itemAt: -1, pickups: 0, shield: 0, stun: 0, hitAt: -1, blockAt: -1,
    boxAt: t.boxes.map(() => 0), cratesGone: t.crates.map(() => false), barrelHit: t.barrels.map(() => -999), trapsHit: [], used: [],
    diff, seed, goal, track: t, tick: 0, keys: 0, sens: SENS_DEFAULT,
    x: t.x[0], y: t.y[0], hx: t.tx[0], hy: t.ty[0], yaw: 0, vx: 0, vy: 0, seg: 0, cp: 0,
    drift: 0, charge: 0, boost: 0, boostAt: -1, padAt: -1, wallAt: -1, onPad: -1, offroad: false, lapTicks: [], doneAt: -1,
  };
}

export const level = (charge: number) => CHARGE.filter((c) => charge >= c).length;
export const speed = (r: Run) => Math.sqrt(r.vx * r.vx + r.vy * r.vy);
export const runOver = (r: Run) => r.doneAt >= 0;
/** Progress in laps, in steps of one checkpoint. */
export const progress = (r: Run) => Math.min(r.cp / CP, r.goal);

/** Item for a racer's n-th pickup: the same sequence for everyone in the round. */
export function itemFor(seed: number, n: number): number {
  const v = mulberry32(((seed ^ 0x17e3) + n * 0x9e37) | 0)() * 100;
  return v < 35 ? BOOST : v < 60 ? SHIELD : v < 80 ? MISSILE : TRAP;
}

/** Where a lane's barrel is at a tick: it rolls kerb to kerb and back every 240 ticks. */
export function barrelAt(t: Track, lane: Lane, tick: number): { i: number; off: number } {
  const u = (tick + lane.phase) % 240;
  const w = t.hw + 1;
  return { i: lane.i, off: -w + (2 * w * (u < 120 ? u : 240 - u)) / 120 };
}

/** Progress along the race, for places: higher is further ahead; a finished run beats every unfinished one. */
export function standing(r: Run): number {
  const t = r.track;
  if (r.doneAt >= 0) return 1e9 - r.doneAt;
  return r.cp * t.n + ((r.seg - t.cps[r.cp % CP] + t.n) % t.n);
}

/** Laps that fit in ~65% of the round at a typical pace (lap length from the seed's track). */
export function goalFor(diff: DiffKey, seed: number, limitSec: number): number {
  const pace = { easy: 0.44, medium: 0.4, hard: 0.36 }[diff];
  const lapSec = makeTrack(diff, seed).length / pace / 60;
  return Math.max(1, Math.round((limitSec * 0.65) / lapSec));
}

export function applyInput(r: Run, action: number): void {
  if (runOver(r)) return;
  if (action === USE) {
    useItem(r);
    return;
  }
  if (action >= SENS) r.sens = Math.max(1, Math.min(10, action - SENS));
  else r.keys = action & MAX_MASK;
}

function useItem(r: Run): void {
  const it = r.item;
  if (!it || r.stun > 0) return;
  r.item = 0;
  if (it === BOOST) startBoost(r, ITEM_BOOST);
  else if (it === SHIELD) r.shield = SHIELD_TICKS;
  else if (it === TRAP) r.used.push({ tick: r.tick, item: it, x: r.x - r.hx * 2.5, y: r.y - r.hy * 2.5 });
  else r.used.push({ tick: r.tick, item: it, x: r.x, y: r.y });
}

/** A missile, trap, crate or barrel: the shield takes it, else the kart spins out. */
function hit(r: Run): void {
  if (r.shield > 0) {
    r.shield = 0;
    r.blockAt = r.tick;
    return;
  }
  r.stun = STUN_TICKS;
  r.hitAt = r.tick;
  r.vx *= 0.35;
  r.vy *= 0.35;
  r.drift = 0;
  r.charge = 0;
  r.boost = 0;
}

/** Boxes, crates, barrels and traps near the kart. */
function touch(r: Run): void {
  const t = r.track;
  const close = (i: number, off: number, rad: number) => {
    const k = (i - r.seg + t.n) % t.n;
    if (k > 4 && k < t.n - 4) return false;
    const dx = t.x[i] - t.ty[i] * off - r.x;
    const dy = t.y[i] + t.tx[i] * off - r.y;
    return dx * dx + dy * dy < rad * rad;
  };
  t.boxes.forEach((b, k) => {
    if (r.boxAt[k] > r.tick || !close(b.i, b.off, BOX_R)) return;
    r.boxAt[k] = r.tick + BOX_BACK;
    if (r.item) return;
    r.item = itemFor(r.seed, r.pickups++);
    r.itemAt = r.tick;
  });
  t.crates.forEach((c, k) => {
    if (r.cratesGone[k] || !close(c.i, c.off, CRATE_R)) return;
    r.cratesGone[k] = true;
    if (r.boost <= 0) hit(r);
  });
  t.barrels.forEach((lane, k) => {
    const b = barrelAt(t, lane, r.tick);
    if (r.tick - r.barrelHit[k] < 60 || !close(b.i, b.off, BARREL_R)) return;
    r.barrelHit[k] = r.tick;
    hit(r);
  });
  for (const e of r.events) {
    if (e[1] !== EV_TRAP || e[2] === r.slot || r.tick < e[0] || r.tick >= e[0] + TRAP_LIFE) continue;
    const key = e[0] * 64 + e[2];
    const dx = e[4] / 10 - r.x;
    const dy = e[5] / 10 - r.y;
    if (dx * dx + dy * dy >= TRAP_R * TRAP_R || r.trapsHit.includes(key)) continue;
    r.trapsHit.push(key);
    hit(r);
  }
}

/**
 * Server side: the event a missile or trap makes. A missile goes to the racer just ahead (the leader's to the one
 * just behind); with nobody else racing it is lost. `mine` and the rivals' places are `standing` values.
 */
export function eventFor(use: Used, slot: number, mine: number, rivals: { slot: number; standing: number }[]): Ev | null {
  if (use.item === TRAP) return [use.tick + TRAP_ARM, EV_TRAP, slot, -1, Math.round(use.x * 10), Math.round(use.y * 10)];
  const ahead = rivals.filter((o) => o.standing > mine).sort((a, b) => a.standing - b.standing)[0];
  const target = ahead ?? rivals.filter((o) => o.standing <= mine).sort((a, b) => b.standing - a.standing)[0];
  return target ? [use.tick + MISSILE_TICKS, EV_HIT, slot, target.slot, 0, 0] : null;
}

/** A fresh run with the same slot and event log, replayed to `untilTick`: used when an event lands in a run's past. */
export function rebuild(r: Run, inputs: readonly Input[], untilTick: number): Run {
  const n = createRun(r.diff, r.seed, r.goal, r.slot, r.events);
  advance(n, inputs, 0, untilTick);
  return n;
}

function startBoost(r: Run, ticks: number): void {
  r.boost = Math.max(r.boost, ticks);
  r.boostAt = r.tick;
}

export function step(r: Run): void {
  if (runOver(r)) return;
  r.tick++;
  if (r.stun > 0) r.stun--;
  if (r.shield > 0) r.shield--;
  for (const e of r.events) if (e[0] === r.tick && e[1] === EV_HIT && e[3] === r.slot) hit(r);
  const t = r.track;
  const { hx, hy } = r;
  let f = r.vx * hx + r.vy * hy;
  let l = r.vy * hx - r.vx * hy;
  const keys = r.stun > 0 ? 0 : r.keys;
  const steer = (keys & LEFT ? 1 : 0) - (keys & RIGHT ? 1 : 0);
  const held = (keys & DRIFT) !== 0;

  if (!r.drift && held && steer && f > DRIFT_MIN) {
    r.drift = steer;
    r.charge = 0;
  } else if (r.drift && (!held || f < DRIFT_MIN * 0.6)) {
    const lv = level(r.charge);
    if (lv && held === false) startBoost(r, BOOST_TICKS[lv - 1]);
    r.drift = 0;
    r.charge = 0;
  }
  if (r.drift) r.charge += steer === r.drift ? 2 : 1;

  if (r.boost > 0) r.boost--;
  const top = (r.boost > 0 ? VBOOST : VMAX) * (r.offroad ? 0.6 : 1);
  if (r.stun > 0) f *= 0.96;
  else if (keys & BRAKE) f = Math.max(0, f - BRAKING);
  else if (f < top) f = Math.min(top, f + ACCEL * (1 - (0.6 * f) / VBOOST));
  if (f > top) f -= (f - top) * 0.04;
  l *= r.drift ? 0.88 : r.offroad ? 0.75 : GRIP[r.diff];
  if (r.drift) f *= 0.999;

  // Velocity stays in the old frame while the nose turns: the gap is the slide.
  r.vx = f * hx - l * hy;
  r.vy = f * hy + l * hx;
  const grip = Math.max(0.3, Math.min(1, f / 0.12));
  const want = r.drift ? grip * (steer === r.drift ? DRIFT_IN : steer ? DRIFT_OUT : (DRIFT_IN + DRIFT_OUT) / 2) * r.drift : grip * TURN * steer;
  r.yaw += (want - r.yaw) * yawFollow(r.sens);
  const turn = r.yaw;
  if (turn) {
    const t2 = turn * turn;
    const s = turn * (1 - t2 / 6);
    const c = 1 - (t2 / 2) * (1 - t2 / 12);
    const nx = hx * c - hy * s;
    const ny = hx * s + hy * c;
    const len = Math.sqrt(nx * nx + ny * ny);
    r.hx = nx / len;
    r.hy = ny / len;
  }
  r.x += r.vx;
  r.y += r.vy;

  r.seg = nearest(t, r.x, r.y, r.seg);
  const i = r.seg;
  const d = offset(t, i, r.x, r.y);
  r.offroad = Math.abs(d) > t.hw;
  const over = Math.abs(d) - (t.hw + VERGE);
  if (over > 0) {
    const sg = Math.sign(d);
    const nx = -t.ty[i];
    const ny = t.tx[i];
    r.x -= sg * over * nx;
    r.y -= sg * over * ny;
    const vn = r.vx * nx + r.vy * ny;
    if (vn * sg > 0) {
      r.vx -= 1.2 * vn * nx;
      r.vy -= 1.2 * vn * ny;
    }
    r.vx *= 0.985;
    r.vy *= 0.985;
    r.wallAt = r.tick;
  }

  touch(r);

  const pad = t.pads.findIndex((p) => ((i - p.i + t.n) % t.n) < 3 && Math.abs(d - p.off) < 2.5);
  if (pad >= 0 && pad !== r.onPad) {
    startBoost(r, PAD_TICKS);
    r.padAt = r.tick;
  }
  r.onPad = pad;

  const next = t.cps[(r.cp + 1) % CP];
  if ((i - next + t.n) % t.n < 10) {
    r.cp++;
    if (r.cp % CP === 0) r.lapTicks.push(r.tick);
    if (r.cp >= r.goal * CP) r.doneAt = r.tick;
  }
}

/** Steps `r` up to `untilTick` applying inputs from `idx` on; returns the next input index. */
export function advance(r: Run, inputs: readonly Input[], idx: number, untilTick: number): number {
  for (;;) {
    while (idx < inputs.length && inputs[idx][0] <= r.tick) applyInput(r, inputs[idx++][1]);
    if (runOver(r) || r.tick >= untilTick) return idx;
    step(r);
  }
}

/** Keys a driver would hold now: aims at a point ahead, drifts through sharp corners. `skill` 0..1 (bots, e2e, debug). */
export function autopilot(r: Run, skill = 1): number {
  const t = r.track;
  const v = speed(r);
  const look = (r.seg + 5 + Math.round(v * 14)) % t.n;
  let aim = 0;
  t.crates.forEach((c, k) => {
    const ahead = (c.i - r.seg + t.n) % t.n;
    if (r.cratesGone[k] || ahead < 2 || ahead > 24) return;
    aim = Math.max(1 - t.hw, Math.min(t.hw - 1, c.off > 0 ? c.off - 3.8 : c.off + 3.8));
  });
  const dx = t.x[look] - t.ty[look] * aim - r.x;
  const dy = t.y[look] + t.tx[look] * aim - r.y;
  const dl = Math.sqrt(dx * dx + dy * dy) || 1;
  const side = (r.hx * dy - r.hy * dx) / dl;
  let bend = 0;
  for (let k = 0; k < 18; k++) {
    const a = (r.seg + 4 + k) % t.n;
    const b = (a + 1) % t.n;
    bend += t.tx[a] * t.ty[b] - t.ty[a] * t.tx[b];
  }
  let keys = side > 0.06 ? LEFT : side < -0.06 ? RIGHT : 0;
  const sharp = Math.abs(bend) > 0.55 - 0.15 * skill;
  if (skill > 0.3 && (r.drift ? Math.abs(bend) > 0.25 && Math.sign(bend) === r.drift && side * r.drift > -0.15 : sharp && v > 0.42)) {
    keys |= DRIFT;
    // Into the drift to start it; after that the aim decides, so the car does not spin.
    if (!r.drift) keys = DRIFT | (bend > 0 ? LEFT : RIGHT);
  }
  if (Math.abs(bend) > 0.9 && v > 0.42) keys |= BRAKE;
  return keys;
}

/** Whether a driver would use the held item now: at once, except a shield waits for an incoming missile (or 4 s). */
export function wantsItem(r: Run): boolean {
  if (!r.item || r.stun > 0 || r.tick - r.itemAt < 20) return false;
  if (r.item !== SHIELD) return true;
  return r.tick - r.itemAt > 240 || r.events.some((e) => e[1] === EV_HIT && e[3] === r.slot && e[0] > r.tick && e[0] - r.tick < 40);
}

/** Drives `r` with the autopilot up to `untilTick`; returns the input log. */
export function autoplay(r: Run, untilTick: number, log: Input[] = [], skill = 1): Input[] {
  while (!runOver(r) && r.tick < untilTick) {
    const k = autopilot(r, skill);
    if (k !== r.keys) {
      log.push([r.tick, k]);
      applyInput(r, k);
    }
    if (wantsItem(r)) {
      log.push([r.tick, USE]);
      applyInput(r, USE);
    }
    step(r);
  }
  return log;
}
