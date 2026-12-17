// Server-played bots: each draws its skill per round like the e2e bots (e2e/bots.mjs) and plays through the
// same inputs a browser would send, so the arena judges them like everyone else.
import type { DiffKey, GameId, Move, Puzzle } from '../games/registry.ts';
import { solve as solveLiquid } from '../games/liquid/core/solver.ts';
import { solve as solveNut } from '../games/nut/core/solver.ts';
import { COLS, ROWS } from '../games/jigsaw/core/puzzle.ts';
import * as runner from '../games/runner/core/sim.ts';
import * as whack from '../games/whack/core/sim.ts';
import * as stack from '../games/stack/core/sim.ts';
import * as hook from '../games/hook/core/sim.ts';
import * as tower from '../games/tower/core/sim.ts';
import * as drift from '../games/drift/core/sim.ts';

const pick = ([lo, hi]: readonly [number, number]) => lo + Math.random() * (hi - lo);
const TUNE = {
  /** Share of the round's clock a puzzle bot thinks before its first move. */
  think: [0.15, 0.45],
  moveMs: [300, 700],
  /** Runner goal rounds: each try steers for this share of the goal, then lets go. */
  goalTry: [0.6, 1.5],
  /** Ticks a fallen runner waits before RESTART. */
  restartTicks: [42, 132],
  finalSurvive: 0.6,
  finalStop: [0.5, 1],
  whackReactMs: [250, 420],
  whackHitRate: [0.66, 0.85],
  /** Block Drop: ticks spent looking at each new piece, then ticks between key presses. */
  stackThink: [10, 45],
  stackGap: [3, 8],
  /** Gold Claw: ticks the claw hangs idle before the bot starts aiming again. */
  hookIdle: [20, 90],
  /** Sky Tower: the round's worst aim error, in units off the tower's centre (base 1000). */
  towerAim: [20, 110],
  /** Sunset Drift: autopilot skill (0 never drifts). */
  driftSkill: [0.2, 1],
  /** Neon Bumpers: half the bots steer all round, the rest let go within this share of it. */
  fightStop: [0.2, 0.8],
} as const;

/** A solution for this round's puzzle, or null if the solver gives up (the bot then times out). */
export function solvePuzzle(game: GameId, p: Puzzle): Move[] | null {
  if (game === 'liquid') return solveLiquid(p.state.map((t) => t.slice()), p.cap);
  if (game === 'nut') return solveNut(p.state.map((t) => t.slice()), p.cap);
  if (game !== 'jigsaw') return null;
  const joins: Move[] = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c + 1 < COLS; c++) joins.push([r * COLS + c, r * COLS + c + 1]);
  for (let r = 0; r + 1 < ROWS; r++) joins.push([r * COLS, (r + 1) * COLS]);
  return joins.sort(() => Math.random() - 0.5);
}

/** When a puzzle bot plays each move, in ms from the round's start. */
export function puzzlePace(moves: number, limitMs: number): number[] {
  let at = limitMs * pick(TUNE.think);
  return Array.from({ length: moves }, () => (at += pick(TUNE.moveMs)));
}

/** Ms into a fight round a bot stops steering (Infinity: never). */
export const fightStopMs = (limitMs: number) => (Math.random() < 0.5 ? Infinity : limitMs * pick(TUNE.fightStop));

/** A timed-game bot: `feed(tick)` returns its inputs from where it stopped up to session tick `tick`. */
export interface TimedBot { feed(untilTick: number): Move[] }

/** `slot` and `events`: the bot's place in the roster and the room's event log, for shared-world games. */
export function timedBot(game: GameId, diff: DiffKey, seed: number, goal: number, limitSec: number, slot = 0, events: number[][] = []): TimedBot {
  if (game === 'drift') return driftBot(diff, seed, goal, slot, events);
  if (game === 'hook') return hookBot(seed, goal, limitSec);
  if (game === 'tower') return towerBot(diff, seed, goal);
  return game === 'whack' ? whackBot(diff, seed, goal) : game === 'stack' ? stackBot(diff, seed, goal) : runnerBot(diff, seed, goal, limitSec);
}

function stackBot(diff: DiffKey, seed: number, goal: number): TimedBot {
  const r = stack.createRun(diff, seed, goal);
  const gap = Math.round(pick(TUNE.stackGap));
  let piece = -1;
  let queue: number[] = [];
  let nextAt = 0;
  return {
    feed(until) {
      const log: Move[] = [];
      while (!stack.runOver(r) && r.tick < until) {
        if (piece !== r.placed) [piece, queue, nextAt] = [r.placed, stack.autopilot(r), r.tick + Math.round(pick(TUNE.stackThink))];
        if (queue.length && r.tick >= nextAt) {
          const a = queue.shift()!;
          log.push([r.tick, a]);
          stack.applyInput(r, a);
          nextAt = r.tick + gap;
        }
        stack.step(r);
      }
      return log;
    },
  };
}

function hookBot(seed: number, goal: number, limitSec: number): TimedBot {
  const r = hook.createRun(seed, goal, limitSec);
  let readyAt = Math.round(pick(TUNE.hookIdle));
  return {
    feed(until) {
      const log: Move[] = [];
      while (!hook.runOver(r) && r.tick < until) {
        const a = r.state === hook.IDLE && r.tick < readyAt ? -1 : hook.autopilot(r);
        if (a >= 0) {
          log.push([r.tick, a]);
          hook.applyInput(r, a);
        }
        const wasIdle = r.state === hook.IDLE;
        hook.step(r);
        if (!wasIdle && r.state === hook.IDLE) readyAt = r.tick + Math.round(pick(TUNE.hookIdle));
      }
      return log;
    },
  };
}

/** Drives the autopilot with items; an event that lands in its past replays its own run with it, as a page would. */
function driftBot(diff: DiffKey, seed: number, goal: number, slot: number, events: number[][]): TimedBot {
  let r = drift.createRun(diff, seed, goal, slot, events);
  const skill = pick(TUNE.driftSkill);
  const all: Move[] = [];
  const known = new Set<string>();
  return {
    feed(until) {
      if (events.length !== known.size) {
        let late = false;
        for (const e of events) {
          const k = e.join();
          if (known.has(k)) continue;
          known.add(k);
          if (e[0] <= r.tick) late = true;
        }
        if (late) r = drift.rebuild(r, all, r.tick);
      }
      const from = all.length;
      while (!drift.runOver(r) && r.tick < until) {
        const k = drift.autopilot(r, skill);
        if (k !== r.keys) {
          all.push([r.tick, k]);
          drift.applyInput(r, k);
        }
        if (drift.wantsItem(r)) {
          all.push([r.tick, drift.USE]);
          drift.applyInput(r, drift.USE);
        }
        drift.step(r);
      }
      return all.slice(from);
    },
  };
}

function towerBot(diff: DiffKey, seed: number, goal: number): TimedBot {
  const r = tower.createRun(diff, seed, goal);
  const worst = pick(TUNE.towerAim);
  const aimFor = () => (Math.random() < 0.5 ? -1 : 1) * pick([0, worst]);
  let aim = aimFor();
  let restartAt = -1;
  return {
    feed(until) {
      const log: Move[] = [];
      const act = (a: number) => {
        log.push([r.tick, a]);
        tower.applyInput(r, a);
      };
      while (!tower.runOver(r) && r.tick < until) {
        if (r.dead) {
          if (restartAt < 0) restartAt = r.tick + Math.round(pick(TUNE.restartTicks));
          if (r.tick >= restartAt) {
            act(tower.RESTART);
            restartAt = -1;
          }
        } else if (tower.autopilot(r, aim)) {
          act(tower.DROP);
          aim = aimFor();
        }
        tower.step(r);
      }
      return log;
    },
  };
}

function whackBot(diff: DiffKey, seed: number, goal: number): TimedBot {
  const s = whack.createSession(diff, seed, goal);
  const react = Math.round(pick(TUNE.whackReactMs) / whack.TICK_MS);
  const rate = pick(TUNE.whackHitRate);
  const skipped = new Set<number>();
  return {
    feed(until) {
      const log: Move[] = [];
      while (!whack.sessionOver(s) && s.tick < until) {
        for (const i of whack.popsAt(s, s.tick)) {
          const p = s.pops[i];
          if (p.kind === whack.BOMB || s.hit[i] || skipped.has(i) || s.tick - p.up < react) continue;
          if (Math.random() > rate) skipped.add(i);
          else {
            log.push([s.tick, p.hole]);
            whack.tap(s, p.hole);
          }
        }
        s.tick++;
      }
      return log;
    },
  };
}

function runnerBot(diff: DiffKey, seed: number, goal: number, limitSec: number): TimedBot {
  const s = runner.createSession(diff, seed, goal, limitSec);
  const limit = Math.round((limitSec * 1000) / runner.TICK_MS);
  const tryLen = () => (goal ? Math.round(goal * pick(TUNE.goalTry)) : Math.random() < TUNE.finalSurvive ? Infinity : Math.round(limit * pick(TUNE.finalStop)));
  let steerUntil = tryLen();
  let restartAt = -1;
  let queue: runner.Input[] = [];
  return {
    feed(until) {
      const log: Move[] = [];
      const act = (a: number) => {
        log.push([s.tick, a]);
        runner.applySession(s, a);
      };
      while (!runner.sessionOver(s) && s.tick < until) {
        if (s.run.dead) {
          if (restartAt < 0) restartAt = s.tick + Math.round(pick(TUNE.restartTicks));
          if (s.tick >= restartAt) {
            act(runner.RESTART);
            [restartAt, queue, steerUntil] = [-1, [], s.tick + tryLen()];
          }
        } else if (s.tick < steerUntil) {
          if (!queue.length) queue = runner.autopilot(s.run);
          while (queue.length && queue[0][0] <= s.run.tick) act(queue.shift()![1]);
        }
        runner.stepSession(s);
      }
      return log;
    },
  };
}
