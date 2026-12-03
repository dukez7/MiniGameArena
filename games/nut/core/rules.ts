import type { Bolt, Move, State } from './types.ts';

export function cloneState(s: State): State {
  return s.map((b) => b.slice());
}

/** Color and length of the contiguous same-color run at the top of a bolt. */
export function topRun(b: Bolt): { color: number; count: number } {
  if (b.length === 0) return { color: -1, count: 0 };
  const color = b[b.length - 1];
  let count = 0;
  for (let i = b.length - 1; i >= 0 && b[i] === color; i--) count++;
  return { color, count };
}

export function isBoltDone(b: Bolt, cap: number): boolean {
  return b.length === cap && b.every((c) => c === b[0]);
}

export function isSolved(s: State, cap: number): boolean {
  return s.every((b) => b.length === 0 || isBoltDone(b, cap));
}

export function canMove(s: State, a: number, b: number, cap: number): boolean {
  if (a === b) return false;
  const src = s[a];
  const dst = s[b];
  if (!src || !dst || src.length === 0 || dst.length >= cap) return false;
  if (isBoltDone(src, cap)) return false;
  return dst.length === 0 || dst[dst.length - 1] === src[src.length - 1];
}

/** How many nuts a move from a to b would carry (0 when illegal). */
export function moveAmount(s: State, a: number, b: number, cap: number): number {
  if (!canMove(s, a, b, cap)) return 0;
  return Math.min(topRun(s[a]).count, cap - s[b].length);
}

/** Applies the move in place and returns the number of nuts moved. */
export function applyMove(s: State, a: number, b: number, cap: number): number {
  const n = moveAmount(s, a, b, cap);
  for (let i = 0; i < n; i++) s[b].push(s[a].pop()!);
  return n;
}

/** Reverts a move of n nuts previously made from a to b. */
export function undoMove(s: State, a: number, b: number, n: number): void {
  for (let i = 0; i < n; i++) s[a].push(s[b].pop()!);
}

/** Replays moves from the initial state; true only if every move is legal and the end state is solved. */
export function replay(initial: State, moves: Move[], cap: number): boolean {
  if (!Array.isArray(moves)) return false;
  const s = cloneState(initial);
  for (const m of moves) {
    if (!Array.isArray(m) || m.length !== 2) return false;
    const [a, b] = m;
    if (!Number.isInteger(a) || !Number.isInteger(b)) return false;
    if (applyMove(s, a, b, cap) === 0) return false;
  }
  return isSolved(s, cap);
}
