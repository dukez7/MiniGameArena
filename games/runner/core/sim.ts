// Neon Runner: deterministic endless-runner simulation shared by the game page and the server.
// Fixed 60 Hz ticks and plain arithmetic only (no Math.sin & co.), so a seed plus an input log
// replays to exactly the same run everywhere.
import type { DiffKey } from '../../liquid/core/types.ts';

export const TICK_MS = 1000 / 60;
/** Logical world size the page scales to its canvas. */
export const VIEW_W = 900;
export const VIEW_H = 320;
export const PLAYER_X = 140;
export const PLAYER_W = 32;
export const STAND_H = 50;
export const DUCK_H = 26;

export const JUMP = 0;
export const RELEASE = 1;
export const DUCK = 2;
export const STAND = 3;
/** [tick, action]: applied when the run has completed `tick` steps, before the next one. */
export type Input = [number, number];

const G = 0.9;
const HOLD_G = 0.5;
const FAST_FALL_G = 2.7;
const JUMP_V = 11.5;
const HIT_INSET = 4;

interface Tuning {
  speed0: number;
  accel: number;
  maxSpeed: number;
  /** Ticks of running between obstacles, at the speed they are placed. */
  gapMin: number;
  gapMax: number;
  /** Distance after which drones show up. */
  droneFrom: number;
  orbChance: number;
  /** Drones bob up and down. */
  droneBob: boolean;
  /** Pylons placed in the round's last third slide left and right (see Session.slideFrom). */
  pylonSlide: boolean;
}

const TUNING: Record<DiffKey, Tuning> = {
  // Easy: slow start, slow speed-up (top speed after ~2¼ min). Medium: slow start, faster speed-up (~1½ min).
  // Hard: medium start, fast speed-up (~1 min).
  easy: { speed0: 4.5, accel: 0.0008, maxSpeed: 11, gapMin: 46, gapMax: 84, droneFrom: 2500, orbChance: 0.45, droneBob: false, pylonSlide: false },
  medium: { speed0: 4.5, accel: 0.0016, maxSpeed: 13, gapMin: 42, gapMax: 74, droneFrom: 1500, orbChance: 0.4, droneBob: false, pylonSlide: false },
  hard: { speed0: 6.5, accel: 0.0025, maxSpeed: 15, gapMin: 40, gapMax: 66, droneFrom: 700, orbChance: 0.35, droneBob: true, pylonSlide: true },
};

export const PYLON = 0;
export const DRONE = 1;

export interface Obstacle {
  kind: number;
  /** World x of the left edge. */
  x: number;
  w: number;
  /** Bottom edge above the ground, and height. */
  y: number;
  h: number;
  /** Rest position it moves around, and how far: `bob` up and down, `slide` left and right (0 = still). */
  x0: number;
  y0: number;
  bob: number;
  slide: number;
  /** Ticks into the wave at tick 0; a pylon pair shares it so it moves as one. */
  phase: number;
}

/** Slow, in ticks: a drone bobs once every 3 s, a pylon slides back and forth every 2.5 s. */
const BOB_PERIOD = 180;
const SLIDE_PERIOD = 150;
/** Low drones stay between duck and standing height (36 ± 7), high ones above a standing runner (76 ± 10). */
const BOB_LOW = 7;
const BOB_HIGH = 10;
const SLIDE = 45;

/** Triangle wave in [-1, 1]; plain arithmetic, so replays match everywhere. */
const tri = (t: number, period: number) => Math.abs(((t % period) / period) * 4 - 2) - 1;

/** Puts a moving drone or pylon where it is at `tick`. */
function move(o: Obstacle, tick: number): void {
  if (o.bob) o.y = o.y0 + o.bob * tri(tick + o.phase, BOB_PERIOD);
  if (o.slide) o.x = o.x0 + o.slide * tri(tick + o.phase, SLIDE_PERIOD);
}

export interface Orb {
  x: number;
  y: number;
  taken: boolean;
}

export interface Run {
  tune: Tuning;
  rng: number;
  tick: number;
  /** Distance travelled; the player stands at world x = dist + PLAYER_X. */
  dist: number;
  speed: number;
  y: number;
  vy: number;
  jumpHeld: boolean;
  ducking: boolean;
  /** Set by the session in the round's last third: pylons placed from then on slide (hard only). */
  slide: boolean;
  dead: boolean;
  /** Ticks survived; set when `dead`. */
  deadTick: number;
  /** Energy orbs collected. */
  score: number;
  nextAt: number;
  obstacles: Obstacle[];
  orbs: Orb[];
}

export function createRun(diff: DiffKey, seed: number): Run {
  const tune = TUNING[diff];
  return {
    tune,
    rng: (seed ^ 0x5eed1e55) | 0,
    tick: 0,
    dist: 0,
    speed: tune.speed0,
    y: 0,
    vy: 0,
    jumpHeld: false,
    ducking: false,
    slide: false,
    dead: false,
    deadTick: 0,
    score: 0,
    nextAt: VIEW_W + 300,
    obstacles: [],
    orbs: [],
  };
}

export const cloneRun = (r: Run): Run => ({
  ...r,
  obstacles: r.obstacles.map((o) => ({ ...o })),
  orbs: r.orbs.map((o) => ({ ...o })),
});

/** mulberry32 */
function rand(r: Run): number {
  let t = (r.rng = (r.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const between = (r: Run, a: number, b: number) => a + rand(r) * (b - a);

function generate(r: Run): void {
  while (r.nextAt < r.dist + VIEW_W + 200) {
    const x = r.nextAt;
    const phase = Math.floor(x) % BOB_PERIOD;
    let w: number;
    if (r.dist >= r.tune.droneFrom && rand(r) < 0.28) {
      // Low drones must be ducked (or cleared with a long jump); high ones punish a needless jump.
      w = 44;
      const low = rand(r) < 0.7;
      const y = low ? 36 : 76;
      const bob = r.tune.droneBob ? (low ? BOB_LOW : BOB_HIGH) : 0;
      r.obstacles.push({ kind: DRONE, x, w, y, h: 24, x0: x, y0: y, bob, slide: 0, phase });
    } else {
      w = Math.floor(between(r, 18, 30));
      const tall = rand(r) < 0.35;
      const h = Math.floor(tall ? between(r, 54, 66) : between(r, 32, 46));
      // Placed ~VIEW_W ahead, so a pylon never starts sliding on screen. A sliding pylon rests `slide` further on and
      // its slot is `2 * slide` wider, so the gaps around it never shrink.
      const slide = r.tune.pylonSlide && r.slide ? SLIDE : 0;
      const x1 = x + slide;
      r.obstacles.push({ kind: PYLON, x: x1, w, y: 0, h, x0: x1, y0: 0, bob: 0, slide, phase });
      if (rand(r) < 0.22) {
        const w2 = Math.floor(between(r, 16, 24));
        const x2 = x1 + w + 6;
        r.obstacles.push({ kind: PYLON, x: x2, w: w2, y: 0, h: Math.floor(between(r, 30, 42)), x0: x2, y0: 0, bob: 0, slide, phase });
        w += 6 + w2;
      }
      w += 2 * slide;
    }
    const gap = Math.floor(between(r, r.tune.gapMin, r.tune.gapMax)) * r.speed;
    if (rand(r) < r.tune.orbChance) r.orbs.push({ x: x + w + gap / 2, y: rand(r) < 0.5 ? 18 : 96, taken: false });
    r.nextAt = x + w + gap;
  }
  const behind = r.dist + PLAYER_X - 200;
  if (r.obstacles.length && r.obstacles[0].x + r.obstacles[0].w < behind) r.obstacles = r.obstacles.filter((o) => o.x + o.w >= behind);
  if (r.orbs.length && r.orbs[0].x < behind) r.orbs = r.orbs.filter((o) => o.x >= behind);
}

export const playerH = (r: Run) => (r.ducking ? DUCK_H : STAND_H);

export function applyInput(r: Run, action: number): void {
  if (r.dead) return;
  if (action === JUMP) {
    r.jumpHeld = true;
    if (r.y === 0 && r.vy === 0 && !r.ducking) r.vy = JUMP_V;
  } else if (action === RELEASE) r.jumpHeld = false;
  else if (action === DUCK) r.ducking = true;
  else if (action === STAND) r.ducking = false;
}

export function step(r: Run): void {
  if (r.dead) return;
  r.speed = Math.min(r.tune.maxSpeed, r.speed + r.tune.accel);
  r.dist += r.speed;
  if (r.y > 0 || r.vy > 0) {
    const g = r.ducking ? FAST_FALL_G : r.vy > 0 && r.jumpHeld ? HOLD_G : G;
    r.vy -= g;
    r.y += r.vy;
    if (r.y <= 0) {
      r.y = 0;
      r.vy = 0;
    }
  }
  generate(r);
  r.tick++;
  for (const o of r.obstacles) move(o, r.tick);

  const px = r.dist + PLAYER_X;
  const left = px - PLAYER_W / 2 + HIT_INSET;
  const right = px + PLAYER_W / 2 - HIT_INSET;
  const bottom = r.y + HIT_INSET;
  const top = r.y + playerH(r) - HIT_INSET;
  for (const o of r.obstacles) {
    if (o.x > right) break;
    if (o.x + o.w > left && o.y < top && o.y + o.h > bottom) {
      r.dead = true;
      r.deadTick = r.tick;
      return;
    }
  }
  for (const o of r.orbs) {
    if (o.x - 14 > right) break;
    if (!o.taken && o.x + 14 > left && o.y - 14 < top && o.y + 14 > bottom) {
      o.taken = true;
      r.score++;
    }
  }
}

/** Steps `r` up to `untilTick` (or death), applying inputs from `idx` on; returns the next input index. */
export function advance(r: Run, inputs: readonly Input[], idx: number, untilTick: number): number {
  while (!r.dead && r.tick < untilTick) {
    while (idx < inputs.length && inputs[idx][0] <= r.tick) applyInput(r, inputs[idx++][1]);
    step(r);
  }
  return idx;
}

const LOOK = 70;

/** The first simple input plan that survives the next LOOK ticks, or [] if none does. */
export function autopilot(r: Run): Input[] {
  const t = r.tick;
  const plans: Input[][] = [
    [],
    [[t, JUMP], [t + 4, RELEASE]],
    [[t, JUMP], [t + 14, RELEASE]],
    [[t, JUMP], [t + 40, RELEASE]],
    [[t, DUCK], [t + 24, STAND]],
    // Hard drones bob: a longer duck, and a hop that lands ducking under the next one.
    [[t, DUCK], [t + 44, STAND]],
    [[t, JUMP], [t + 4, RELEASE], [t + 20, DUCK], [t + 50, STAND]],
  ];
  for (const plan of plans) {
    const c = cloneRun(r);
    advance(c, plan, 0, t + LOOK);
    if (!c.dead) return plan;
  }
  return [];
}

/** Plays `r` with the autopilot up to `untilTick`, appending the inputs it used to `log`. */
export function autoplay(r: Run, untilTick: number, log: Input[] = []): Input[] {
  let queue: Input[] = [];
  while (!r.dead && r.tick < untilTick) {
    if (!queue.length) queue = autopilot(r);
    while (queue.length && queue[0][0] <= r.tick) {
      const ev = queue.shift()!;
      log.push([r.tick, ev[1]]);
      applyInput(r, ev[1]);
    }
    step(r);
  }
  return log;
}

// ---------------------------------------------------------------- session: one player's whole round
export const RESTART = 4;
/** Share of the round's limit a single run must last to reach the goal. */
const GOAL_SHARE = 0.75;
export const goalTicks = (limitSec: number) => Math.round((limitSec * 1000 * GOAL_SHARE) / TICK_MS);
/** Goal rounds: each orb collected in the current run counts as this many extra ticks of distance (1 s). */
export const ORB_BONUS = 60;
/** How far the current run is toward the goal, in ticks: time survived plus the orb bonus. */
export const runProgress = (r: Run) => r.tick + r.score * ORB_BONUS;

/**
 * The runs of one round. Input ticks count from the round's start (session ticks), so time lost to falls counts.
 * With a goal, a fallen runner may RESTART on the same course and is done once a run lasts `goal` ticks.
 * Without one (the final) there is a single life: the session ends with the run.
 */
export interface Session {
  diff: DiffKey;
  seed: number;
  goal: number;
  run: Run;
  /** Session ticks elapsed. */
  tick: number;
  /** Best run so far (time plus orb bonus), in ticks; capped at the goal. */
  best: number;
  /** Session tick the round's last third starts at (hard: pylons slide from then on), or -1 with no limit. */
  slideFrom: number;
  /** Session tick the goal was reached at, or -1. */
  doneAt: number;
}

/** `limitSec` is the round's length as the host set it (a first finisher cutting the round short doesn't change it). */
export const createSession = (diff: DiffKey, seed: number, goal: number, limitSec = 0): Session => ({
  diff, seed, goal, run: createRun(diff, seed), tick: 0, best: 0, doneAt: -1,
  slideFrom: limitSec ? Math.round((limitSec * 1000 * 2) / 3 / TICK_MS) : -1,
});

/** True once nothing can change any more: goal reached, or the single life lost. */
export const sessionOver = (s: Session) => s.doneAt >= 0 || (!s.goal && s.run.dead);

export function applySession(s: Session, action: number): void {
  if (action !== RESTART) applyInput(s.run, action);
  else if (s.goal && s.run.dead && s.doneAt < 0) s.run = createRun(s.diff, s.seed);
}

export function stepSession(s: Session): void {
  if (sessionOver(s)) return;
  s.tick++;
  if (s.run.dead) return;
  s.run.slide = s.slideFrom >= 0 && s.tick >= s.slideFrom;
  step(s.run);
  const progress = s.goal ? Math.min(s.goal, runProgress(s.run)) : s.run.tick;
  s.best = Math.max(s.best, progress);
  if (s.goal && !s.run.dead && progress >= s.goal) s.doneAt = s.tick;
}

/** Steps `s` up to session tick `untilTick` applying inputs from `idx` on; returns the next input index. */
export function advanceSession(s: Session, inputs: readonly Input[], idx: number, untilTick: number): number {
  while (!sessionOver(s) && s.tick < untilTick) {
    while (idx < inputs.length && inputs[idx][0] <= s.tick) applySession(s, inputs[idx++][1]);
    stepSession(s);
  }
  return idx;
}
