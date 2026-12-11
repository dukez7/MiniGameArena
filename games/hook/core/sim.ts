// Gold Claw: a deterministic 60 Hz claw sim shared by the page, the server judge and the bots.
// Items come and go on a schedule drawn from the seed alone, so every player sees the same field at the same tick;
// what a player grabs or blows up is gone only for them. No Math.sin/cos, so replays match on every engine.
import { mulberry32 } from '../../liquid/core/generator.ts';
import { dsin } from '../../runner/core/sim.ts';

export const TICK_MS = 1000 / 60;
export const VIEW_W = 640;
export const VIEW_H = 640;
export const PIVOT_X = 320;
export const PIVOT_Y = 64;
export const LEN0 = 34;
export const CLAW_R = 10;

export const FIRE = 0;
export const CUT = 1;
export type Input = [number, number];

export const SMALL = 0;
export const BIG = 1;
export const DIAMOND = 2;
export const MOUSE = 3;
export const ROCK = 4;
export const TNT = 5;
/** Mystery chest: jewels (+15) or a skull (−5), fixed when it spawns, unknown until it reaches the top. */
export const CHEST = 6;
export const KINDS = 7;
export const POINTS = [2, 6, 8, 10, 0, -5, 0];
export const RADIUS = [18, 40, 14, 20, 30, 20, 22];
/** Reel-in speed (units a tick) with this item on the hook. */
export const REEL = [6, 2, 7, 6, 2.5, 0, 3.5];
/** Spawn weights per kind, summing to 100. */
const WEIGHT = [28, 12, 10, 6, 20, 18, 6];
export const JEWELS = 15;
export const SKULL = -5;
/** Share of chests holding jewels. */
const JEWEL_ODDS = 0.6;
export const CUT_COST = 1;
/** Event kind for a cut line (the other events carry the item kind). */
export const CUT_EVENT = -1;

const OUT_SPEED = 9;
export const EMPTY_REEL = 12;
const SWING_PERIOD = 150;
const SWING_AMP = 1.3;
export const BLAST_R = 110;
export const SLOW_TICKS = 360;
/** The winch's speed after a TNT blast, as a share of normal. */
export const SLOW_FACTOR = 0.25;
/** Over the round's last FAST_TICKS the swing speeds up to twice its normal rate. */
export const FAST_TICKS = 20 * 60;
const LIVE_TARGET = 8;
const LIFE = [360, 600];
const SPAWN_GAP = [30, 90];
export const MOUSE_SPAN = 100;
const MOUSE_PERIOD = 240;
export const FIELD = { x0: 24, x1: 616, y0: 170, y1: 620 };

/** The goal when the host leaves it empty: a perfect autopilot scores ~2 a second, so people need most of the round. */
export const goalFor = (limitSec: number) => Math.max(20, Math.round(limitSec * 0.75));

export interface Item { id: number; kind: number; x: number; y: number; from: number; to: number; prize?: number }

/** Points an item scores at the top. */
export const valueOf = (it: Item) => (it.kind === CHEST ? it.prize! : POINTS[it.kind]);

export const IDLE: number = 0;
export const OUT: number = 1;
export const BACK: number = 2;

export interface Run {
  tick: number;
  /** Swing clock: runs only while the claw hangs idle, faster near the end of the round. */
  swing: number;
  /** The round's last tick (0: no limit, the swing never speeds up). */
  endTick: number;
  state: number;
  /** Claw angle from straight down while it is out (frozen at the shot). */
  angle: number;
  len: number;
  /** Item on the hook, or null. */
  held: Item | null;
  points: number;
  goal: number;
  doneAt: number;
  slowUntil: number;
  /** Every item spawned so far, in id order (the same list for every player). */
  items: Item[];
  /** Ids grabbed, dropped or blown up by this player. */
  gone: Set<number>;
  rng: () => number;
  nextSpawn: number;
  /** Last thing that happened, for the page's effects: [tick, kind, points, x, y]; kind CUT_EVENT for a cut line. */
  event: [number, number, number, number, number] | null;
  /** The last TNT blast and every TNT it set off: [x, y, depth in the chain]. */
  chain: [number, number, number][];
}

const between = (rng: () => number, [a, b]: number[]) => a + Math.floor(rng() * (b - a + 1));

/** Where an item is at `tick` (only mice move). */
export function itemPos(it: Item, tick: number): [number, number] {
  if (it.kind !== MOUSE) return [it.x, it.y];
  const u = ((tick - it.from) % MOUSE_PERIOD) / MOUSE_PERIOD;
  const tri = u < 0.5 ? 4 * u - 1 : 3 - 4 * u;
  return [Math.min(FIELD.x1, Math.max(FIELD.x0, it.x + tri * MOUSE_SPAN)), it.y];
}

const live = (it: Item, tick: number) => it.from <= tick && tick < it.to;

function spawnOne(r: Run): void {
  const roll = r.rng() * 100;
  let kind = 0;
  for (let acc = WEIGHT[0]; roll >= acc && kind < KINDS - 1; acc += WEIGHT[++kind]);
  const life = between(r.rng, LIFE);
  const prize = kind === CHEST ? (r.rng() < JEWEL_ODDS ? JEWELS : SKULL) : undefined;
  const rad = RADIUS[kind];
  for (let tries = 0; tries < 12; tries++) {
    const x = FIELD.x0 + rad + r.rng() * (FIELD.x1 - FIELD.x0 - 2 * rad);
    const y = FIELD.y0 + rad + r.rng() * (FIELD.y1 - FIELD.y0 - 2 * rad);
    const clear = r.items.every((o) => !live(o, r.tick) || Math.hypot(o.x - x, o.y - y) > RADIUS[o.kind] + rad + 10);
    if (clear) {
      const it: Item = { id: r.items.length, kind, x: Math.round(x), y: Math.round(y), from: r.tick, to: r.tick + life };
      if (prize !== undefined) it.prize = prize;
      r.items.push(it);
      return;
    }
  }
}

/** Tops the shared field up; depends on the seed and tick only, never on what this player did. */
function schedule(r: Run): void {
  if (r.tick === 0) {
    for (let i = 0; i < LIVE_TARGET; i++) spawnOne(r);
    r.nextSpawn = between(r.rng, SPAWN_GAP);
    return;
  }
  if (r.tick < r.nextSpawn) return;
  if (r.items.filter((it) => live(it, r.tick)).length < LIVE_TARGET) spawnOne(r);
  r.nextSpawn = r.tick + between(r.rng, SPAWN_GAP);
}

/** Items this player can see (and hook) at the run's tick. */
export const visible = (r: Run) => r.items.filter((it) => live(it, r.tick) && !r.gone.has(it.id));

export function swingAngle(swing: number): number {
  const a = ((swing % SWING_PERIOD) / SWING_PERIOD) * 2 * Math.PI;
  return SWING_AMP * (a < Math.PI ? dsin(a) : -dsin(a - Math.PI));
}

const sinCos = (a: number): [number, number] => {
  const m = Math.abs(a);
  return [Math.sign(a) * dsin(m), dsin(Math.PI / 2 - m)];
};

export function clawTip(r: Run): [number, number] {
  const [s, c] = sinCos(r.state === IDLE ? swingAngle(r.swing) : r.angle);
  return [PIVOT_X + r.len * s, PIVOT_Y + r.len * c];
}

export const runOver = (r: Run) => r.doneAt >= 0;

/** How fast the claw swings now: 1, rising to 2 over the round's last FAST_TICKS. */
export function swingRate(r: Run): number {
  const from = r.endTick - FAST_TICKS;
  return r.endTick && r.tick > from ? 1 + Math.min(1, (r.tick - from) / FAST_TICKS) : 1;
}

/** `limitSec`: the round's length, for the speed-up at its end (0: none). */
export function createRun(seed: number, goal = 0, limitSec = 0): Run {
  const r: Run = {
    tick: 0, swing: 0, endTick: Math.round((limitSec * 1000) / TICK_MS), state: IDLE, angle: 0, len: LEN0, held: null,
    points: 0, goal, doneAt: -1, slowUntil: -1, items: [], gone: new Set(), rng: mulberry32(seed), nextSpawn: 0, event: null, chain: [],
  };
  schedule(r);
  return r;
}

export function applyInput(r: Run, action: number): void {
  if (runOver(r)) return;
  if (action === FIRE && r.state === IDLE) {
    r.angle = swingAngle(r.swing);
    r.state = OUT;
  } else if (action === CUT && r.state === BACK && r.held) {
    r.points = Math.max(0, r.points - CUT_COST);
    r.event = [r.tick, CUT_EVENT, -CUT_COST, ...clawTip(r)];
    r.held = null;
  }
}

/** A TNT blast clears everything in reach; any TNT it reaches goes off too, and so on down the chain. */
function blast(r: Run, x: number, y: number): void {
  r.chain = [[x, y, 0]];
  for (let i = 0; i < r.chain.length; i++) {
    const [bx, by, depth] = r.chain[i];
    for (const it of visible(r)) {
      const [ix, iy] = itemPos(it, r.tick);
      if (Math.hypot(ix - bx, iy - by) >= BLAST_R) continue;
      r.gone.add(it.id);
      if (it.kind === TNT) r.chain.push([ix, iy, depth + 1]);
    }
  }
}

/** Units a tick the claw reels in right now. */
export const reelSpeed = (r: Run) => (r.held ? REEL[r.held.kind] : EMPTY_REEL) * (r.tick < r.slowUntil ? SLOW_FACTOR : 1);

export function step(r: Run): void {
  if (runOver(r)) return;
  r.tick++;
  schedule(r);
  if (r.state === IDLE) {
    r.swing += swingRate(r);
    return;
  }
  if (r.state === OUT) {
    r.len += OUT_SPEED;
    const [x, y] = clawTip(r);
    if (x < 0 || x > VIEW_W || y > VIEW_H) {
      r.state = BACK;
      return;
    }
    for (const it of visible(r)) {
      const [ix, iy] = itemPos(it, r.tick);
      if (Math.hypot(ix - x, iy - y) >= RADIUS[it.kind] + CLAW_R) continue;
      r.gone.add(it.id);
      r.state = BACK;
      if (it.kind === TNT) {
        r.points = Math.max(0, r.points + POINTS[TNT]);
        r.slowUntil = r.tick + SLOW_TICKS;
        r.event = [r.tick, TNT, POINTS[TNT], ix, iy];
        blast(r, ix, iy);
      } else r.held = it;
      return;
    }
    return;
  }
  const speed = reelSpeed(r);
  r.len -= speed;
  if (r.len > LEN0) return;
  r.len = LEN0;
  r.state = IDLE;
  if (!r.held) return;
  const [x, y] = clawTip(r);
  const pts = valueOf(r.held);
  r.points = Math.max(0, r.points + pts);
  r.event = [r.tick, r.held.kind, pts, x, y];
  r.held = null;
  if (r.goal && r.points >= r.goal) r.doneAt = r.tick;
}

/** Steps `r` up to `untilTick` applying inputs from `idx` on; returns the next input index. */
export function advance(r: Run, inputs: readonly Input[], idx: number, untilTick: number): number {
  for (;;) {
    while (idx < inputs.length && inputs[idx][0] <= r.tick) applyInput(r, inputs[idx++][1]);
    if (runOver(r) || r.tick >= untilTick) return idx;
    step(r);
  }
}

// ---------------------------------------------------------------- autopilot (bots, e2e, debug)
/** What a shot fired now would hook first (traced on a copy), or null for nothing. */
export function aimAt(r: Run): Item | null {
  if (r.state !== IDLE) return null;
  const [s, c] = sinCos(swingAngle(r.swing));
  // Items spawned later can't be on the path yet; ones that expire on the way are skipped below.
  const field = visible(r);
  for (let len = LEN0 + OUT_SPEED, tick = r.tick + 1; ; len += OUT_SPEED, tick++) {
    const x = PIVOT_X + len * s;
    const y = PIVOT_Y + len * c;
    if (x < 0 || x > VIEW_W || y > VIEW_H) return null;
    for (const it of field) {
      if (tick >= it.to) continue;
      const [ix, iy] = itemPos(it, tick);
      if (Math.hypot(ix - x, iy - y) < RADIUS[it.kind] + CLAW_R) return it;
    }
  }
}

/** The autopilot's action this tick, or -1: fire at anything worth points, cut rocks loose. */
export function autopilot(r: Run): number {
  if (r.state === BACK && r.held?.kind === ROCK) return CUT;
  const it = aimAt(r);
  // Chests are a gamble worth taking (60% jewels); the bot never peeks at the prize.
  return it && (it.kind === CHEST || POINTS[it.kind] > 0) ? FIRE : -1;
}

/** Plays `r` with the autopilot up to `untilTick`; returns the input log. */
export function autoplay(r: Run, untilTick: number, log: Input[] = []): Input[] {
  while (!runOver(r) && r.tick < untilTick) {
    const a = autopilot(r);
    if (a >= 0) {
      log.push([r.tick, a]);
      applyInput(r, a);
    }
    step(r);
  }
  return log;
}
