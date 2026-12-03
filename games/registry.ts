// Server-safe registry of arena games: imports only each game's pure `core/`.
import { generateLevel as liquidLevel } from './liquid/core/generator.ts';
import { applyPour, canPour, isTubeDone } from './liquid/core/rules.ts';
import { DIFFS, isDiffKey, type DiffKey } from './liquid/core/types.ts';
import { generateLevel as nutLevel } from './nut/core/generator.ts';
import { applyMove, canMove, isBoltDone } from './nut/core/rules.ts';

export { DIFFS, isDiffKey, type DiffKey };
export type GameId = 'liquid' | 'nut';
export type Move = [number, number];

export interface Puzzle {
  state: number[][];
  cap: number;
  /** Stacks to complete (one per colour). */
  total: number;
}

export interface GameDef {
  id: GameId;
  label: string;
  path: string;
  create(diff: DiffKey, seed: number): Puzzle;
  /** Mutates `state`; returns false (and changes nothing) for an illegal move. */
  apply(state: number[][], move: Move, cap: number): boolean;
  doneCount(state: number[][], cap: number): number;
}

const inRange = (state: number[][], [a, b]: Move) => a < state.length && b < state.length;

export const GAMES: Record<GameId, GameDef> = {
  liquid: {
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
};

export function isGameId(x: unknown): x is GameId {
  return x === 'liquid' || x === 'nut';
}

export function isMove(x: unknown): x is Move {
  return Array.isArray(x) && x.length === 2 && x.every((n) => Number.isInteger(n) && n >= 0);
}
