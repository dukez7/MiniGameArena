import { describe, expect, it } from 'vitest';
import { solve as solveLiquid } from './liquid/core/solver.ts';
import { solve as solveNut } from './nut/core/solver.ts';
import { GAMES, isMove, type GameId } from './registry.ts';

const solvers = { liquid: solveLiquid, nut: solveNut };

describe.each(['liquid', 'nut'] as GameId[])('%s', (id) => {
  const g = GAMES[id];

  it('creates the same puzzle for the same seed', () => {
    expect(g.create('easy', 123456)).toEqual(g.create('easy', 123456));
    expect(g.create('easy', 123456).total).toBe(4);
    expect(g.create('hard', 123456).total).toBe(10);
  });

  it('replays a solver solution to a fully done board', () => {
    const p = g.create('easy', 123456);
    const moves = solvers[id](g.create('easy', 123456).state, p.cap);
    expect(moves).not.toBeNull();
    for (const m of moves!) expect(g.apply(p.state, m, p.cap)).toBe(true);
    expect(g.doneCount(p.state, p.cap)).toBe(p.total);
  });

  it('rejects illegal moves without changing the state', () => {
    const p = g.create('easy', 123456);
    const before = structuredClone(p.state);
    expect(g.apply(p.state, [0, 0], p.cap)).toBe(false);
    expect(g.apply(p.state, [0, 99], p.cap)).toBe(false);
    expect(p.state).toEqual(before);
  });
});

describe('isMove', () => {
  it('accepts pairs of non-negative integers only', () => {
    expect(isMove([1, 2])).toBe(true);
    expect(isMove([1])).toBe(false);
    expect(isMove([-1, 2])).toBe(false);
    expect(isMove(['1', 2])).toBe(false);
    expect(isMove([1.5, 2])).toBe(false);
  });
});
