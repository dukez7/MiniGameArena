import { describe, expect, it } from 'vitest';
import { advance, applyInput, autoplay, createRun, fallTicks, fits, H, HARD, LEFT, LEVEL_TICKS, pieceCells, RIGHT, ROTATE, SHAPES, step, W } from './sim.ts';

describe('stack sim', () => {
  it('has four distinct turns of four cells for every shape but the square', () => {
    SHAPES.forEach((rots, k) => {
      for (const cells of rots) expect(cells).toHaveLength(4);
      const distinct = new Set(rots.map((c) => JSON.stringify([...c].sort())));
      expect(distinct.size).toBe(k === 1 ? 1 : 4);
    });
  });

  it('deals the same pieces for the same seed, every kind once per seven', () => {
    const kinds = (seed: number) => {
      const r = createRun('easy', seed);
      const out = [r.cur.k];
      for (let i = 0; i < 13; i++) {
        r.cells.fill(0);
        applyInput(r, HARD);
        out.push(r.cur.k);
      }
      return out;
    };
    expect(kinds(42)).toEqual(kinds(42));
    expect(kinds(42)).not.toEqual(kinds(43));
    expect(new Set(kinds(42).slice(0, 7)).size).toBe(7);
  });

  it('clears a full row and counts the line', () => {
    const r = createRun('easy', 1);
    for (let x = 0; x < W; x++) r.cells[(H - 1) * W + x] = 1;
    for (const x of [0, 1, 2, 3]) r.cells[(H - 1) * W + x] = 0;
    r.cur = { k: 0, r: 0, x: 0, y: 0 };
    applyInput(r, HARD);
    expect(r.lines).toBe(1);
    expect(r.cleared).toEqual([H - 1]);
    expect(r.cells.every((c) => c === 0)).toBe(true);
  });

  it('kicks off the wall when turning there', () => {
    const r = createRun('easy', 1);
    r.cur = { k: 0, r: 1, x: -2, y: 5 };
    expect(fits(r, r.cur)).toBe(true);
    applyInput(r, ROTATE);
    expect(r.cur.r).toBe(2);
    expect(pieceCells(r.cur).every(([x]) => x >= 0)).toBe(true);
  });

  it('stays inside the walls', () => {
    const r = createRun('easy', 1);
    for (let i = 0; i < 12; i++) applyInput(r, LEFT);
    expect(Math.min(...pieceCells(r.cur).map(([x]) => x))).toBe(0);
    for (let i = 0; i < 12; i++) applyInput(r, RIGHT);
    expect(Math.max(...pieceCells(r.cur).map(([x]) => x))).toBe(W - 1);
  });

  it('falls faster every level', () => {
    expect(fallTicks('easy', 0)).toBe(40);
    expect(fallTicks('easy', LEVEL_TICKS)).toBe(30);
    expect(fallTicks('hard', 0)).toBeLessThan(fallTicks('easy', 0));
    expect(fallTicks('easy', LEVEL_TICKS * 50)).toBe(2);
  });

  it('tops out when nothing is played', () => {
    const r = createRun('hard', 7);
    while (!r.dead && r.tick < 60 * 600) step(r);
    expect(r.dead).toBe(true);
    expect(r.deadTick).toBe(r.tick);
  });

  it('replays a log to the same board', () => {
    const live = createRun('medium', 99);
    const log = autoplay(live, 60 * 60);
    const replay = createRun('medium', 99);
    advance(replay, log, 0, live.tick);
    expect(replay.cells).toEqual(live.cells);
    expect(replay.lines).toBe(live.lines);
    expect(live.lines).toBeGreaterThan(5);
  });

  it('the autopilot survives a minute on every difficulty', () => {
    for (const diff of ['easy', 'medium', 'hard'] as const) {
      const r = createRun(diff, 1234);
      autoplay(r, 60 * 60);
      expect(r.dead).toBe(false);
    }
  });
});
