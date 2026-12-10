import { describe, expect, it } from 'vitest';
import { aliveCount, autopilot, BLAST_R, BOMB_FALL, BOMB_FUSE, createMatch, floorRadius, IDLE, PULL_R, snapshot, step, TICK_MS, type Input, type Match } from './sim.ts';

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

  describe('sonic bombs', () => {
    const drop = (m: Match, x: number, y: number, inTicks = 30, vac = false) => {
      const b = { id: 99 + m.bombs.length, x, y, vx: 0, vy: 0, boom: m.tick + inTicks, kicker: -1, vac };
      m.bombs.push(b);
      return b;
    };

    it('drops the first bomb at 8 s, then every 6 to 9 s (hard: 5 s, then 4 to 6 s), the same for the same seed, inside the floor', () => {
      const spawns = (seed: number, diff: 'easy' | 'medium' | 'hard' = 'medium') => {
        const m = createMatch(diff, seed, 4, 90);
        const out: [number, number, number][] = [];
        const known = new Set<number>();
        for (let t = 0; t < ticks(40); t++) {
          step(m, idle(4));
          for (const b of m.bombs) if (!known.has(b.id)) {
            known.add(b.id);
            out.push([m.tick, b.x, b.y]);
            expect(Math.hypot(b.x, b.y)).toBeLessThanOrEqual(m.r * 0.7 + 1e-9);
            expect(b.boom).toBe(m.tick + BOMB_FALL + BOMB_FUSE);
          }
        }
        return out;
      };
      const a = spawns(77);
      expect(a[0][0]).toBe(ticks(8));
      for (let i = 1; i < a.length; i++) {
        expect(a[i][0] - a[i - 1][0]).toBeGreaterThanOrEqual(ticks(6));
        expect(a[i][0] - a[i - 1][0]).toBeLessThanOrEqual(ticks(9));
      }
      expect(a.length).toBeGreaterThanOrEqual(4);
      expect(spawns(77)).toEqual(a);
      expect(spawns(78)).not.toEqual(a);
      expect(spawns(77, 'easy')[0][0]).toBe(ticks(8));
      const h = spawns(77, 'hard');
      expect(h[0][0]).toBe(ticks(5));
      for (let i = 1; i < h.length; i++) {
        expect(h[i][0] - h[i - 1][0]).toBeGreaterThanOrEqual(ticks(4));
        expect(h[i][0] - h[i - 1][0]).toBeLessThanOrEqual(ticks(6));
      }
      expect(h.length).toBeGreaterThanOrEqual(6);
    });

    it('blasts blobs inside the radius outward, leaves the rest, then the bomb is gone', () => {
      const m = createMatch('medium', 1, 3, 60);
      place(m, 0, 10, 0);
      place(m, 1, -BLAST_R + 4, 0);
      place(m, 2, 0, BLAST_R + 10);
      drop(m, 0, 0, 1);
      step(m, idle(3));
      expect(m.blobs[0].vx).toBeGreaterThan(3);
      expect(m.blobs[1].vx).toBeLessThan(-2);
      expect(m.blobs[0].vx).toBeGreaterThan(-m.blobs[1].vx);
      expect(speed(m, 2)).toBe(0);
      expect(m.bombs).toEqual([]);
    });

    it('throws a blob mid-ring at least half the floor even while it steers back at the bomb', () => {
      const m = createMatch('hard', 1, 2, 60);
      place(m, 0, BLAST_R / 2, 0);
      place(m, 1, -80, 0);
      drop(m, 0, 0, 1);
      let far = 0;
      for (let t = 0; t < 90; t++) {
        step(m, [{ dir: 8, dash: false }, { dir: IDLE, dash: false }]);
        far = Math.max(far, m.blobs[0].x - BLAST_R / 2);
      }
      expect(far).toBeGreaterThanOrEqual(50);
    });

    it('lets a falling bomb pass through blobs, but a blob bumping a resting bomb slides it and becomes its kicker', () => {
      const m = createMatch('medium', 1, 2, 60);
      place(m, 0, 0, 0);
      place(m, 1, 50, 50);
      const falling = drop(m, 3, 0, BOMB_FUSE + 10);
      step(m, idle(2));
      expect([falling.x, falling.vx, falling.kicker]).toEqual([3, 0, -1]);
      m.bombs = [];
      const resting = drop(m, 14, 0, BOMB_FUSE);
      place(m, 0, 0, 0);
      run(m, 20, () => [{ dir: 0, dash: false }, { dir: IDLE, dash: false }]);
      expect(resting.kicker).toBe(0);
      expect(resting.x).toBeGreaterThan(14);
    });

    it('credits the kicker with the KO when the blast knocks someone off', () => {
      const m = createMatch('medium', 1, 3, 60);
      place(m, 0, -60, 0);
      place(m, 1, 0, 88);
      place(m, 2, 0, -60);
      const b = drop(m, 0, 80, 1);
      b.kicker = 0;
      run(m, 30, () => idle(3));
      expect(m.blobs[1].dead).toBe(true);
      expect(m.blobs[1].koBy).toBe(0);
      expect(m.blobs[0].ko).toBe(1);
    });

    it('gives no KO for a blast nobody kicked, even right after a bump', () => {
      const m = createMatch('medium', 1, 3, 60);
      place(m, 0, -60, 0);
      place(m, 1, 0, 88);
      place(m, 2, 0, -60);
      Object.assign(m.blobs[1], { lastHit: 2, lastHitTick: 0 });
      drop(m, 0, 80, 1);
      run(m, 30, () => idle(3));
      expect(m.blobs[1].dead).toBe(true);
      expect(m.blobs[1].koBy).toBe(-1);
    });

    it('drops a bomb pushed off the floor without a blast', () => {
      const m = createMatch('medium', 1, 2, 60);
      place(m, 0, 80, 0);
      place(m, 1, -40, 0);
      const b = drop(m, 99, 0, BOMB_FUSE);
      b.vx = 3;
      step(m, idle(2));
      expect(m.bombs).toEqual([]);
      expect(speed(m, 0)).toBe(0);
    });

    it('sends each bomb in the snapshot as id, x·10, y·10, ticks to boom, kicker+1, pulls', () => {
      const m = createMatch('medium', 1, 2, 60);
      const b = drop(m, 1.25, -2.5, 40);
      b.kicker = 1;
      const v = drop(m, 0, 0, 50, true);
      expect(snapshot(m).k).toEqual([b.id, 13, -25, 40, 2, 0, v.id, 0, 0, 50, 0, 1]);
    });

    it('makes vacuum bombs on hard only, about half of them, the same for the same seed', () => {
      const vacs = (diff: 'medium' | 'hard', seed: number) => {
        const m = createMatch(diff, seed, 4, 90);
        const out: boolean[] = [];
        for (let t = 0; t < ticks(60); t++) {
          step(m, idle(4));
          for (const b of m.bombs) out[b.id] = b.vac;
        }
        return out;
      };
      expect(vacs('medium', 3).some(Boolean)).toBe(false);
      const h = vacs('hard', 3);
      expect(h.filter(Boolean).length).toBeGreaterThan(0);
      expect(h.filter((v) => !v).length).toBeGreaterThan(0);
      expect(vacs('hard', 3)).toEqual(h);
    });

    it('pulls a resting vacuum bomb: idle blobs slide in, walking out only holds, a dash breaks free, a falling one pulls nobody', () => {
      const pulled = (inp: Input, fuse = BOMB_FUSE) => {
        const m = createMatch('hard', 1, 2, 60);
        place(m, 0, 30, 0);
        place(m, 1, -90, 0);
        drop(m, 0, 0, fuse, true);
        for (let t = 0; t < fuse - 1; t++) step(m, [inp, { dir: IDLE, dash: false }]);
        return m.blobs[0].x;
      };
      expect(pulled({ dir: IDLE, dash: false })).toBeLessThan(15);
      const walk = pulled({ dir: 0, dash: false });
      expect(walk).toBeGreaterThan(BLAST_R - 8);
      expect(walk).toBeLessThan(PULL_R);
      expect(pulled({ dir: 0, dash: true })).toBeGreaterThanOrEqual(PULL_R);
      const m = createMatch('hard', 1, 2, 60);
      place(m, 0, 30, 0);
      place(m, 1, -90, 0);
      drop(m, 0, 0, BOMB_FUSE + 20, true);
      run(m, 15, () => idle(2));
      expect(m.blobs[0].x).toBe(30);
    });

    it('dashes the autopilot out of a resting vacuum bomb', () => {
      const m = createMatch('hard', 1, 2, 60);
      place(m, 0, 40, 0);
      place(m, 1, -40, 0);
      drop(m, 0, 0, BOMB_FUSE - 5, true);
      expect(autopilot(snapshot(m), 0)).toEqual({ dir: 0, dash: true });
    });

    it("steers the autopilot out of a resting bomb's blast", () => {
      const m = createMatch('medium', 1, 2, 60);
      place(m, 0, 10, 0);
      place(m, 1, -40, 0);
      drop(m, 0, 0, BOMB_FUSE - 5);
      expect(autopilot(snapshot(m), 0).dir).toBe(0);
    });
  });
});
