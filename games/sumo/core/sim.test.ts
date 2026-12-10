import { describe, expect, it } from 'vitest';
import { aliveCount, autopilot, createMatch, floorRadius, IDLE, snapshot, step, TICK_MS, type Input, type Match } from './sim.ts';

const ticks = (sec: number) => Math.round((sec * 1000) / TICK_MS);
const idle = (n: number): Input[] => Array.from({ length: n }, () => ({ dir: IDLE, dash: false }));
const run = (m: Match, n: number, inputs: (t: number) => Input[]) => {
  const fell: number[][] = [];
  for (let t = 0; t < n; t++) fell.push(step(m, inputs(t)));
  return fell;
};
const speed = (m: Match, i: number) => Math.hypot(m.blobs[i].vx, m.blobs[i].vy);
const place = (m: Match, i: number, x: number, y: number) => Object.assign(m.blobs[i], { x, y, vx: 0, vy: 0 });

describe('sumo sim', () => {
  it('spawns n blobs evenly on a ring, order fixed by the seed', () => {
    const a = createMatch('medium', 1234, 8, 60);
    const b = createMatch('medium', 1234, 8, 60);
    const c = createMatch('medium', 4321, 8, 60);
    expect(a.blobs).toEqual(b.blobs);
    expect(a.blobs.map((p) => [p.x, p.y])).not.toEqual(c.blobs.map((p) => [p.x, p.y]));
    const d = a.blobs.map((p) => Math.hypot(p.x, p.y));
    for (const x of d) expect(x).toBeCloseTo(d[0], 6);
    expect(d[0]).toBeLessThan(floorRadius('medium', 0, a.limitTicks));
  });

  it('keeps the floor full size for the first 20%, then shrinks it to the minimum by 85%', () => {
    const L = 3000;
    const r = (f: number, diff: 'easy' | 'medium' | 'hard' = 'medium') => floorRadius(diff, Math.round(L * f), L);
    expect(r(0.2)).toBe(r(0));
    expect(r(0.5)).toBeLessThan(r(0.2));
    expect(r(1)).toBe(r(0.85));
    expect(r(0.85)).toBeLessThan(r(0.5));
    expect(r(0.5, 'hard')).toBeLessThan(r(0.5, 'medium'));
    expect(r(0.5, 'medium')).toBeLessThan(r(0.5, 'easy'));
  });

  it('pushes two blobs apart when they walk into each other, never letting them overlap', () => {
    const m = createMatch('medium', 1, 2, 60);
    place(m, 0, -20, 0);
    place(m, 1, 20, 0);
    let min = Infinity;
    run(m, ticks(2), () => [{ dir: 0, dash: false }, { dir: 8, dash: false }]);
    for (let t = 0; t < ticks(1); t++) {
      step(m, [{ dir: 0, dash: false }, { dir: 8, dash: false }]);
      min = Math.min(min, Math.hypot(m.blobs[0].x - m.blobs[1].x, m.blobs[0].y - m.blobs[1].y));
    }
    expect(min).toBeGreaterThan(11.5);
    expect(aliveCount(m)).toBe(2);
  });

  it('knocks harder with a dash than with a walk, and ignores a dash during the cooldown', () => {
    const hit = (dash: boolean) => {
      const m = createMatch('medium', 1, 2, 60);
      place(m, 0, -30, 0);
      place(m, 1, 0, 0);
      let top = 0;
      for (let t = 0; t < ticks(1); t++) {
        step(m, [{ dir: 0, dash: dash && t === 10 }, { dir: IDLE, dash: false }]);
        top = Math.max(top, speed(m, 1));
      }
      return { top, m };
    };
    expect(hit(true).top).toBeGreaterThan(hit(false).top * 1.5);

    const m = createMatch('medium', 1, 2, 60);
    step(m, [{ dir: 0, dash: true }, { dir: IDLE, dash: false }]);
    const cd = m.blobs[0].dashCd;
    expect(cd).toBeGreaterThan(0);
    run(m, 10, () => idle(2));
    step(m, [{ dir: 0, dash: true }, { dir: IDLE, dash: false }]);
    expect(m.blobs[0].dashT).toBe(0);
  });

  it('kills a blob on the tick its centre leaves the floor', () => {
    const m = createMatch('easy', 1, 2, 60);
    place(m, 0, 50, 0);
    place(m, 1, -50, 0);
    const fell = run(m, ticks(5), () => [{ dir: 0, dash: false }, { dir: IDLE, dash: false }]);
    const at = fell.findIndex((f) => f.includes(0));
    expect(at).toBeGreaterThan(0);
    expect(m.blobs[0].dead).toBe(true);
    expect(m.blobs[0].deadTick).toBe(at + 1);
    expect(m.blobs[1].dead).toBe(false);
    expect(aliveCount(m)).toBe(1);
    const x = m.blobs[0].x;
    run(m, 10, () => [{ dir: 8, dash: false }, { dir: IDLE, dash: false }]);
    expect(m.blobs[0].x).toBe(x);
  });

  it('credits the KO to the last blob that touched within 2 s', () => {
    const m = createMatch('easy', 1, 2, 60);
    place(m, 0, 55, 0);
    place(m, 1, 75, 0);
    run(m, ticks(2), (t) => [{ dir: 0, dash: t === 0 }, { dir: IDLE, dash: false }]);
    expect(m.blobs[1].dead).toBe(true);
    expect(m.blobs[0].ko).toBe(1);
    expect(snapshot(m).b[1 * 4 + 3] >> 3).toBe(0 + 1);

    const late = createMatch('easy', 1, 2, 60);
    place(late, 0, -20, 0);
    place(late, 1, 0, 0);
    run(late, ticks(0.5), () => [{ dir: 0, dash: false }, { dir: IDLE, dash: false }]);
    expect(late.blobs[1].lastHit).toBe(0);
    run(late, ticks(2.2), () => idle(2));
    run(late, ticks(4), () => [{ dir: IDLE, dash: false }, { dir: 4, dash: false }]);
    expect(late.blobs[1].dead).toBe(true);
    expect(late.blobs[0].ko).toBe(0);
    expect(snapshot(late).b[1 * 4 + 3] >> 3).toBe(0);
  });

  it('kills blobs that leave on the same tick together', () => {
    const m = createMatch('easy', 1, 2, 60);
    Object.assign(m.blobs[0], { x: 99, y: 0, vx: 3, vy: 0 });
    Object.assign(m.blobs[1], { x: -99, y: 0, vx: -3, vy: 0 });
    expect(step(m, idle(2)).sort()).toEqual([0, 1]);
    expect(m.blobs[0].deadTick).toBe(m.blobs[1].deadTick);
    expect(aliveCount(m)).toBe(0);
  });

  it('keeps a 16-blob snapshot compact', () => {
    const m = createMatch('hard', 99, 16, 90);
    run(m, 30, () => idle(16));
    const s = snapshot(m);
    expect(s.b.length).toBe(16 * 4);
    expect(JSON.stringify(s).length).toBeLessThan(500);
  });

  it('lets autopilots play a match without falling at the start', () => {
    const m = createMatch('easy', 7, 4, 60);
    const fell = run(m, ticks(30), () => {
      const s = snapshot(m);
      return [0, 1, 2, 3].map((i) => autopilot(s, i));
    });
    expect(fell.slice(0, ticks(3)).flat()).toEqual([]);
    expect(aliveCount(m)).toBeGreaterThanOrEqual(1);
  });
});
