import { describe, expect, it } from 'vitest';
import {
  advance, applyInput, autoplay, barrelAt, BOOST, BRAKE, CHARGE, createRun, DRIFT, EV_HIT, EV_TRAP, goalFor, itemFor, LEFT as L, LEFT, MISSILE, progress,
  eventFor, rebuild, SENS, SENS_DEFAULT, SHIELD, speed, standing, step, TRAP, USE, yawFollow, type Ev, type Input,
} from './sim.ts';
import { CP, makeTrack, STEP, VERGE } from './track.ts';

const DIFFS = ['easy', 'medium', 'hard'] as const;

describe('drift track', () => {
  it('is the same for the same seed and different for another', () => {
    const a = makeTrack('medium', 11);
    expect(Array.from(makeTrack('medium', 11).x)).toEqual(Array.from(a.x));
    expect(Array.from(makeTrack('medium', 12).x)).not.toEqual(Array.from(a.x));
  });

  it('keeps far parts of the loop apart, steps evenly and places the checkpoints and pads', () => {
    for (const diff of DIFFS) {
      for (let seed = 1; seed <= 10; seed++) {
        const t = makeTrack(diff, seed * 977);
        const gap = 2 * (t.hw + VERGE);
        let worstStep = 0;
        let closest = Infinity;
        for (let i = 0; i < t.n; i++) {
          const j = (i + 1) % t.n;
          if (j) worstStep = Math.max(worstStep, Math.abs(Math.hypot(t.x[j] - t.x[i], t.y[j] - t.y[i]) - STEP));
          for (let k = i + 60; k < t.n && t.n - (k - i) >= 60; k++) closest = Math.min(closest, Math.hypot(t.x[k] - t.x[i], t.y[k] - t.y[i]));
        }
        expect(worstStep).toBeLessThan(0.05);
        expect(closest).toBeGreaterThan(gap);
        expect(t.cps).toHaveLength(CP);
        expect(t.pads.length).toBe(3);
      }
    }
  });
});

describe('drift sim', () => {
  it('replays the same inputs to the same state, in one go or in pieces', () => {
    const log = autoplay(createRun('hard', 5, 2), 3000);
    const a = createRun('hard', 5, 2);
    advance(a, log, 0, 3000);
    const b = createRun('hard', 5, 2);
    let idx = 0;
    for (let t = 7; t < 3000; t += 7) idx = advance(b, log, idx, t);
    advance(b, log, idx, 3000);
    expect([b.x, b.y, b.vx, b.vy, b.cp, b.charge, b.boost]).toEqual([a.x, a.y, a.vx, a.vy, a.cp, a.charge, a.boost]);
  });

  it('the autopilot finishes a lap on every difficulty', () => {
    for (const diff of DIFFS) {
      for (let seed = 1; seed <= 20; seed++) {
        const r = createRun(diff, seed * 7919, 1);
        autoplay(r, 60 * 60);
        expect(r.doneAt, `${diff} ${seed}`).toBeGreaterThan(0);
        expect(progress(r)).toBe(1);
        expect(r.lapTicks).toEqual([r.doneAt]);
      }
    }
  });

  it('a drift held through a turn boosts on release', () => {
    const r = createRun('easy', 3, 3);
    autoplay(r, 330, [], 0);
    const inputs: Input[] = [[r.tick, LEFT | DRIFT], [r.tick + 36, 0]];
    advance(r, inputs, 0, r.tick + 35);
    expect(r.drift).toBe(1);
    expect(r.charge).toBeGreaterThanOrEqual(CHARGE[0]);
    advance(r, inputs, 1, r.tick + 2);
    expect(r.boost).toBeGreaterThan(0);
  });

  it('brakes to a stop and counts no checkpoint while standing', () => {
    const r = createRun('medium', 9, 1);
    r.keys = BRAKE;
    for (let i = 0; i < 300; i++) step(r);
    expect(speed(r)).toBe(0);
    expect(r.cp).toBe(0);
  });

  it('asks for at least one lap and more in longer rounds', () => {
    expect(goalFor('easy', 1, 20)).toBe(1);
    expect(goalFor('easy', 1, 300)).toBeGreaterThan(goalFor('easy', 1, 150));
  });

  it('sensitivity changes how fast the steering bites, not how far it turns', () => {
    const yawAfter = (sens: number, ticks: number) => {
      const r = createRun('easy', 4, 3);
      autoplay(r, 200, [], 0);
      applyInput(r, SENS + sens);
      r.yaw = 0;
      applyInput(r, L);
      for (let i = 0; i < ticks; i++) step(r);
      return r.yaw;
    };
    expect(createRun('easy', 4, 3).sens).toBe(SENS_DEFAULT);
    expect(yawAfter(10, 2)).toBeGreaterThan(yawAfter(1, 2) * 2);
    expect(yawFollow(10)).toBeLessThanOrEqual(0.6);
    expect(yawFollow(SENS_DEFAULT)).toBeCloseTo(0.311, 3);
    const r = createRun('easy', 4, 3);
    applyInput(r, SENS + 99);
    expect(r.sens).toBe(10);
  });
});

describe('drift items and obstacles', () => {
  // A run parked at track point i, offset `off`, standing still; nothing else on the road unless added.
  const parked = (diff: 'easy' | 'medium' | 'hard', seed: number, i: number, off = 0, events: Ev[] = [], slot = 0) => {
    const r = createRun(diff, seed, 3, slot, events);
    const t = r.track;
    t.crates.length = 0;
    t.barrels.length = 0;
    r.x = t.x[i] - t.ty[i] * off;
    r.y = t.y[i] + t.tx[i] * off;
    r.seg = i;
    r.keys = BRAKE;
    return r;
  };

  it('places 3 rows of 4 boxes, crates by difficulty and barrel lanes', () => {
    for (const [diff, crates, lanes] of [['easy', 4, 0], ['medium', 6, 1], ['hard', 8, 2]] as const) {
      const t = makeTrack(diff, 4242);
      expect(t.boxes).toHaveLength(12);
      expect(t.crates).toHaveLength(crates);
      expect(t.barrels).toHaveLength(lanes);
      for (const c of t.crates) expect(Math.abs(c.off)).toBeLessThan(t.hw);
    }
  });

  it('item boxes give the same seeded items to everyone', () => {
    const counts = [0, 0, 0, 0, 0];
    for (let k = 0; k < 400; k++) counts[itemFor(7, k)]++;
    expect(counts[0]).toBe(0);
    expect(counts[BOOST]).toBeGreaterThan(110);
    expect(counts[SHIELD]).toBeGreaterThan(70);
    expect(counts[MISSILE]).toBeGreaterThan(50);
    expect(counts[TRAP]).toBeGreaterThan(50);
    const a = createRun('medium', 31, 1);
    const b = createRun('medium', 31, 1);
    const la = autoplay(a, 1800);
    autoplay(b, 1800);
    expect(a.pickups).toBeGreaterThan(0);
    expect(b.used).toEqual(a.used);
    expect(la.some(([, k]) => k === USE)).toBe(true);
  });

  it('a box gives an item only when the slot is empty and comes back after 120 ticks', () => {
    const t = makeTrack('easy', 9001);
    const box = t.boxes[0];
    const r = parked('easy', 9001, box.i, box.off);
    step(r);
    expect(r.item).toBe(itemFor(r.seed, 0));
    expect(r.boxAt[0]).toBe(r.tick + 120);
    const held = r.item;
    r.boxAt[0] = 0;
    step(r);
    expect(r.item).toBe(held);
    expect(r.pickups).toBe(1);
  });

  it('USE spends the item: boost, shield, and missiles and traps logged for the server', () => {
    const r = createRun('easy', 7, 1);
    r.item = BOOST;
    applyInput(r, USE);
    expect(r.boost).toBe(90);
    expect(r.item).toBe(0);
    r.item = SHIELD;
    applyInput(r, USE);
    expect(r.shield).toBe(360);
    r.item = MISSILE;
    applyInput(r, USE);
    r.item = TRAP;
    applyInput(r, USE);
    expect(r.used.map((u) => u.item)).toEqual([MISSILE, TRAP]);
    applyInput(r, USE);
    expect(r.used).toHaveLength(2);
  });

  it('a trap spins a car once, never its owner, and a shield takes one hit', () => {
    const t = makeTrack('easy', 9002);
    const i = 80;
    const at = [Math.round(t.x[i] * 10), Math.round(t.y[i] * 10)];
    const own = parked('easy', 9002, i, 0, [[0, EV_TRAP, 0, -1, at[0], at[1]]], 0);
    advance(own, [], 0, 40);
    expect(own.stun).toBe(0);
    const ev: Ev[] = [[0, EV_TRAP, 1, -1, at[0], at[1]], [0, EV_TRAP, 2, -1, at[0], at[1]]];
    const r = parked('easy', 9002, i, 0, ev, 0);
    r.shield = 360;
    advance(r, [], 0, 1);
    expect(r.shield).toBe(0);
    expect(r.stun).toBe(45);
    advance(r, [], 0, 200);
    expect(r.stun).toBe(0);
  });

  it('a missile hit stuns its target at its tick and nobody else; a run that is over ignores it', () => {
    const ev: Ev[] = [[50, EV_HIT, 1, 0, 0, 0]];
    const a = createRun('medium', 7, 3, 0, ev);
    const b = createRun('medium', 7, 3, 2, ev);
    autoplay(a, 49);
    autoplay(b, 49);
    expect(a.stun).toBe(0);
    step(a);
    step(b);
    expect(a.stun).toBe(45);
    expect(a.hitAt).toBe(50);
    expect(b.stun).toBe(0);
    const done = createRun('medium', 7, 3, 0, ev);
    done.doneAt = 10;
    advance(done, [], 0, 60);
    expect(done.stun).toBe(0);
  });

  it('events at one tick apply in log order', () => {
    const t = makeTrack('easy', 9003);
    const i = 90;
    const ev: Ev[] = [[10, EV_TRAP, 1, -1, Math.round(t.x[i] * 10), Math.round(t.y[i] * 10)], [40, EV_HIT, 1, 0, 0, 0]];
    const r = parked('easy', 9003, i, 0, ev, 0);
    r.shield = 360;
    advance(r, [], 0, 40);
    expect(r.shield).toBe(0);
    expect(r.stun).toBe(45);
  });

  it('crates spin a car unless it boosts, and break for that car only', () => {
    const t = makeTrack('hard', 9004);
    const c = t.crates[0];
    const r = createRun('hard', 9004, 3);
    r.x = t.x[c.i] - t.ty[c.i] * c.off;
    r.y = t.y[c.i] + t.tx[c.i] * c.off;
    r.seg = c.i;
    step(r);
    expect(r.stun).toBe(45);
    expect(r.cratesGone[0]).toBe(true);
    const b = createRun('hard', 9004, 3);
    b.x = r.x;
    b.y = r.y;
    b.seg = c.i;
    b.boost = 50;
    step(b);
    expect(b.stun).toBe(0);
    expect(b.cratesGone[0]).toBe(true);
  });

  it('barrels roll across their lane on a 240-tick timer', () => {
    const t = makeTrack('hard', 9005);
    const lane = t.barrels[0];
    const p0 = barrelAt(t, lane, 0);
    const p120 = barrelAt(t, lane, 120);
    const p240 = barrelAt(t, lane, 240);
    expect(p240).toEqual(p0);
    expect(Math.abs(p120.off - p0.off)).toBeGreaterThan(0);
    expect(makeTrack('easy', 9005).barrels).toHaveLength(0);
  });

  it('a run rebuilt after a late event matches one that had it from the start', () => {
    const log = autoplay(createRun('medium', 33, 2, 0, []), 900);
    const ev: Ev[] = [];
    const late = createRun('medium', 33, 2, 0, ev);
    advance(late, log, 0, 600);
    ev.push([300, EV_HIT, 1, 0, 0, 0]);
    const again = rebuild(late, log, 600);
    const early = createRun('medium', 33, 2, 0, [[300, EV_HIT, 1, 0, 0, 0]]);
    advance(early, log, 0, 600);
    expect([again.x, again.y, again.tick, again.hitAt]).toEqual([early.x, early.y, early.tick, early.hitAt]);
    expect(again.x).not.toBe(late.x);
  });

  it('a missile goes to the racer just ahead, the leader\'s to the one behind, and is lost with nobody else racing', () => {
    const use = { tick: 100, item: MISSILE, x: 0, y: 0 };
    expect(eventFor(use, 0, 50, [{ slot: 1, standing: 90 }, { slot: 2, standing: 70 }, { slot: 3, standing: 10 }])).toEqual([160, EV_HIT, 0, 2, 0, 0]);
    expect(eventFor(use, 0, 99, [{ slot: 1, standing: 90 }, { slot: 3, standing: 10 }])).toEqual([160, EV_HIT, 0, 1, 0, 0]);
    expect(eventFor(use, 0, 99, [])).toBeNull();
    expect(eventFor({ tick: 100, item: TRAP, x: 1.26, y: -3 }, 2, 0, [])).toEqual([130, EV_TRAP, 2, -1, 13, -30]);
  });

  it('standing orders runs by how far along they are', () => {
    const a = createRun('easy', 7, 3);
    const b = createRun('easy', 7, 3);
    autoplay(a, 600);
    autoplay(b, 300);
    expect(standing(a)).toBeGreaterThan(standing(b));
  });
});
