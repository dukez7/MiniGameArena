// Sunset Drift: a deterministic 60 Hz arcade kart on a seeded track with hills and jump ramps, shared by the page, the server judge and the bots.
// One Run is one player's round: race `goal` laps. Inputs are the held keys as a mask, sent when it changes, plus USE.
// Other racers reach a run only through the room's event log (missile hits, oil traps), which the server writes.
import { mulberry32 } from '../../liquid/core/generator.ts';
import type { DiffKey } from '../../liquid/core/types.ts';
import {
  CP, GAP, heightAt, isGap, makeTrack, METEOR_EVERY, nearest, offset, RAIL_L, RAIL_R, RAMP_H, RAMP_LEN, STEP, trig, VERGE,
  type Arm, type Lane, type Meteor, type Track,
} from './track.ts';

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
/** Space items. */
export const WARP = 5;
export const HOP = 6;
export const FREEZE = 7;
export const HOLE = 8;
export const WAVE = 9;
/** Both maps, never for the leader: trade places with the racer just ahead. */
export const SWAP = 10;
/** Room event: [tick, kind, from slot, target slot, x·10, y·10]. HIT: a missile lands on `target`. TRAP: oil at (x, y), live from `tick`. */
export type Ev = number[];
export const EV_HIT = 0;
export const EV_TRAP = 1;
/** FREEZE: `target` frozen from `tick`. HOLE: a black hole at (x, y), live from `tick`. WAVE: a shockwave from (x, y) at `tick`. */
export const EV_FREEZE = 2;
export const EV_HOLE = 3;
export const EV_WAVE = 4;
/** [T, EV_SWAP, from, target or -1, 0, 0]: a swap lands at T; the target is warned until then. */
export const EV_SWAP = 5;
/** [T, EV_PLACE, slot, cp, point, offset·10]: the server's answer to a swap, where a racer comes out at T. */
export const EV_PLACE = 6;
/** [tick, EV_REROLL, slot, 0, 0, 0]: the leader's swap pickup at that tick is a boost (space: a warp) instead. */
export const EV_REROLL = 7;
/** `Used.item` of a swap pickup, so the server can reroll it for the leader. */
export const PICKED_SWAP = 31;
export const PORT_TICKS = 120;
/** A racer whose place has not come yet waits this long, then comes back where it was. */
const PORT_WAIT = 60;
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
/** Space: ticks floating away before the respawn, and the blinking safety after it. */
export const LOST_TICKS = 120;
export const SAFE_TICKS = 60;
export const FREEZE_FLY = 20;
export const FREEZE_TICKS = 72;
export const HOLE_ARM = 20;
export const HOLE_LIFE = 300;
export const HOLE_R = 12;
const HOLE_CORE = 1.8;
const HOLE_PULL = 0.03;
export const WAVE_DELAY = 8;
export const WAVE_R = 15;
const WAVE_PUSH = 0.45;
/** Warp distance in points; jet hop lift (m/tick). */
export const WARP_PTS = 15;
const HOP_VZ = 0.11;
/** Satellite arm: sweep period, reach past the far edge, and how close counts as a hit. */
export const ARM_EVERY = 240;
const ARM_HIT = 1.3;
const ARM_PUSH = 0.42;
export const METEOR_R = 3.2;
/** Space: a wheel this far past an open edge loses the deck's pull; a rail stands this far out. */
export const EDGE = 0.9;
export const RAIL = 0.6;
/** Height of the space rails' top: a kart flying higher passes over them. */
export const RAIL_TOP = 1.15;

/** Top speed in m/tick (0.6 = 36 m/s), and while boosting. */
export const VMAX = 0.6;
export const VBOOST = 0.82;
const ACCEL = 0.028;
const BRAKING = 0.02;
/** Most yaw per tick with grip, and in a drift steering into it / out of it. */
const TURN = 0.036;
const DRIFT_IN = 0.07;
const DRIFT_OUT = 0.018;
/** How fast the yaw rate follows the keys, by sensitivity 1..10 (5 = 0.31). */
export const yawFollow = (sens: number) => 0.08 + ((sens - 1) * 0.52) / 9;
const DRIFT_MIN = 0.28;
/** Drift charge (2 a tick steering into the drift, 1 otherwise) for boost levels 1..3, and each level's boost ticks. */
export const CHARGE = [70, 160, 280];
const BOOST_TICKS = [40, 70, 100];
const PAD_TICKS = 60;
/** Gravity in metres per tick², the share of a ramp's rise the kart keeps as lift, and the slope's pull on top speed. */
const GRAVITY = 0.006;
const SPACE_GRAVITY = 0.0036;
const LAUNCH = 1;
const HILL = 0.8;
/** A landing within this slide (lateral over forward speed) earns a short boost; a worse one costs speed. */
const LAND_SLIDE = 0.25;
const LAND_BOOST = 25;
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
  /** Off a jump ramp: the kart's height (m) and climb per tick; `air` is its height above the road, 0 on the ground. */
  flying: boolean;
  alt: number;
  vz: number;
  air: number;
  /** Ticks of the last take-off and landing, for the page. */
  jumpAt: number;
  landAt: number;
  /** Jet hop in progress: its landing neither boosts nor brakes. */
  hop: boolean;
  /** Space: ticks left floating away (then respawn), tick it began and the side it left by (1 left, -1 right, 0 a gap). */
  lost: number;
  lostAt: number;
  lostSide: number;
  /** Ticks left of post-respawn safety and of being frozen; tick of the last warp and its start point, for the page. */
  safe: number;
  frozen: number;
  warpAt: number;
  warpX: number;
  warpY: number;
  /** Tick of the last knock (arm, wave) for the page; arm hits per arm; holes whose core already caught this car. */
  knockAt: number;
  armHit: number[];
  holesHit: number[];
  /** In a swap portal (no driving) until a place event at `portEnd`, or PORT_WAIT later; `portFrom` when it went in, `portedAt` when it last came out. */
  port: boolean;
  portFrom: number;
  portEnd: number;
  portedAt: number;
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
    flying: false, alt: 0, vz: 0, air: 0, jumpAt: -1, landAt: -1, hop: false,
    lost: 0, lostAt: -1, lostSide: 0, safe: 0, frozen: 0, warpAt: -1, warpX: 0, warpY: 0, knockAt: -1, armHit: t.arms.map(() => -999), holesHit: [],
    port: false, portFrom: -1, portEnd: -1, portedAt: -1,
  };
}

export const level = (charge: number) => CHARGE.filter((c) => charge >= c).length;
export const speed = (r: Run) => Math.sqrt(r.vx * r.vx + r.vy * r.vy);
export const runOver = (r: Run) => r.doneAt >= 0;
/** Progress in laps, in steps of one checkpoint. */
export const progress = (r: Run) => Math.min(r.cp / CP, r.goal);

/** Item for a racer's n-th pickup: the same sequence for everyone in the round. */
export function itemFor(seed: number, n: number, space = false): number {
  const v = mulberry32(((seed ^ 0x17e3) + n * 0x9e37) | 0)() * 100;
  if (space) return v < 20 ? WARP : v < 37 ? HOP : v < 57 ? FREEZE : v < 76 ? HOLE : v < 86 ? WAVE : SWAP;
  return v < 33 ? BOOST : v < 56 ? SHIELD : v < 76 ? MISSILE : v < 86 ? TRAP : SWAP;
}

/** A satellite arm at a tick: its pivot and unit direction across the road; it swings over the road and back every ARM_EVERY ticks. */
export function armAt(t: Track, a: Arm, tick: number): { px: number; py: number; ux: number; uy: number; len: number } {
  const i = a.i;
  const nx = -t.ty[i] * a.side;
  const ny = t.tx[i] * a.side;
  const px = t.x[i] + nx * (t.hw + 1.6);
  const py = t.y[i] + ny * (t.hw + 1.6);
  const u = (tick + a.phase) % ARM_EVERY;
  const tri = u < ARM_EVERY / 2 ? u / (ARM_EVERY / 2) : 2 - u / (ARM_EVERY / 2);
  const [sn, cs] = trig(-1.25 + 2.5 * tri);
  // Angle 0 points across the road (inward); ±1.25 lies nearly along it, off the road.
  const ux = -nx * cs + t.tx[i] * sn;
  const uy = -ny * cs + t.ty[i] * sn;
  return { px, py, ux, uy, len: 2 * t.hw + 2 };
}

/** Whether a meteor spot strikes at this tick, and whether its warning ring shows (90 ticks before). */
export const meteorStrikes = (m: Meteor, tick: number) => (tick - m.phase) % METEOR_EVERY === 0 && tick >= m.phase;
export const meteorWarn = (m: Meteor, tick: number) => {
  const k = (((m.phase - tick) % METEOR_EVERY) + METEOR_EVERY) % METEOR_EVERY;
  return k > 0 && k <= 90;
};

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

/** `standing` carried on to a later tick at the kart's speed: the server compares runs judged at different ticks. */
export function standingAt(r: Run, tick: number): number {
  return standing(r) + (runOver(r) ? 0 : (Math.max(0, tick - r.tick) * speed(r)) / STEP);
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
  if (!it || r.stun > 0 || r.lost > 0 || r.frozen > 0 || r.port) return;
  if ((it === HOP || it === SWAP) && r.flying) return;
  r.item = 0;
  if (it === BOOST) startBoost(r, ITEM_BOOST);
  else if (it === SHIELD) r.shield = SHIELD_TICKS;
  else if (it === WARP) warp(r);
  else if (it === HOP) {
    r.flying = true;
    r.hop = true;
    r.alt = heightAt(r.track, r.seg, r.x, r.y);
    r.vz = HOP_VZ;
    r.jumpAt = r.tick;
    r.drift = 0;
    r.charge = 0;
  } else if (it === SWAP) {
    enterPort(r, r.tick + PORT_TICKS);
    r.used.push({ tick: r.tick, item: it, x: r.x, y: r.y });
  } else if (it === TRAP || it === HOLE) r.used.push({ tick: r.tick, item: it, x: r.x - r.hx * 3, y: r.y - r.hy * 3 });
  else r.used.push({ tick: r.tick, item: it, x: r.x, y: r.y });
}

/** WARP_PTS points ahead on the centre line, past any gap, never across the lap line; speed kept along the road. */
function warp(r: Run): void {
  const t = r.track;
  let to = Math.min(r.seg + WARP_PTS, t.n - 2);
  while (isGap(t, to) && to < t.n - 2) to++;
  if (to <= r.seg) return;
  for (let i = r.seg + 1; i <= to; i++) if (i === t.cps[(r.cp + 1) % CP]) r.cp++;
  const f = Math.max(0, r.vx * r.hx + r.vy * r.hy);
  [r.warpX, r.warpY, r.warpAt] = [r.x, r.y, r.tick];
  place(r, to, f);
  r.flying = false;
  r.air = 0;
}

/** Puts the kart on the centre line at point i, nose along the road, moving at f. */
function place(r: Run, i: number, f: number): void {
  const t = r.track;
  [r.x, r.y, r.hx, r.hy, r.seg] = [t.x[i], t.y[i], t.tx[i], t.ty[i], i];
  r.vx = t.tx[i] * f;
  r.vy = t.ty[i] * f;
  r.yaw = 0;
  r.drift = 0;
  r.charge = 0;
}

function enterPort(r: Run, end: number): void {
  [r.port, r.portFrom, r.portEnd] = [true, r.tick, end];
  r.drift = 0;
  r.charge = 0;
  r.boost = 0;
}

/** Out of the portal at the event's point and offset (past any gap), nose along the road, speed kept. */
function teleport(r: Run, e: Ev): void {
  const t = r.track;
  const f = Math.max(0, r.vx * r.hx + r.vy * r.hy);
  let i = e[4];
  let off = Math.max(-t.hw + 1, Math.min(t.hw - 1, e[5] / 10));
  r.cp = e[3];
  while (isGap(t, i)) {
    i = (i + 1) % t.n;
    off = 0;
    if (i === t.cps[(r.cp + 1) % CP]) r.cp++;
  }
  place(r, i, f);
  r.x += -t.ty[i] * off;
  r.y += t.tx[i] * off;
  r.lapTicks.length = Math.min(r.lapTicks.length, Math.floor(r.cp / CP));
  while (r.lapTicks.length < Math.floor(r.cp / CP)) r.lapTicks.push(r.tick);
  [r.port, r.portedAt] = [false, r.tick];
  [r.flying, r.hop, r.air, r.vz, r.lost, r.stun, r.frozen] = [false, false, 0, 0, 0, 0, 0];
  r.alt = heightAt(t, i, r.x, r.y);
}

/** A missile that reaches the user while it is going in calls the swap off. */
export const swapCancelled = (e: Ev, events: readonly Ev[]) =>
  events.some((o) => o[1] === EV_HIT && o[3] === e[2] && o[0] > e[0] - PORT_TICKS && o[0] < e[0]);

/** Swap portals at this tick: a place event moves the kart; a swap aimed at it is blocked by a shield, else it goes in. */
function portals(r: Run): void {
  const at = r.events.find((e) => e[0] === r.tick && e[1] === EV_PLACE && e[2] === r.slot);
  if (at) teleport(r, at);
  else if (r.port && r.portEnd > r.portFrom && r.events.some((e) => e[0] === r.tick && e[1] === EV_HIT && e[3] === r.slot)) {
    // Shot while going in: back on the road, and the hit lands as usual this tick.
    [r.port, r.portedAt] = [false, r.tick];
  } else if (!r.port && r.lost <= 0 && r.events.some((e) => e[0] === r.tick && e[1] === EV_SWAP && e[3] === r.slot && !swapCancelled(e, r.events))) {
    if (r.shield > 0) [r.shield, r.blockAt] = [0, r.tick];
    else enterPort(r, r.tick);
  }
  if (r.port && r.tick >= r.portEnd + PORT_WAIT) [r.port, r.portedAt] = [false, r.tick];
}

/** Space: the deck's pull is gone; the kart floats off and comes back at its last checkpoint. */
function lose(r: Run, side: number): void {
  r.lost = LOST_TICKS;
  r.lostAt = r.tick;
  r.lostSide = side;
  r.flying = false;
  r.hop = false;
  r.air = 0;
  r.boost = 0;
  r.drift = 0;
  r.charge = 0;
  r.frozen = 0;
  r.stun = 0;
}

/** Back at the last checkpoint, or past the gap when that checkpoint leaves no run-up for a ramp's jump. */
function respawn(r: Run): void {
  const t = r.track;
  let at = t.cps[r.cp % CP];
  for (const p of t.ramps) {
    const k = (at - p + t.n) % t.n;
    if (k <= RAMP_LEN + GAP || k >= t.n - 45) {
      const to = (p + RAMP_LEN + GAP + 3) % t.n;
      for (let i = at; i !== to; i = (i + 1) % t.n) if (i === t.cps[(r.cp + 1) % CP] && i !== 0) r.cp++;
      at = to;
    }
  }
  place(r, at, 0);
  r.safe = SAFE_TICKS;
}

/** A sideways shove (arm, wave): impulse (dx, dy) and a moment without control. */
function knock(r: Run, dx: number, dy: number): void {
  if (r.safe > 0) return;
  r.vx += dx;
  r.vy += dy;
  r.stun = Math.max(r.stun, 15);
  r.knockAt = r.tick;
  r.drift = 0;
  r.charge = 0;
}

/** A missile, trap, crate or barrel: the shield takes it, else the kart spins out. */
function hit(r: Run): void {
  if (r.safe > 0) return;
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
    r.item = itemFor(r.seed, r.pickups++, t.space);
    r.itemAt = r.tick;
    if (r.item !== SWAP) return;
    r.used.push({ tick: r.tick, item: PICKED_SWAP, x: r.x, y: r.y });
    const re = r.events.find((e) => e[0] === r.tick && e[1] === EV_REROLL && e[2] === r.slot);
    if (re) r.item = t.space ? WARP : BOOST;
  });
  if (r.flying) return;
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
  t.arms.forEach((a, k) => {
    if (r.tick - r.armHit[k] < 60) return;
    const m = armAt(t, a, r.tick);
    const along = Math.max(0, Math.min(m.len, (r.x - m.px) * m.ux + (r.y - m.py) * m.uy));
    const dx = r.x - (m.px + m.ux * along);
    const dy = r.y - (m.py + m.uy * along);
    if (dx * dx + dy * dy >= ARM_HIT * ARM_HIT) return;
    r.armHit[k] = r.tick;
    // Shoved the way the arm sweeps, plus away from the pivot.
    const n = armAt(t, a, r.tick + 1);
    const sx = n.ux - m.ux;
    const sy = n.uy - m.uy;
    const sl = Math.sqrt(sx * sx + sy * sy) || 1;
    knock(r, (sx / sl) * ARM_PUSH + m.ux * 0.15, (sy / sl) * ARM_PUSH + m.uy * 0.15);
  });
  for (const m of t.meteors) {
    if (!meteorStrikes(m, r.tick)) continue;
    const dx = t.x[m.i] - t.ty[m.i] * m.off - r.x;
    const dy = t.y[m.i] + t.tx[m.i] * m.off - r.y;
    if (dx * dx + dy * dy < METEOR_R * METEOR_R) hit(r);
  }
}

/** Space events reaching this kart now: freeze, black holes' pull, shockwaves. */
function spaceEvents(r: Run): void {
  for (const e of r.events) {
    if (e[1] === EV_FREEZE && e[0] === r.tick && e[3] === r.slot && r.safe <= 0) {
      r.frozen = FREEZE_TICKS;
      r.drift = 0;
      r.charge = 0;
      r.boost = 0;
    } else if (e[1] === EV_WAVE && e[0] === r.tick && e[2] !== r.slot && !r.flying) {
      const dx = r.x - e[4] / 10;
      const dy = r.y - e[5] / 10;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d >= WAVE_R) continue;
      // Pushed straight across the road, away from the wave's side of it.
      const t = r.track;
      const nx = -t.ty[r.seg];
      const ny = t.tx[r.seg];
      const side = dx * nx + dy * ny >= 0 ? 1 : -1;
      const k = WAVE_PUSH * (1 - (0.5 * d) / WAVE_R);
      knock(r, nx * side * k, ny * side * k);
    } else if (e[1] === EV_HOLE && r.tick >= e[0] && r.tick < e[0] + HOLE_LIFE && e[2] !== r.slot && r.safe <= 0 && !r.flying) {
      const dx = e[4] / 10 - r.x;
      const dy = e[5] / 10 - r.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d >= HOLE_R) continue;
      const key = e[0] * 64 + e[2];
      if (d < HOLE_CORE && !r.holesHit.includes(key)) {
        r.holesHit.push(key);
        hit(r);
      }
      const k = (HOLE_PULL * (1 - d / HOLE_R)) / (d || 1);
      r.vx += dx * k;
      r.vy += dy * k;
    }
  }
}

/**
 * Server side: the event a missile or trap makes. A missile goes to the racer just ahead (the leader's to the one
 * just behind); with nobody else racing it is lost. `mine` and the rivals' places are `standing` values.
 */
export function eventFor(use: Used, slot: number, mine: number, rivals: { slot: number; standing: number }[]): Ev | null {
  const x = Math.round(use.x * 10);
  const y = Math.round(use.y * 10);
  if (use.item === TRAP) return [use.tick + TRAP_ARM, EV_TRAP, slot, -1, x, y];
  if (use.item === HOLE) return [use.tick + HOLE_ARM, EV_HOLE, slot, -1, x, y];
  if (use.item === WAVE) return [use.tick + WAVE_DELAY, EV_WAVE, slot, -1, x, y];
  if (use.item === SWAP || use.item === PICKED_SWAP) {
    const next = rivals.filter((o) => o.standing > mine).sort((a, b) => a.standing - b.standing)[0];
    if (use.item === SWAP) return [use.tick + PORT_TICKS, EV_SWAP, slot, next ? next.slot : -1, 0, 0];
    return next ? null : [use.tick, EV_REROLL, slot, 0, 0, 0];
  }
  if (use.item !== MISSILE && use.item !== FREEZE) return null;
  const ahead = rivals.filter((o) => o.standing > mine).sort((a, b) => a.standing - b.standing)[0];
  const target = ahead ?? rivals.filter((o) => o.standing <= mine).sort((a, b) => b.standing - a.standing)[0];
  if (!target) return null;
  return use.item === FREEZE ? [use.tick + FREEZE_FLY, EV_FREEZE, slot, target.slot, 0, 0] : [use.tick + MISSILE_TICKS, EV_HIT, slot, target.slot, 0, 0];
}

/** Server side: the tick by which a swap needs its place events, or -1 (not a swap, or answered). */
export function swapDue(e: Ev, events: readonly Ev[]): number {
  if (e[1] !== EV_SWAP || swapCancelled(e, events)) return -1;
  return events.some((o) => o[0] === e[0] && o[1] === EV_PLACE && o[2] === e[2]) ? -1 : e[0];
}

/**
 * Server side: where the two racers of a swap come out, from their runs replayed to its tick (`at(slot)`, null if gone).
 * A target that finished, floats in space or blocked it with a shield sends the user back out where it went in.
 */
export function swapPlaces(e: Ev, at: (slot: number) => Run | null): Ev[] {
  const a = at(e[2]);
  if (!a) return [];
  const spot = (r: Run) => [r.cp, r.seg, Math.round(offset(r.track, r.seg, r.x, r.y) * 10)];
  const b = e[3] >= 0 ? at(e[3]) : null;
  if (!b || runOver(b) || b.lost > 0 || b.blockAt === e[0]) return [[e[0], EV_PLACE, e[2], ...spot(a)]];
  return [[e[0], EV_PLACE, e[2], ...spot(b)], [e[0], EV_PLACE, e[3], ...spot(a)]];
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
  portals(r);
  if (r.port) return;
  if (r.lost > 0) {
    if (--r.lost === 0) respawn(r);
    return;
  }
  if (r.stun > 0) r.stun--;
  if (r.shield > 0) r.shield--;
  if (r.safe > 0) r.safe--;
  if (r.frozen > 0) r.frozen--;
  for (const e of r.events) if (e[0] === r.tick && e[1] === EV_HIT && e[3] === r.slot) hit(r);
  const t = r.track;
  if (t.space) spaceEvents(r);
  const { hx, hy } = r;
  let f = r.vx * hx + r.vy * hy;
  let l = r.vy * hx - r.vx * hy;
  const keys = r.stun > 0 || r.frozen > 0 ? 0 : r.keys;
  const steer = (keys & LEFT ? 1 : 0) - (keys & RIGHT ? 1 : 0);
  const held = (keys & DRIFT) !== 0;

  if (!r.drift && held && steer && f > DRIFT_MIN && !r.flying) {
    r.drift = steer;
    r.charge = 0;
  } else if (r.drift && (!held || f < DRIFT_MIN * 0.6)) {
    const lv = level(r.charge);
    if (lv && held === false) startBoost(r, BOOST_TICKS[lv - 1]);
    r.drift = 0;
    r.charge = 0;
  }
  if (r.drift && !r.flying) r.charge += steer === r.drift ? 2 : 1;

  if (r.boost > 0) r.boost--;
  // Uphill lowers the top speed, downhill raises it.
  const prev = (r.seg - 1 + t.n) % t.n;
  const grade = (t.z[(r.seg + 1) % t.n] - t.z[prev]) / (2 * STEP);
  const along = hx * t.tx[r.seg] + hy * t.ty[r.seg];
  const hill = Math.max(0.75, Math.min(t.space ? 1.1 : 1.25, 1 - HILL * grade * along));
  const top = (r.boost > 0 ? VBOOST : VMAX) * (r.offroad ? 0.6 : 1) * hill;
  if (r.flying) f *= 0.998;
  else if (r.frozen > 0) f *= 0.995;
  else if (r.stun > 0) f *= 0.96;
  else if (keys & BRAKE) f = Math.max(0, f - BRAKING);
  else if (f < top) f = Math.min(top, f + ACCEL * (1 - (0.6 * f) / VBOOST));
  if (f > top) f -= (f - top) * 0.04;
  l *= r.flying ? (t.space ? 0.92 : 0.99) : r.frozen > 0 ? 0.97 : r.drift ? 0.88 : r.offroad ? 0.75 : GRIP[r.diff];
  if (r.drift) f *= 0.999;

  // Velocity stays in the old frame while the nose turns: the gap is the slide.
  r.vx = f * hx - l * hy;
  r.vy = f * hy + l * hx;
  const grip = Math.max(0.3, Math.min(1, f / 0.12));
  const want = r.drift ? grip * (steer === r.drift ? DRIFT_IN : steer ? DRIFT_OUT : (DRIFT_IN + DRIFT_OUT) / 2) * r.drift : grip * TURN * steer;
  r.yaw += ((r.flying ? want * 0.25 : want) - r.yaw) * yawFollow(r.sens);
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
  // Space: in the air the deck's pull lines the nose up with the road.
  if (t.space && r.flying) {
    const nx = r.hx + (t.tx[r.seg] - r.hx) * 0.06;
    const ny = r.hy + (t.ty[r.seg] - r.hy) * 0.06;
    const len = Math.sqrt(nx * nx + ny * ny);
    r.hx = nx / len;
    r.hy = ny / len;
  }
  r.x += r.vx;
  r.y += r.vy;

  const was = r.seg;
  r.seg = nearest(t, r.x, r.y, r.seg);
  const i = r.seg;
  fly(r, was, f);
  if (r.lost > 0) return;
  const d = offset(t, i, r.x, r.y);
  if (t.space && !r.flying) {
    if (isGap(t, i)) {
      lose(r, 0);
      return;
    }
    if (Math.abs(d) > t.hw + EDGE && !(t.rail[i] & (d > 0 ? RAIL_L : RAIL_R))) {
      lose(r, Math.sign(d));
      return;
    }
  }
  r.offroad = !t.space && Math.abs(d) > t.hw;
  const over = Math.abs(d) - (t.space ? t.hw + RAIL : t.hw + VERGE);
  // Space rails are drawn only along the deck and stop nothing above their top: a jump can carry a kart off into space.
  const walled = !t.space || ((t.rail[i] & (d > 0 ? RAIL_L : RAIL_R)) !== 0 && !isGap(t, i) && !(r.flying && (r.air > RAIL_TOP || over > 0.5)));
  if (over > 0 && walled) {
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

  const pad = r.flying ? -1 : t.pads.findIndex((p) => ((i - p.i + t.n) % t.n) < 3 && Math.abs(d - p.off) < 2.5);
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

/** Take-off past a ramp's lip, gravity, and the landing. `was`: the point before this tick's move; `f`: forward speed. */
function fly(r: Run, was: number, f: number): void {
  const t = r.track;
  const gap = isGap(t, r.seg);
  const ground = gap ? -Infinity : heightAt(t, r.seg, r.x, r.y);
  if (!r.flying) {
    const lip = t.ramps.some((p) => {
      const a = (was - p + t.n) % t.n;
      const b = (r.seg - p + t.n) % t.n;
      return a <= RAMP_LEN && b > RAMP_LEN && b < RAMP_LEN + 4;
    });
    if (!lip || f <= 0) {
      r.air = 0;
      return;
    }
    r.flying = true;
    r.alt = t.z[was] + RAMP_H;
    r.vz = (f * LAUNCH * RAMP_H) / (RAMP_LEN * STEP);
    r.jumpAt = r.tick;
    r.drift = 0;
    r.charge = 0;
  }
  r.alt += r.vz;
  r.vz -= t.space ? SPACE_GRAVITY : GRAVITY;
  if (gap) {
    r.air = r.alt - t.z[r.seg];
    if (r.air < -3) lose(r, 0);
    return;
  }
  if (r.alt > ground) {
    r.air = r.alt - ground;
    return;
  }
  // Came down below the deck's edge: it missed the far side of a gap.
  if (t.space && ground - r.alt > 1) {
    lose(r, 0);
    return;
  }
  // Out past an open edge, or over a rail from the air: the deck has nothing to land on.
  const d = offset(t, r.seg, r.x, r.y);
  if (t.space && Math.abs(d) > t.hw + (t.rail[r.seg] & (d > 0 ? RAIL_L : RAIL_R) ? RAIL + 0.3 : EDGE)) {
    lose(r, Math.sign(d));
    return;
  }
  r.flying = false;
  r.air = 0;
  r.vz = 0;
  r.landAt = r.tick;
  if (r.hop) {
    r.hop = false;
    return;
  }
  const fw = r.vx * r.hx + r.vy * r.hy;
  const side = Math.abs(r.vy * r.hx - r.vx * r.hy);
  const cleared = t.ramps.some((p) => {
    const k = (r.seg - p + t.n) % t.n;
    return k > RAMP_LEN + (t.space ? GAP : 6) && k < RAMP_LEN + 40;
  });
  if (cleared && side <= LAND_SLIDE * Math.abs(fw)) startBoost(r, LAND_BOOST);
  else {
    r.vx *= 0.7;
    r.vy *= 0.7;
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
    if (r.cratesGone[k] || ahead < 2 || ahead > 24 || t.ramps.some((p) => (c.i - p + t.n) % t.n < RAMP_LEN + 12)) return;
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
  // Space has no verge to save an overshoot: steer on where the nose will point, not where it points.
  const aimSide = t.space ? side - r.yaw * 10 : side;
  let keys = aimSide > 0.06 ? LEFT : aimSide < -0.06 ? RIGHT : 0;
  const sharp = Math.abs(bend) > 0.55 - 0.15 * skill;
  if (skill > 0.3 && (r.drift ? Math.abs(bend) > 0.25 && Math.sign(bend) === r.drift && side * r.drift > -0.15 : sharp && v > 0.42)) {
    keys |= DRIFT;
    // Into the drift to start it; after that the aim decides, so the car does not spin.
    if (!r.drift) keys = DRIFT | (bend > 0 ? LEFT : RIGHT);
  }
  if (Math.abs(bend) > 0.9 && v > 0.42) keys |= BRAKE;
  if (t.space) {
    // Full speed and no drift into a ramp, so the jump clears its gap.
    if (t.ramps.some((p) => (p + RAMP_LEN - r.seg + t.n) % t.n < 40)) keys &= LEFT | RIGHT;
    // Drifts only between rails: a slide past an open edge is a trip into space.
    for (let k = 0; k <= 20; k++) if (t.rail[(r.seg + k) % t.n] !== (RAIL_L | RAIL_R)) keys &= ~DRIFT;
    // Near an edge that is open now or a little ahead: back to the middle, no drift.
    const d = offset(t, r.seg, r.x, r.y);
    let open = false;
    for (let k = 0; k <= 10; k++) if (!(t.rail[(r.seg + k) % t.n] & (d > 0 ? RAIL_L : RAIL_R))) open = true;
    if (Math.abs(d) > t.hw - 2 && open) keys = (d > 0 ? RIGHT : LEFT) | (Math.abs(d) > t.hw - 1 && v > 0.3 ? BRAKE : 0);
  }
  return keys;
}

/** Whether a driver would use the held item now: at once, except a shield waits for an incoming missile (or 4 s). */
export function wantsItem(r: Run): boolean {
  if (!r.item || r.stun > 0 || r.lost > 0 || r.frozen > 0 || r.port || r.tick - r.itemAt < 20) return false;
  if (r.item === SWAP) return !r.flying;
  if (r.item === HOP) return !r.flying;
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
