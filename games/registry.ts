// Server-safe registry of arena games: imports only each game's pure `core/`.
import { generateLevel as liquidLevel } from './liquid/core/generator.ts';
import { applyPour, canPour, isTubeDone } from './liquid/core/rules.ts';
import { DIFFS, isDiffKey, type DiffKey } from './liquid/core/types.ts';
import { generateLevel as nutLevel } from './nut/core/generator.ts';
import { applyMove, canMove, isBoltDone } from './nut/core/rules.ts';

export { DIFFS, isDiffKey, type DiffKey };
export type GameId = 'liquid' | 'nut' | 'runner';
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

/** Survival games: moves are [tick, action] inputs the server replays through games/runner/core/sim.ts. */
export interface SurvivalDef extends BaseDef {
  kind: 'survival';
}

export type GameDef = PuzzleDef | SurvivalDef;

const inRange = (state: number[][], [a, b]: Move) => a < state.length && b < state.length;

export const GAMES: { liquid: PuzzleDef; nut: PuzzleDef; runner: SurvivalDef } = {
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
  runner: { kind: 'survival', id: 'runner', label: 'Neon Runner', path: '/games/runner/' },
};

export function isGameId(x: unknown): x is GameId {
  return x === 'liquid' || x === 'nut' || x === 'runner';
}

export function isMove(x: unknown): x is Move {
  return Array.isArray(x) && x.length === 2 && x.every((n) => Number.isInteger(n) && n >= 0);
}
