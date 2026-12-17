import { describe, expect, it } from 'vitest';
import {
  advance, applyInput, autoplay, barrelAt, BOOST, BRAKE, CHARGE, createRun, DRIFT, EV_HIT, EV_TRAP, goalFor, itemFor, LEFT as L, LEFT, MISSILE, progress,
  eventFor, rebuild, SENS, SENS_DEFAULT, SHIELD, speed, standing, step, TRAP, USE, yawFollow, type Ev, type Input,
  ARM_EVERY, armAt, EV_FREEZE, EV_HOLE, FREEZE, FREEZE_TICKS, HOLE, HOLE_ARM, HOP, LOST_TICKS, meteorStrikes, meteorWarn, SAFE_TICKS,
  WARP, WARP_PTS, WAVE, WAVE_DELAY,
  EV_PLACE, EV_REROLL, EV_SWAP, PICKED_SWAP, PORT_TICKS, SWAP, swapCancelled, swapDue, swapPlaces, type Run,
} from './sim.ts';
import { CP, GAP, isGap, makeTrack, METEOR_EVERY, offset, RAIL_L, RAIL_R, RAMP_LEN, STEP, VERGE } from './track.ts';
import { VMAX } from './sim.ts';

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

describe('drift hills and jumps', () => {
  /** A run on the centre line at point `i`, nose along the track, moving at `v`. */
  const rolling = (diff: 'easy' | 'medium' | 'hard', seed: number, i: number, v: number) => {
    const r = createRun(diff, seed, 3);
    const t = r.track;
    Object.assign(r, { x: t.x[i], y: t.y[i], seg: i, hx: t.tx[i], hy: t.ty[i], vx: t.tx[i] * v, vy: t.ty[i] * v });
    return r;
  };

  it('every track has its ramps and rolling hills that stay above the sea', () => {
    for (const [diff, ramps] of [['easy', 2], ['medium', 3], ['hard', 4]] as const) {
      for (let seed = 1; seed <= 12; seed++) {
        const t = makeTrack(diff, seed * 811);
        expect(t.ramps).toHaveLength(ramps);
        let low = Infinity;
        let steep = 0;
        for (let i = 0; i < t.n; i++) {
          low = Math.min(low, t.z[i]);
          steep = Math.max(steep, Math.abs(t.z[(i + 1) % t.n] - t.z[i]) / STEP);
        }
        expect(low).toBeCloseTo(0.6, 6);
        expect(steep).toBeLessThan(0.35);
      }
    }
  });

  it('at full speed a kart flies over the crates past a ramp and lands with a boost', () => {
    const r = rolling('medium', 3131, 0, VMAX);
    const p = r.track.ramps[0];
    Object.assign(r, rolling('medium', 3131, (p - 4 + r.track.n) % r.track.n, VMAX));
    while (r.landAt < 0 && r.tick < 300) step(r);
    expect(r.jumpAt).toBeGreaterThan(0);
    expect(r.landAt - r.jumpAt).toBeGreaterThan(25);
    expect(r.boostAt).toBe(r.landAt);
    for (let k = 0; k < 30; k++) step(r);
    expect(r.stun).toBe(0);
    expect(r.hitAt).toBe(-1);
  });

  it('a slow kart drops short of the crates and crashes into them', () => {
    const t = makeTrack('medium', 3131);
    const p = t.ramps[0];
    const r = rolling('medium', 3131, (p + RAMP_LEN) % t.n, 0.22);
    r.keys = BRAKE;
    while (r.landAt < 0 && r.tick < 300) step(r);
    expect(r.jumpAt).toBeGreaterThan(0);
    r.keys = 0;
    for (let k = 0; k < 60 && r.hitAt < 0; k++) step(r);
    expect(r.hitAt).toBeGreaterThan(r.landAt);
  });

  it('uphill slows the kart and downhill speeds it up', () => {
    const t = makeTrack('hard', 5151);
    const clear = (i: number) => t.ramps.every((p) => Math.min((i - p + t.n) % t.n, (p - i + t.n) % t.n) > 30);
    const grade = (i: number) => t.z[(i + 6) % t.n] - t.z[i];
    const pts = Array.from({ length: t.n }, (_, i) => i).filter(clear).sort((a, b) => grade(a) - grade(b));
    const run = (i: number) => {
      const r = rolling('hard', 5151, i, VMAX);
      for (let k = 0; k < 20; k++) step(r);
      return speed(r);
    };
    const up = run(pts[pts.length - 1]);
    const down = run(pts[0]);
    expect(up).toBeLessThan(VMAX);
    expect(down).toBeGreaterThan(VMAX);
    expect(down - up).toBeGreaterThan(0.05);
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
      expect(t.crates).toHaveLength(crates + 3 * t.ramps.length);
      expect(t.barrels).toHaveLength(lanes);
      for (const c of t.crates) expect(Math.abs(c.off)).toBeLessThan(t.hw);
    }
  });

  it('item boxes give the same seeded items to everyone', () => {
    const counts: number[] = Array(SWAP + 1).fill(0);
    for (let k = 0; k < 400; k++) counts[itemFor(7, k)]++;
    expect(counts[0]).toBe(0);
    expect(counts[BOOST]).toBeGreaterThan(110);
    expect(counts[SHIELD]).toBeGreaterThan(70);
    expect(counts[MISSILE]).toBeGreaterThan(50);
    expect(counts[TRAP]).toBeGreaterThan(25);
    expect(counts[SWAP]).toBeGreaterThan(25);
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
    const t = makeTrack('hard', 4242);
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

describe('drift space map', () => {
  const spaceSeed = (from: number) => {
    for (let s = from; ; s++) if (makeTrack('hard', s).space) return s;
  };
  const S = spaceSeed(7000);
  const T = makeTrack('hard', S);
  /** A run on the centre line (or `off` across) at point i, nose along the road at speed v; crates and arms out of the way. */
  const at = (i: number, v = 0, off = 0, slot = 0, events: Ev[] = [], seed = S) => {
    const r = createRun('hard', seed, 3, slot, events);
    const t = r.track;
    Object.assign(r, { x: t.x[i] - t.ty[i] * off, y: t.y[i] + t.tx[i] * off, seg: i, hx: t.tx[i], hy: t.ty[i], vx: t.tx[i] * v, vy: t.ty[i] * v });
    r.cratesGone.fill(true);
    r.armHit.fill(1e9);
    return r;
  };
  const near = (i: number, list: number[], d: number) => list.some((p) => Math.min((i - p + T.n) % T.n, (p - i + T.n) % T.n) < d);
  const straight = (i: number) => !near(i, T.ramps, 60) && !near(i, T.arms.map((a) => a.i), 20) && !near(i, T.meteors.map((m) => m.i), 10) && i > 40 && i < T.n - 40;

  it('only hard tracks can be space; about half are', () => {
    let space = 0;
    for (let s = 1; s <= 60; s++) {
      expect(makeTrack('easy', s).space || makeTrack('medium', s).space).toBe(false);
      if (makeTrack('hard', s * 131).space) space++;
    }
    expect(space).toBeGreaterThan(15);
    expect(space).toBeLessThan(45);
  });

  it('a space track has a gap after every ramp, arms and meteors instead of barrels, rails at the start', () => {
    for (let k = 0; k < 8; k++) {
      const t = makeTrack('hard', spaceSeed(7000 + k * 50));
      expect(t.ramps).toHaveLength(4);
      for (const p of t.ramps) {
        expect(isGap(t, p + RAMP_LEN)).toBe(false);
        for (let g = 1; g <= GAP; g++) expect(isGap(t, (p + RAMP_LEN + g) % t.n)).toBe(true);
        expect(isGap(t, (p + RAMP_LEN + GAP + 1) % t.n)).toBe(false);
      }
      expect(t.barrels).toHaveLength(0);
      expect(t.arms).toHaveLength(2);
      expect(t.meteors).toHaveLength(3);
      for (let i = 0; i <= 24; i++) expect(t.rail[i]).toBe(RAIL_L | RAIL_R);
    }
    expect(makeTrack('hard', 4242).rail.every((b) => b === (RAIL_L | RAIL_R))).toBe(true);
  });

  it('a kart over an open edge floats off, then comes back still at its last checkpoint, safe for a moment', () => {
    const i = Array.from({ length: T.n }, (_, k) => k).find((k) => straight(k) && T.rail[k] !== (RAIL_L | RAIL_R) && T.rail[k + 3] === T.rail[k])!;
    const side = T.rail[i] & RAIL_L ? -1 : 1;
    const r = at(i, 0.3, side * (T.hw - 0.3));
    r.vx += -T.ty[i] * side * 0.6;
    r.vy += T.tx[i] * side * 0.6;
    for (let k = 0; k < 20 && !r.lost; k++) step(r);
    expect(r.lost).toBe(LOST_TICKS);
    expect(r.lostSide).toBe(side);
    const [x, y] = [r.x, r.y];
    for (let k = 1; k < LOST_TICKS; k++) step(r);
    expect([r.x, r.y]).toEqual([x, y]);
    step(r);
    expect(r.lost).toBe(0);
    expect(speed(r)).toBe(0);
    expect(r.safe).toBe(SAFE_TICKS);
    const ramp = T.ramps.find((p) => p <= 45);
    expect(r.seg).toBe(ramp === undefined ? 0 : ramp + RAMP_LEN + GAP + 3);
    expect(r.cp).toBe(T.cps.filter((c) => c > 0 && c <= r.seg).length);
    // Safe: a meteor or crate does nothing.
    applyInput(r, BRAKE);
    r.cratesGone.fill(false);
    const c = r.track.crates[0];
    Object.assign(r, { x: T.x[c.i] - T.ty[c.i] * c.off, y: T.y[c.i] + T.tx[c.i] * c.off, seg: c.i });
    step(r);
    expect(r.hitAt).toBe(-1);
  });

  it('full speed clears a gap; too slow drops into it and respawns past it when the checkpoint has no run-up', () => {
    const p = T.ramps[0];
    const fast = at(p - 6, VMAX);
    while (fast.landAt < 0 && fast.tick < 300) step(fast);
    expect(fast.lostAt).toBe(-1);
    expect(fast.landAt - fast.jumpAt).toBeGreaterThan(30);
    expect(fast.boostAt).toBe(fast.landAt);

    const slow = at(p + RAMP_LEN, 0.15);
    const k = T.cps.filter((c) => c <= p).length - 1;
    slow.cp = k;
    for (let s = 0; s < 120 && !slow.lost; s++) step(slow);
    expect(slow.lost).toBeGreaterThan(0);
    expect(slow.lostSide).toBe(0);
    for (let s = 0; s < LOST_TICKS; s++) step(slow);
    expect(slow.lost).toBe(0);
    const runUp = p - T.cps[k];
    expect(slow.seg).toBe(runUp < 45 ? (p + RAMP_LEN + GAP + 3) % T.n : T.cps[k]);
    expect(isGap(T, slow.seg)).toBe(false);
  });

  it('warp jumps 15 points ahead to the centre, keeps the speed and counts checkpoints, never across the lap line', () => {
    const i = T.cps[3] - 5;
    const r = at(i, 0.5, 2);
    r.cp = 2;
    r.item = WARP;
    applyInput(r, USE);
    expect(r.seg).toBe(isGap(T, i + WARP_PTS) ? r.seg : i + WARP_PTS);
    expect(r.cp).toBe(3);
    expect(r.warpAt).toBe(0);
    expect(speed(r)).toBeCloseTo(0.5, 6);
    expect(offset(T, r.seg, r.x, r.y)).toBeCloseTo(0, 6);
    const end = at(T.n - 6, 0.5);
    end.cp = CP - 1;
    end.item = WARP;
    applyInput(end, USE);
    expect(end.seg).toBe(T.n - 2);
    expect(end.cp).toBe(CP - 1);
  });

  it('jet hop leaves the ground anywhere and lands without a speed penalty', () => {
    const i = Array.from({ length: T.n }, (_, k) => k).find((k) => straight(k) && T.rail[k] === (RAIL_L | RAIL_R))!;
    const r = at(i, 0.5);
    r.item = HOP;
    applyInput(r, USE);
    expect(r.flying).toBe(true);
    while (r.landAt < 0 && r.tick < 200) step(r);
    expect(r.landAt - r.jumpAt).toBeGreaterThan(45);
    expect(r.lostAt).toBe(-1);
    expect(speed(r)).toBeGreaterThan(0.4);
  });

  it('the freeze ray goes to the racer ahead and takes the keys away for a while', () => {
    const ev = eventFor({ tick: 0, item: FREEZE, x: 0, y: 0 }, 0, 10, [{ slot: 1, standing: 20 }, { slot: 2, standing: 5 }])!;
    expect(ev).toEqual([20, EV_FREEZE, 0, 1, 0, 0]);
    const i = Array.from({ length: T.n }, (_, k) => k).find((k) => straight(k) && T.rail[k] === (RAIL_L | RAIL_R))!;
    const r = at(i, 0.4, 0, 1, [ev]);
    for (let k = 0; k < 20; k++) step(r);
    expect(r.frozen).toBe(FREEZE_TICKS);
    applyInput(r, LEFT);
    for (let k = 0; k < 10; k++) step(r);
    expect(r.yaw).toBe(0);
    const other = at(i, 0.4, 0, 2, [ev]);
    for (let k = 0; k < 20; k++) step(other);
    expect(other.frozen).toBe(0);
  });

  it('a black hole pulls karts near it and its core spins them out; its owner is left alone', () => {
    const i = Array.from({ length: T.n }, (_, k) => k).find((k) => straight(k) && T.rail[k] === (RAIL_L | RAIL_R))!;
    const hx = Math.round((T.x[i + 6] - T.ty[i + 6] * 4) * 10);
    const hy = Math.round((T.y[i + 6] + T.tx[i + 6] * 4) * 10);
    const ev = eventFor({ tick: 0, item: HOLE, x: hx / 10, y: hy / 10 }, 1, 0, [])!;
    expect(ev).toEqual([HOLE_ARM, EV_HOLE, 1, -1, hx, hy]);
    const pulled = at(i, 0, 0, 0, [ev]);
    const free = at(i, 0, 0, 0, []);
    const owner = at(i, 0, 0, 1, [ev]);
    for (let k = 0; k < 50; k++) [pulled, free, owner].forEach(step);
    expect(offset(T, pulled.seg, pulled.x, pulled.y)).toBeGreaterThan(offset(T, free.seg, free.x, free.y) + 0.3);
    expect([owner.x, owner.y]).toEqual([free.x, free.y]);
    const core = at(i, 0, 0, 0, [[1, EV_HOLE, 1, -1, Math.round(T.x[i] * 10), Math.round(T.y[i] * 10)]]);
    step(core);
    expect(core.hitAt).toBe(1);
  });

  it('a shockwave shoves karts across the road, away from its side, but not its owner', () => {
    const i = Array.from({ length: T.n }, (_, k) => k).find((k) => straight(k) && T.rail[k] === (RAIL_L | RAIL_R))!;
    const ev = eventFor({ tick: 0, item: WAVE, x: T.x[i] + T.ty[i] * 3, y: T.y[i] - T.tx[i] * 3 }, 1, 0, [])!;
    expect(ev[0]).toBe(WAVE_DELAY);
    const r = at(i, 0, 1, 0, [ev]);
    const owner = at(i, 0, 1, 1, [ev]);
    for (let k = 0; k < WAVE_DELAY; k++) [r, owner].forEach(step);
    expect(r.knockAt).toBe(WAVE_DELAY);
    expect(owner.knockAt).toBe(-1);
    expect(r.vx * -T.ty[i] + r.vy * T.tx[i]).toBeGreaterThan(0.2);
  });

  it('a satellite arm knocks a kart in its path; a meteor spot warns, then strikes', () => {
    const a = T.arms[0];
    const tick = 60;
    const m = armAt(T, a, tick);
    const r = at(a.i, 0);
    r.armHit.fill(-999);
    Object.assign(r, { tick: tick - 1, x: m.px + m.ux * m.len * 0.5, y: m.py + m.uy * m.len * 0.5, keys: BRAKE });
    step(r);
    expect(r.knockAt).toBe(tick);
    expect(armAt(T, a, tick + ARM_EVERY)).toEqual(m);

    const met = T.meteors[0];
    const hitTick = met.phase > 0 ? met.phase : METEOR_EVERY;
    expect(meteorWarn(met, hitTick - 45)).toBe(true);
    expect(meteorWarn(met, hitTick)).toBe(false);
    expect(meteorStrikes(met, hitTick)).toBe(true);
    const k = at(met.i, 0, met.off);
    Object.assign(k, { tick: hitTick - 1, keys: BRAKE });
    step(k);
    expect(k.hitAt).toBe(hitTick);
  });

  it('space runs replay to the same bits, and space items are seeded like coast ones', () => {
    const log = autoplay(createRun('hard', S, 2), 4000);
    const a = createRun('hard', S, 2);
    const b = createRun('hard', S, 2);
    advance(a, log, 0, 4000);
    advance(b, log, 0, 4000);
    expect([a.x, a.y, a.cp, a.lostAt]).toEqual([b.x, b.y, b.cp, b.lostAt]);
    for (let n = 0; n < 40; n++) expect([WARP, HOP, FREEZE, HOLE, WAVE, SWAP]).toContain(itemFor(S, n, true));
  });
});

describe('drift swap', () => {
  const SEED = 4242;
  // Two karts on one log: A (slot 0) behind B (slot 1), both driving.
  const pair = (events: Ev[]) => {
    const a = createRun('hard', SEED, 3, 0, events);
    const b = createRun('hard', SEED, 3, 1, events);
    for (const r of [a, b]) [r.track.crates.length, r.track.barrels.length] = [0, 0];
    autoplay(b, 120);
    autoplay(a, 120);
    a.item = SWAP;
    return { a, b };
  };
  const toTick = (r: Run, tick: number) => advance(r, [], 0, tick);

  it('the user goes into a portal for 2 s and the racer ahead is warned', () => {
    const events: Ev[] = [];
    const { a } = pair(events);
    applyInput(a, USE);
    expect(a.port).toBe(true);
    expect(a.used.at(-1)).toMatchObject({ tick: 120, item: SWAP });
    const ev = eventFor(a.used.at(-1)!, 0, 10, [{ slot: 1, standing: 20 }, { slot: 2, standing: 5 }])!;
    expect(ev).toEqual([120 + PORT_TICKS, EV_SWAP, 0, 1, 0, 0]);
    const [x, y] = [a.x, a.y];
    toTick(a, 200);
    expect([a.x, a.y]).toEqual([x, y]);
    applyInput(a, USE);
    expect(a.port).toBe(true);
  });

  it('the place events trade both karts\' spots and checkpoints; a shield blocks it', () => {
    const events: Ev[] = [];
    const { a, b } = pair(events);
    applyInput(a, USE);
    const T = 120 + PORT_TICKS;
    events.push([T, EV_SWAP, 0, 1, 0, 0]);
    expect(swapDue(events[0], events)).toBe(T);
    toTick(a, T - 1);
    toTick(b, T - 1);
    const [ac, bc] = [a.cp, b.cp];
    const places = swapPlaces(events[0], (s) => { const r = s ? b : a; return { ...r, tick: T } as Run; });
    expect(places).toHaveLength(2);
    expect(places[0].slice(0, 4)).toEqual([T, EV_PLACE, 0, bc]);
    expect(places[1].slice(0, 4)).toEqual([T, EV_PLACE, 1, ac]);
    events.push(...places);
    expect(swapDue(events[0], events)).toBe(-1);
    const [bs, as] = [b.seg, a.seg];
    step(a);
    step(b);
    expect(a.port).toBe(false);
    expect(a.portedAt).toBe(T);
    expect(Math.abs(a.seg - bs)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.seg - as)).toBeLessThanOrEqual(1);
    expect([a.cp, b.cp]).toEqual([bc, ac]);

    const ev2: Ev[] = [[T, EV_SWAP, 0, 1, 0, 0]];
    const s = createRun('hard', SEED, 3, 1, ev2);
    autoplay(s, T - 1);
    s.shield = 100;
    step(s);
    expect([s.shield, s.blockAt, s.port]).toEqual([0, T, false]);
    const home = swapPlaces(ev2[0], (slot) => (slot ? s : { ...s, slot: 0, cp: 1, seg: 40 } as Run));
    expect(home).toEqual([[T, EV_PLACE, 0, 1, 40, expect.any(Number)]]);
  });

  it('a missile on the user while it goes in calls the swap off for both karts', () => {
    const T = 120 + PORT_TICKS;
    const events: Ev[] = [[200, EV_HIT, 2, 0, 0, 0], [T, EV_SWAP, 0, 1, 0, 0]];
    expect(swapCancelled(events[1], events)).toBe(true);
    expect(swapDue(events[1], events)).toBe(-1);
    expect(swapCancelled(events[1], [[T, EV_HIT, 2, 0, 0, 0], events[1]])).toBe(false);
    const { a, b } = pair(events);
    applyInput(a, USE);
    toTick(a, 199);
    expect(a.port).toBe(true);
    step(a);
    expect([a.port, a.portedAt, a.hitAt]).toEqual([false, 200, 200]);
    toTick(b, T);
    expect([b.port, b.blockAt]).toEqual([false, -1]);
  });

  it('a target with nobody answering waits a second in the portal, then drives on', () => {
    const r = createRun('hard', SEED, 3, 1, [[100, EV_SWAP, 0, 1, 0, 0]]);
    autoplay(r, 99);
    step(r);
    expect(r.port).toBe(true);
    toTick(r, 159);
    expect(r.port).toBe(true);
    step(r);
    expect(r.port).toBe(false);
  });

  it('the leader never keeps a swap: the server rerolls the pickup', () => {
    const use = { tick: 300, item: PICKED_SWAP, x: 0, y: 0 };
    expect(eventFor(use, 0, 50, [{ slot: 1, standing: 10 }])).toEqual([300, EV_REROLL, 0, 0, 0, 0]);
    expect(eventFor(use, 0, 50, [{ slot: 1, standing: 90 }])).toBeNull();
    expect(eventFor({ ...use, item: SWAP }, 0, 50, [{ slot: 1, standing: 10 }])).toEqual([300 + PORT_TICKS, EV_SWAP, 0, -1, 0, 0]);
    let n = 0;
    while (itemFor(SEED, n) !== SWAP) n++;
    const t = makeTrack('easy', SEED);
    const box = t.boxes[0];
    for (const rerolled of [false, true]) {
      const r = createRun('easy', SEED, 3, 0, []);
      [r.track.crates.length, r.track.barrels.length] = [0, 0];
      [r.x, r.y, r.seg, r.keys, r.pickups] = [t.x[box.i] - t.ty[box.i] * box.off, t.y[box.i] + t.tx[box.i] * box.off, box.i, BRAKE, n];
      if (rerolled) r.events.push([1, EV_REROLL, 0, 0, 0, 0]);
      step(r);
      expect(r.item).toBe(rerolled ? BOOST : SWAP);
      expect(r.used.at(-1)).toMatchObject({ tick: 1, item: PICKED_SWAP });
    }
  });
});
