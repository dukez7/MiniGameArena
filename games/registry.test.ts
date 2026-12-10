import { describe, expect, it } from 'vitest';
import { solve as solveLiquid } from './liquid/core/solver.ts';
import { solve as solveNut } from './nut/core/solver.ts';
import { GAMES, isGameId, isMove } from './registry.ts';
import { COLS, edges, PIECES, ROWS, trayOrder } from './jigsaw/core/puzzle.ts';

const solvers = { liquid: solveLiquid, nut: solveNut };

describe.each(['liquid', 'nut'] as const)('%s', (id) => {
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

describe('jigsaw', () => {
  const g = GAMES.jigsaw;

  it('starts as 25 loose pieces, 24 joins to finish', () => {
    const p = g.create('medium', 1);
    expect(p.total).toBe(24);
    expect(p.state).toHaveLength(25);
    expect(g.doneCount(p.state, p.cap)).toBe(0);
  });

  it('joins only true neighbours in different groups', () => {
    const p = g.create('medium', 1);
    expect(g.apply(p.state, [0, 1], p.cap)).toBe(true);
    const before = structuredClone(p.state);
    for (const m of [[1, 0], [0, 2], [4, 5], [0, 25], [3, 3]] as const) expect(g.apply(p.state, [m[0], m[1]], p.cap)).toBe(false);
    expect(p.state).toEqual(before);
    expect(g.doneCount(p.state, p.cap)).toBe(1);
  });

  it('finishes after joining every row, then the rows', () => {
    const p = g.create('medium', 1);
    for (let r = 0; r < ROWS; r++) for (let c = 1; c < COLS; c++) expect(g.apply(p.state, [r * COLS + c - 1, r * COLS + c], p.cap)).toBe(true);
    for (let r = 1; r < ROWS; r++) expect(g.apply(p.state, [(r - 1) * COLS, r * COLS], p.cap)).toBe(true);
    expect(g.doneCount(p.state, p.cap)).toBe(p.total);
  });

  it('derives edges and tray order from the seed', () => {
    expect(edges(7)).toEqual(edges(7));
    expect([...trayOrder(7)].sort((a, b) => a - b)).toEqual(Array.from({ length: PIECES }, (_, i) => i));
    expect(trayOrder(7)).not.toEqual(trayOrder(8));
  });
});

describe('sumo', () => {
  it('is a fight game whose match runs through the registry', () => {
    const g = GAMES.sumo;
    expect(g.kind).toBe('fight');
    expect(isGameId('sumo')).toBe(true);
    const m = g.createMatch('easy', 123456, 3, 60);
    for (let t = 0; t < 30; t++) g.step(m, []);
    expect(g.aliveCount(m)).toBe(3);
    expect(g.blob(m, 0)).toEqual({ dead: false, deadTick: -1, ko: 0 });
    expect(g.snapshot(m).b.length).toBe(12);
  });
});
