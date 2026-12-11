import { describe, expect, it } from 'vitest';
import { advance, applyInput, autoplay, createRun, fallTicks, goalFor, runOver, fits, H, HARD, LEFT, pieceCells, RIGHT, ROTATE, SHAPES, step, W } from './sim.ts';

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
    expect(r.points).toBe(1);
    expect(r.cleared).toEqual([H - 1]);
    expect(r.cells.every((c) => c === 0)).toBe(true);
  });

  it('scores 1, 3, 5, 8 for one to four rows at once, and stops at the goal', () => {
    const r = createRun('easy', 1, 4);
    const fill = (rows: number) => {
      for (let y = H - rows; y < H; y++) for (let x = 1; x < W; x++) r.cells[y * W + x] = 1;
    };
    fill(2);
    r.cur = { k: 0, r: 1, x: -2, y: 0 };
    applyInput(r, HARD);
    expect([r.lines, r.points]).toEqual([2, 3]);
    expect(runOver(r)).toBe(false);
    fill(1);
    r.cur = { k: 0, r: 1, x: -2, y: 0 };
    applyInput(r, HARD);
    expect(r.points).toBe(4);
    expect(r.doneAt).toBe(r.tick);
    const tick = r.tick;
    step(r);
    applyInput(r, LEFT);
    expect(r.tick).toBe(tick);
  });

  it('defaults the goal to a point every 6 s, at least 5', () => {
    expect(goalFor(90)).toBe(15);
    expect(goalFor(10)).toBe(5);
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

  it('keeps one fall speed per difficulty all round', () => {
    expect(fallTicks('hard')).toBeLessThanOrEqual(fallTicks('medium'));
    expect(fallTicks('medium')).toBeLessThan(fallTicks('easy'));
    const r = createRun('easy', 5);
    const y0 = r.cur.y;
    for (let t = 0; t < fallTicks('easy') * 3; t++) step(r);
    expect(r.cur.y - y0).toBe(3);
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

  it('a replay up to the tick of a goal-reaching slam reaches the goal', () => {
    const live = createRun('medium', 99, 3);
    const log = autoplay(live, 60 * 60);
    expect(live.doneAt).toBe(log.at(-1)![0]);
    const replay = createRun('medium', 99, 3);
    advance(replay, log, 0, live.doneAt);
    expect(replay.doneAt).toBe(live.doneAt);
  });

  it('the autopilot survives a minute on every difficulty', () => {
    for (const diff of ['easy', 'medium', 'hard'] as const) {
      const r = createRun(diff, 1234);
      autoplay(r, 60 * 60);
      expect(r.dead).toBe(false);
    }
  });
});
