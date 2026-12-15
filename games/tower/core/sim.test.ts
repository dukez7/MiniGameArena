import { describe, expect, it } from 'vitest';
import {
  advance, applyInput, autoplay, BASE, baseSpeed, createRun, DROP, goalFor, height, MAX_BOUNCES, PERFECT, RANGE, RESTART, runOver, step,
  type Run,
} from './sim.ts';

/** Drops the slab at `off` from the top's centre, on the current axis. */
const dropAt = (r: Run, off: number) => {
  r.off = off;
  applyInput(r, DROP);
};
const speeds = (diff: 'easy' | 'medium' | 'hard', seed: number, n = 12) => {
  const r = createRun(diff, seed, 100);
  const out = [r.v];
  for (let i = 0; i < n; i++) {
    dropAt(r, 0);
    out.push(r.v);
  }
  return out;
};

describe('tower sim', () => {
  it('spawns the same slabs for the same seed, and hard speeds differ by seed', () => {
    expect(speeds('hard', 7)).toEqual(speeds('hard', 7));
    expect(speeds('hard', 7)).not.toEqual(speeds('hard', 8));
    const r = createRun('medium', 3, 10);
    expect(Math.abs(r.off)).toBe(RANGE);
    expect(Math.sign(r.v)).toBe(-Math.sign(r.off));
  });

  it('a perfect drop keeps the size and centre and counts the combo', () => {
    const r = createRun('medium', 1, 10);
    dropAt(r, PERFECT.medium);
    expect(height(r)).toBe(1);
    expect(r.layers[1]).toEqual({ x: 0, z: 0, w: BASE, d: BASE });
    expect(r.combo).toBe(1);
    expect(r.last).toEqual({ perfect: true, cut: null, tick: 0 });
  });

  it('cuts the overhang and moves the centre by half the offset', () => {
    const r = createRun('medium', 1, 10);
    dropAt(r, 0);
    expect(r.axis).toBe(0);
    dropAt(r, 200);
    expect(r.layers[2]).toEqual({ x: 100, z: 0, w: 800, d: BASE });
    expect(r.last?.cut).toEqual({ x: 600, z: 0, w: 200, d: BASE });
    expect(r.last?.perfect).toBe(false);
    expect(r.combo).toBe(0);
    dropAt(r, -300);
    expect(r.layers[3]).toEqual({ x: 100, z: -150, w: 800, d: 700 });
    expect(r.last?.cut).toEqual({ x: 100, z: -650, w: 800, d: 300 });
  });

  it('a drop past the edge is a miss that ends a one-life run', () => {
    const r = createRun('easy', 1, 0);
    for (let i = 0; i < 5; i++) step(r);
    dropAt(r, -BASE);
    expect(r.dead).toBe(true);
    expect(r.deadTick).toBe(5);
    expect(height(r)).toBe(0);
    expect(r.last?.cut).toEqual({ x: 0, z: -BASE, w: BASE, d: BASE });
    expect(runOver(r)).toBe(true);
  });

  it('an idle slab falls off by itself after MAX_BOUNCES bounces', () => {
    const r = createRun('medium', 4, 10);
    const pass = (2 * RANGE) / Math.abs(r.v);
    while (!r.dead && r.tick < 10000) step(r);
    expect(r.dead).toBe(true);
    expect(r.bounces).toBe(MAX_BOUNCES);
    expect(r.deadTick).toBeGreaterThan(pass * (MAX_BOUNCES - 1));
    expect(r.deadTick).toBeLessThanOrEqual(Math.ceil(pass * MAX_BOUNCES) + 1);
    expect(runOver(r)).toBe(false);
  });

  it('RESTART only works after a miss in a goal round', () => {
    const r = createRun('medium', 2, 10);
    dropAt(r, 0);
    applyInput(r, RESTART);
    expect(height(r)).toBe(1);
    dropAt(r, BASE);
    expect(r.dead).toBe(true);
    applyInput(r, RESTART);
    expect([r.dead, height(r), r.tries, r.best, r.deadTick]).toEqual([false, 0, 1, 1, -1]);

    const fin = createRun('medium', 2, 0);
    dropAt(fin, BASE);
    applyInput(fin, RESTART);
    expect(fin.dead).toBe(true);
  });

  it('reaching the goal sets doneAt to the drop tick and freezes the run', () => {
    const r = createRun('easy', 9, 2);
    dropAt(r, 0);
    step(r);
    step(r);
    dropAt(r, 0);
    expect(r.doneAt).toBe(2);
    expect(runOver(r)).toBe(true);
    dropAt(r, 0);
    step(r);
    expect([height(r), r.tick]).toEqual([2, 2]);
  });

  it('speed grows with height and caps', () => {
    expect(baseSpeed('medium', 0)).toBe(22);
    expect(baseSpeed('medium', 10)).toBe(26);
    expect(baseSpeed('medium', 500)).toBe(46);
    expect(baseSpeed('easy', 500)).toBe(34);
    expect(speeds('medium', 1, 3)).toEqual(speeds('medium', 1, 3).map((v) => v));
    expect(Math.abs(speeds('easy', 1, 20)[20])).toBe(baseSpeed('easy', 20));
  });

  it('replaying the autoplay log gives the same run', () => {
    for (const [diff, goal] of [['medium', 15], ['hard', 0]] as const) {
      const a = createRun(diff, 11, goal);
      const log = autoplay(a, 4000);
      const b = createRun(diff, 11, goal);
      advance(b, log, 0, 4000);
      expect([b.best, b.doneAt, b.deadTick, b.tick, height(b)]).toEqual([a.best, a.doneAt, a.deadTick, a.tick, height(a)]);
      expect(a.best).toBeGreaterThan(5);
    }
  });

  it('ignores unknown actions', () => {
    const r = createRun('medium', 1, 10);
    const before = JSON.stringify({ ...r, rng: 0 });
    applyInput(r, 2);
    applyInput(r, 99);
    expect(JSON.stringify({ ...r, rng: 0 })).toBe(before);
  });

  it('goalFor scales with the round length', () => {
    expect(goalFor('easy', 120)).toBe(30);
    expect(goalFor('hard', 20)).toBe(8);
  });
});
