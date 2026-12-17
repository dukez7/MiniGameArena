// Server-safe registry of arena games: imports only each game's pure `core/`.
import { generateLevel as liquidLevel } from './liquid/core/generator.ts';
import { applyPour, canPour, isTubeDone } from './liquid/core/rules.ts';
import { DIFFS, isDiffKey, type DiffKey } from './liquid/core/types.ts';
import { generateLevel as nutLevel } from './nut/core/generator.ts';
import { applyMove, canMove, isBoltDone } from './nut/core/rules.ts';
import * as runner from './runner/core/sim.ts';
import * as whack from './whack/core/sim.ts';
import * as sumo from './sumo/core/sim.ts';
import { adjacent, COLS, PIECES } from './jigsaw/core/puzzle.ts';
import * as stack from './stack/core/sim.ts';
import * as hook from './hook/core/sim.ts';
import * as tower from './tower/core/sim.ts';
import * as drift from './drift/core/sim.ts';
import { CP as DRIFT_CP } from './drift/core/track.ts';

export { DIFFS, isDiffKey, type DiffKey };
export type GameId = 'liquid' | 'nut' | 'runner' | 'whack' | 'jigsaw' | 'sumo' | 'stack' | 'hook' | 'tower' | 'drift';
export type Move = [number, number];

export interface Puzzle {
  state: number[][];
  cap: number;
  /** Stacks to complete (one per colour). */
  total: number;
}

interface BaseDef {
  id: GameId;
  label: string;
  path: string;
}

/** Sorting puzzles: moves are [from, to] and the server replays them to count finished stacks. */
export interface PuzzleDef extends BaseDef {
  kind: 'puzzle';
  create(diff: DiffKey, seed: number): Puzzle;
  /** Mutates `state`; returns false (and changes nothing) for an illegal move. */
  apply(state: number[][], move: Move, cap: number): boolean;
  doneCount(state: number[][], cap: number): number;
}

/** What the server reads from a timed game's session. */
export interface TimedStatus {
  /** Ticks simulated so far. */
  tick: number;
  /** Progress toward the goal (capped at it): the ranking's `done`. */
  best: number;
  /** Tick the goal was reached at, or -1. */
  doneAt: number;
  score: number;
  /** One-life rounds only: the player is out, at `deadTick`. */
  dead: boolean;
  deadTick: number;
}

/** Timed games: moves are [tick, action] inputs the server replays live through the game's own 60 Hz sim. */
export interface SurvivalDef extends BaseDef {
  kind: 'survival';
  /** `limitSec`: the round length the host set (runner: hard pylons slide in its last third). */
  createSession(diff: DiffKey, seed: number, goal: number, limitSec: number): object;
  /** Steps to `untilTick` applying inputs from `idx` on; returns the next input index. */
  advance(s: object, inputs: readonly Move[], idx: number, untilTick: number): number;
  status(s: object): TimedStatus;
  /** What a round must reach; 0 = one life, last one standing. */
  goal(diff: DiffKey, seed: number, limitSec: number, isFinal: boolean): number;
  /** Highest action number an input may carry. */
  maxAction(diff: DiffKey): number;
  /** The host may set the round's points goal in the lobby (`RoundSpec.goal`). */
  hostGoal?: true;
  /** One-life rounds rank by score first, and the last one standing must also lead to end the round early. */
  byScore?: true;
  /** Racers share a room event log (Sunset Drift): each session gets a slot, the server turns uses into events. */
  world?: WorldDef;
}

export interface WorldDef {
  attach(s: object, slot: number, events: number[][]): void;
  /** Items this session fired, in order (missiles and traps). */
  uses(s: object): { tick: number; item: number; x: number; y: number }[];
  /** Place in the race, carried on to `tick` if the session is behind it. */
  standing(s: object, tick: number): number;
  over(s: object): boolean;
  /** The same session replayed from the start, for an event that landed in its past. */
  rebuild(s: object, inputs: readonly Move[], untilTick: number): object;
  eventFor(use: { tick: number; item: number; x: number; y: number }, slot: number, mine: number, rivals: { slot: number; standing: number }[]): number[] | null;
  /** The tick by which an event needs the server's answer (a swap's places), or -1. */
  due(ev: number[], events: number[][]): number;
  /** That answer, from the racers' sessions replayed to the event's tick (by slot; null if gone). */
  answer(ev: number[], at: (slot: number) => object | null): number[][];
}

/** Shared-floor games: the server runs one match for the whole room and streams snapshots. */
export interface FightDef extends BaseDef {
  kind: 'fight';
  createMatch(diff: DiffKey, seed: number, n: number, limitSec: number): object;
  /** Returns the blobs that fell on this tick. */
  step(m: object, inputs: readonly sumo.Input[]): number[];
  aliveCount(m: object): number;
  tick(m: object): number;
  blob(m: object, i: number): { dead: boolean; deadTick: number; ko: number };
  snapshot(m: object): sumo.Snap;
}

export type GameDef = PuzzleDef | SurvivalDef | FightDef;

const inRange = (state: number[][], [a, b]: Move) => a < state.length && b < state.length;

export const GAMES: { liquid: PuzzleDef; nut: PuzzleDef; runner: SurvivalDef; whack: SurvivalDef; jigsaw: PuzzleDef; sumo: FightDef; stack: SurvivalDef; hook: SurvivalDef; tower: SurvivalDef; drift: SurvivalDef } = {
  liquid: {
    kind: 'puzzle',
    id: 'liquid',
    label: 'Cyber Liquid Tubes',
    path: '/games/liquid/',
    create(diff, seed) {
      const l = liquidLevel(diff, seed);
      return { state: l.tubes, cap: l.cap, total: DIFFS[diff].colors };
    },
    apply(state, m, cap) {
      if (!inRange(state, m) || !canPour(state, m[0], m[1], cap)) return false;
      applyPour(state, m[0], m[1], cap);
      return true;
    },
    doneCount: (state, cap) => state.filter((t) => isTubeDone(t, cap)).length,
  },
  nut: {
    kind: 'puzzle',
    id: 'nut',
    label: 'Nut Sort',
    path: '/games/nut/',
    create(diff, seed) {
      const l = nutLevel(diff, seed);
      return { state: l.bolts, cap: l.cap, total: DIFFS[diff].colors };
    },
    apply(state, m, cap) {
      if (!inRange(state, m) || !canMove(state, m[0], m[1], cap)) return false;
      applyMove(state, m[0], m[1], cap);
      return true;
    },
    doneCount: (state, cap) => state.filter((b) => isBoltDone(b, cap)).length,
  },
  runner: {
    kind: 'survival',
    id: 'runner',
    label: 'Neon Runner',
    path: '/games/runner/',
    createSession: runner.createSession,
    advance: (s, inputs, idx, until) => runner.advanceSession(s as runner.Session, inputs, idx, until),
    status(s) {
      const { tick, best, doneAt, run } = s as runner.Session;
      // A goal round's fall is not the end: the runner restarts.
      const { goal } = s as runner.Session;
      return { tick, best, doneAt, score: run.score, dead: run.dead && !goal, deadTick: run.deadTick };
    },
    goal: (_diff, _seed, limitSec, isFinal) => (isFinal ? 0 : runner.goalTicks(limitSec)),
    maxAction: () => runner.RESTART,
  },
  whack: {
    kind: 'survival',
    id: 'whack',
    label: 'Rat Smash',
    path: '/games/whack/',
    hostGoal: true,
    createSession: whack.createSession,
    advance: (s, inputs, idx, until) => whack.advanceSession(s as whack.Session, inputs, idx, until),
    status(s) {
      const { tick, best, doneAt, score, goal } = s as whack.Session;
      return { tick, best: Math.min(best, goal), doneAt, score, dead: false, deadTick: -1 };
    },
    goal: (diff, seed, limitSec) => whack.goalFor(diff, seed, limitSec),
    maxAction: (diff) => whack.holeCount(diff) - 1,
  },
  // state: groups of glued pieces; a move [a, b] glues the groups holding two true neighbours.
  jigsaw: {
    kind: 'puzzle',
    id: 'jigsaw',
    label: 'Jigsaw',
    path: '/games/jigsaw/',
    create: () => ({ state: Array.from({ length: PIECES }, (_, i) => [i]), cap: COLS, total: PIECES - 1 }),
    apply(state, [a, b]) {
      if (!adjacent(a, b)) return false;
      const ga = state.findIndex((g) => g.includes(a));
      const gb = state.findIndex((g) => g.includes(b));
      if (ga === gb) return false;
      state[ga].push(...state[gb]);
      state.splice(gb, 1);
      return true;
    },
    doneCount: (state) => PIECES - state.length,
  },
  sumo: {
    kind: 'fight',
    id: 'sumo',
    label: 'Neon Bumpers',
    path: '/games/sumo/',
    createMatch: sumo.createMatch,
    step: (m, inputs) => sumo.step(m as sumo.Match, inputs),
    aliveCount: (m) => sumo.aliveCount(m as sumo.Match),
    tick: (m) => (m as sumo.Match).tick,
    blob(m, i) {
      const { dead, deadTick, ko } = (m as sumo.Match).blobs[i];
      return { dead, deadTick, ko };
    },
    snapshot: (m) => sumo.snapshot(m as sumo.Match),
  },
  // A race to the points goal on one life: topping out ends the round for that player, ranked below everyone still in.
  stack: {
    kind: 'survival',
    id: 'stack',
    label: 'Block Drop',
    path: '/games/stack/',
    hostGoal: true,
    createSession: (diff, seed, goal) => stack.createRun(diff, seed, goal),
    advance: (s, inputs, idx, until) => stack.advance(s as stack.Run, inputs, idx, until),
    status(s) {
      const { tick, points, goal, doneAt, dead, deadTick } = s as stack.Run;
      return { tick, best: Math.min(points, goal), doneAt, score: points, dead, deadTick };
    },
    goal: (_diff, _seed, limitSec) => stack.goalFor(limitSec),
    maxAction: () => stack.HARD,
  },
  // One mode (diff stored as medium): a race to the points goal, items scheduled from the seed for everyone.
  hook: {
    kind: 'survival',
    id: 'hook',
    label: 'Gold Claw',
    path: '/games/hook/',
    hostGoal: true,
    createSession: (_diff, seed, goal, limitSec) => hook.createRun(seed, goal, limitSec),
    advance: (s, inputs, idx, until) => hook.advance(s as hook.Run, inputs, idx, until),
    status(s) {
      const { tick, points, goal, doneAt } = s as hook.Run;
      return { tick, best: Math.min(points, goal), doneAt, score: points, dead: false, deadTick: -1 };
    },
    goal: (_diff, _seed, limitSec) => hook.goalFor(limitSec),
    maxAction: () => hook.CUT,
  },
  // Goal rounds: race to a height, a miss may be followed by RESTART; the final is one life.
  tower: {
    kind: 'survival',
    id: 'tower',
    label: 'Sky Tower',
    path: '/games/tower/',
    hostGoal: true,
    byScore: true,
    createSession: (diff, seed, goal) => tower.createRun(diff, seed, goal),
    advance: (s, inputs, idx, until) => tower.advance(s as tower.Run, inputs, idx, until),
    status(s) {
      const { tick, best, goal, doneAt, dead, deadTick } = s as tower.Run;
      return { tick, best: goal ? Math.min(best, goal) : best, doneAt, score: best, dead: dead && !goal, deadTick };
    },
    goal: (diff, _seed, limitSec, isFinal) => (isFinal ? 0 : tower.goalFor(diff, limitSec)),
    maxAction: () => tower.RESTART,
  },
  // A race of laps on a seeded track, final too; karts are ghosts, items reach other racers through the room's event log.
  drift: {
    kind: 'survival',
    id: 'drift',
    label: 'Sunset Drift',
    path: '/games/drift/',
    hostGoal: true,
    createSession: (diff, seed, goal) => drift.createRun(diff, seed, goal),
    advance: (s, inputs, idx, until) => drift.advance(s as drift.Run, inputs, idx, until),
    status(s) {
      const r = s as drift.Run;
      return { tick: r.tick, best: drift.progress(r), doneAt: r.doneAt, score: Math.floor(r.cp / DRIFT_CP), dead: false, deadTick: -1 };
    },
    goal: (diff, seed, limitSec) => drift.goalFor(diff, seed, limitSec),
    maxAction: () => drift.MAX_ACTION,
    world: {
      attach: (s, slot, events) => void Object.assign(s, { slot, events }),
      uses: (s) => (s as drift.Run).used,
      standing: (s, tick) => drift.standingAt(s as drift.Run, tick),
      over: (s) => drift.runOver(s as drift.Run),
      rebuild: (s, inputs, until) => drift.rebuild(s as drift.Run, inputs, until),
      eventFor: drift.eventFor,
      due: drift.swapDue,
      answer: (ev, at) => drift.swapPlaces(ev, at as (slot: number) => drift.Run | null),
    },
  },
};

/** The host may set this game's points goal in the lobby. */
/** Players who are done can watch another player live (the page replays what the server relays); fights show everyone anyway. */
export const watchable = (g: GameId) => GAMES[g].kind !== 'fight';
export const hostGoal = (g: GameId) => { const d = GAMES[g]; return d.kind === 'survival' && !!d.hostGoal; };

export function isGameId(x: unknown): x is GameId {
  return x === 'liquid' || x === 'nut' || x === 'runner' || x === 'whack' || x === 'jigsaw' || x === 'sumo' || x === 'stack' || x === 'hook' || x === 'tower' || x === 'drift';
}

export function isMove(x: unknown): x is Move {
  return Array.isArray(x) && x.length === 2 && x.every((n) => Number.isInteger(n) && n >= 0);
}
