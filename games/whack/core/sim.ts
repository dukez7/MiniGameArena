// Rat Smash: deterministic whack-a-rat simulation shared by the game page and the server.
// Fixed 60 Hz ticks (runner's TICK_MS). Where rats pop depends only on the seed and the round's tick,
// never on the player, so everyone in a room sees the same rats and a tap log replays to the same score.
import { mulberry32 } from '../../liquid/core/generator.ts';
import type { DiffKey } from '../../liquid/core/types.ts';

export { TICK_MS } from '../../runner/core/sim.ts';

export const RAT = 0;
export const BOMB = 1;
/** Juejue, the golden rat: worth more, up half as long. */
export const GOLD = 2;

interface Tuning {
  holes: number;
  /** Ticks a pop stays up: `up0` at the start, falling linearly to `up1` at tick `ramp`. */
  up0: number;
  up1: number;
  /** Mean ticks between pops, same ramp. */
  gap0: number;
  gap1: number;
  /** Pops up at once. */
  max: number;
  bomb: number;
  /** Share of pops that are golden rats. */
  gold: number;
  ramp: number;
}

// The ramp ends at 2/3 of each difficulty's default limit (120 / 240 / 360 s).
const TUNING: Record<DiffKey, Tuning> = {
  easy: { holes: 9, up0: 72, up1: 36, gap0: 70, gap1: 35, max: 1, bomb: 0, gold: 0, ramp: 80 * 60 },
  medium: { holes: 12, up0: 60, up1: 27, gap0: 45, gap1: 22, max: 2, bomb: 0, gold: 0.06, ramp: 160 * 60 },
  hard: { holes: 16, up0: 60, up1: 27, gap0: 40, gap1: 18, max: 3, bomb: 0.15, gold: 0.08, ramp: 240 * 60 },
};
const FIRST_POP = 30;
const MISS = 1;
const BOMB_COST = 3;
const GOLD_POINTS = 3;
const GOAL_SHARE = 0.6;
const MIN_GOAL = 5;

export const holeCount = (diff: DiffKey) => TUNING[diff].holes;

/** One rat or bomb: visible and hittable while `up <= tick < down`. */
export interface Pop {
  hole: number;
  kind: number;
  up: number;
  down: number;
}

export interface Session {
  diff: DiffKey;
  seed: number;
  goal: number;
  /** Ticks elapsed since the round started. */
  tick: number;
  score: number;
  /** Highest score reached this round (the ranking's progress). */
  best: number;
  /** Tick the goal was reached at, or -1. */
  doneAt: number;
  /** Pops generated so far, in `up` order. */
  pops: Pop[];
  /** By pop index: already smashed (a rat) or set off (a bomb). */
  hit: boolean[];
  rand: () => number;
  nextAt: number;
}

export type TapResult = { kind: 'hit' | 'gold' | 'miss' | 'bomb'; pop: number; delta: number };

export const createSession = (diff: DiffKey, seed: number, goal: number): Session =>
  ({ diff, seed, goal, tick: 0, score: 0, best: 0, doneAt: -1, pops: [], hit: [], rand: mulberry32(seed), nextAt: FIRST_POP });

export const sessionOver = (s: Session) => s.doneAt >= 0;

const ramp = (t: Tuning, tick: number, a: number, b: number) => Math.round(a + ((b - a) * Math.min(tick, t.ramp)) / t.ramp);

/** Generates every pop that starts at or before `tick`. */
function generate(s: Session, tick: number): void {
  const t = TUNING[s.diff];
  while (s.nextAt <= tick) {
    const at = s.nextAt;
    const busy = s.pops.slice(-t.max).filter((p) => p.down > at);
    if (busy.length >= t.max) {
      s.nextAt = Math.min(...busy.map((p) => p.down));
      continue;
    }
    const free = [...Array(t.holes).keys()].filter((h) => !busy.some((p) => p.hole === h));
    const hole = free[Math.floor(s.rand() * free.length)];
    // One draw picks the kind, so easy rounds (no gold, no bombs) keep the same pops as before.
    const r = s.rand();
    const kind = r < t.bomb ? BOMB : r < t.bomb + t.gold ? GOLD : RAT;
    const up = ramp(t, at, t.up0, t.up1);
    s.pops.push({ hole, kind, up: at, down: at + (kind === GOLD ? Math.round(up / 2) : up) });
    s.hit.push(false);
    s.nextAt = at + Math.max(1, Math.round(ramp(t, at, t.gap0, t.gap1) * (0.5 + s.rand())));
  }
}

/** Indexes of the pops visible at `tick` (smashed ones included). */
export function popsAt(s: Session, tick: number): number[] {
  generate(s, tick);
  const out: number[] = [];
  const oldest = tick - TUNING[s.diff].up0;
  for (let i = s.pops.length - 1; i >= 0 && s.pops[i].up > oldest; i--) {
    if (s.pops[i].up <= tick && tick < s.pops[i].down) out.push(i);
  }
  return out;
}

/** A tap on `hole` at the current tick. */
export function tap(s: Session, hole: number): TapResult {
  const i = popsAt(s, s.tick).find((k) => s.pops[k].hole === hole && !s.hit[k]);
  let res: TapResult;
  if (i === undefined) res = { kind: 'miss', pop: -1, delta: s.score ? -MISS : 0 };
  else {
    s.hit[i] = true;
    const k = s.pops[i].kind;
    res = k === RAT ? { kind: 'hit', pop: i, delta: 1 }
      : k === GOLD ? { kind: 'gold', pop: i, delta: GOLD_POINTS }
      : { kind: 'bomb', pop: i, delta: s.score ? -Math.min(BOMB_COST, s.score) : 0 };
  }
  s.score += res.delta;
  s.best = Math.max(s.best, s.score);
  if (s.doneAt < 0 && s.score >= s.goal) s.doneAt = s.tick;
  return res;
}

/** Steps `s` to `untilTick`, applying taps `[tick, hole]` from `idx` on; returns the next input index. */
export function advanceSession(s: Session, inputs: readonly (readonly [number, number])[], idx: number, untilTick: number): number {
  while (!sessionOver(s) && s.tick < untilTick) {
    while (idx < inputs.length && inputs[idx][0] <= s.tick && !sessionOver(s)) tap(s, inputs[idx++][1]);
    s.tick++;
  }
  return idx;
}

/** Points to reach: 60% of the rats that pop before the limit, at least 5. */
export function goalFor(diff: DiffKey, seed: number, limitSec: number): number {
  const s = createSession(diff, seed, 0);
  const end = Math.round(limitSec * 60);
  generate(s, end - 1);
  const rats = s.pops.filter((p) => p.kind === RAT && p.up < end).length;
  return Math.max(MIN_GOAL, Math.round(GOAL_SHARE * rats));
}

/** Plays `s` to `untilTick`, smashing each rat (golden too) `reactTicks` after it pops; never taps bombs. Appends to `log`. */
export function autoplay(s: Session, untilTick: number, reactTicks: number, log: [number, number][] = []): [number, number][] {
  while (!sessionOver(s) && s.tick < untilTick) {
    for (const i of popsAt(s, s.tick)) {
      const p = s.pops[i];
      if (p.kind !== BOMB && !s.hit[i] && s.tick - p.up >= reactTicks && !sessionOver(s)) {
        log.push([s.tick, p.hole]);
        tap(s, p.hole);
      }
    }
    s.tick++;
  }
  return log;
}
