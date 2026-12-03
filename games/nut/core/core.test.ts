import { describe, expect, it } from 'vitest';
import { generateLevel } from './generator.ts';
import { applyMove, canMove, isBoltDone, isSolved, replay, undoMove } from './rules.ts';
import { solve } from './solver.ts';
import { DIFF_KEYS, DIFFS, type Move } from './types.ts';

describe('rules', () => {
  it('moves the whole top run when there is room', () => {
    const s = [[0, 1, 1], [1], []];
    expect(applyMove(s, 0, 1, 4)).toBe(2);
    expect(s).toEqual([[0], [1, 1, 1], []]);
  });

  it('moves only what fits', () => {
    const s = [[1, 1, 1], [0, 0, 1], []];
    expect(applyMove(s, 0, 1, 4)).toBe(1);
    expect(s[0]).toEqual([1, 1]);
  });

  it('rejects mismatched color, full target, self move, empty source', () => {
    const s = [[0, 1], [0, 0], [2, 2, 2, 2], []];
    expect(canMove(s, 0, 1, 4)).toBe(false);
    expect(canMove(s, 1, 2, 4)).toBe(false);
    expect(canMove(s, 0, 0, 4)).toBe(false);
    expect(canMove(s, 3, 0, 4)).toBe(false);
  });

  it('locks a completed bolt', () => {
    expect(canMove([[2, 2, 2, 2], []], 0, 1, 4)).toBe(false);
  });

  it('detects solved', () => {
    expect(isSolved([[1, 1, 1, 1], [], [0, 0, 0, 0]], 4)).toBe(true);
    expect(isSolved([[1, 1, 1], [1], [0, 0, 0, 0]], 4)).toBe(false);
  });

  it('undoMove restores state', () => {
    const s = [[0, 1, 1], [1], []];
    const n = applyMove(s, 0, 2, 4);
    undoMove(s, 0, 2, n);
    expect(s).toEqual([[0, 1, 1], [1], []]);
  });

  it('replay validates', () => {
    const init = [[0, 1], [1, 0], []];
    expect(replay(init, [[0, 2]] as Move[], 2)).toBe(false); // legal but ends unsolved
    expect(replay(init, [[0, 2], [1, 2]] as Move[], 2)).toBe(false); // second move illegal
    expect(replay(init, [[0, 2], [1, 0], [1, 2]] as Move[], 2)).toBe(true);
    expect(replay(init, [[0, 0]] as Move[], 2)).toBe(false);
    expect(replay(init, [[0, 9]] as Move[], 2)).toBe(false);
    expect(replay(init, ['x'] as unknown as Move[], 2)).toBe(false);
  });
});

describe('generator', () => {
  it('is deterministic per (diff, seed)', () => {
    expect(generateLevel('medium', 42)).toEqual(generateLevel('medium', 42));
    expect(generateLevel('medium', 42).bolts).not.toEqual(generateLevel('medium', 43).bolts);
  });

  it('returns copies, not the cached object', () => {
    generateLevel('easy', 1).bolts[0].pop();
    expect(generateLevel('easy', 1).bolts[0]).toHaveLength(4);
  });

  for (const d of DIFF_KEYS) {
    it(`${d}: seeds 0..199 are well-formed and solvable`, () => {
      const cfg = DIFFS[d];
      for (let seed = 0; seed < 200; seed++) {
        const lv = generateLevel(d, seed);
        expect(lv.bolts).toHaveLength(cfg.colors + cfg.empty);
        const counts = new Map<number, number>();
        for (const b of lv.bolts) for (const c of b) counts.set(c, (counts.get(c) ?? 0) + 1);
        expect(counts.size).toBe(cfg.colors);
        for (const n of counts.values()) expect(n).toBe(cfg.cap);
        expect(lv.bolts.some((b) => isBoltDone(b, cfg.cap))).toBe(false);
        expect(replay(lv.bolts, solve(lv.bolts, cfg.cap)!, cfg.cap)).toBe(true);
      }
    }, 60000);
  }
});
