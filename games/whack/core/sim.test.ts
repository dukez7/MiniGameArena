import { describe, expect, it } from 'vitest';
import { advanceSession, autoplay, BOMB, createSession, goalFor, GOLD, holeCount, popsAt, RAT, tap, type Session } from './sim.ts';

const DIFFS = ['easy', 'medium', 'hard'] as const;
const DEFAULT_LIMIT = { easy: 120, medium: 240, hard: 360 };
const sec = (s: number) => Math.round(s * 60);

/** Generates pops up to `tick` and returns them. */
const popsUntil = (s: Session, tick: number) => {
  popsAt(s, tick);
  return s.pops.filter((p) => p.up < tick);
};

/** Steps the session to `tick` with no taps. */
const goTo = (s: Session, tick: number) => advanceSession(s, [], 0, tick);

describe('whack sim', () => {
  it('has 9, 12 and 16 holes on easy, medium and hard', () => {
    expect(DIFFS.map(holeCount)).toEqual([9, 12, 16]);
  });

  it('is deterministic per seed', () => {
    const a = popsUntil(createSession('medium', 123456, 10), 3600);
    const b = popsUntil(createSession('medium', 123456, 10), 3600);
    const c = popsUntil(createSession('medium', 654321, 10), 3600);
    expect(a.length).toBeGreaterThan(20);
    expect(a).toEqual(b);
    expect(c).not.toEqual(a);
  });

  it('never pops into an occupied hole and respects the max at once', () => {
    const max = { easy: 1, medium: 2, hard: 3 };
    for (const diff of DIFFS) {
      for (const seed of [111111, 222222]) {
        const s = createSession(diff, seed, 10);
        let peak = 0;
        for (let t = 0; t <= 7200; t++) {
          const up = popsAt(s, t);
          const holes = up.map((i) => s.pops[i].hole);
          expect(new Set(holes).size).toBe(holes.length);
          expect(holes.every((h) => h >= 0 && h < holeCount(diff))).toBe(true);
          // Hard bombs come in clusters on top of the rats; only rats count toward the max.
          peak = Math.max(peak, up.filter((i) => diff !== 'hard' || s.pops[i].kind !== BOMB).length);
        }
        expect(peak).toBeLessThanOrEqual(max[diff]);
        expect(peak).toBe(max[diff]);
      }
    }
  });

  it('speeds up over the round down to a floor', () => {
    for (const [diff, first, floor] of [['easy', 72, 36], ['medium', 60, 27]] as const) {
      const ramp = sec((DEFAULT_LIMIT[diff] * 2) / 3);
      const pops = popsUntil(createSession(diff, 333333, 10), ramp + sec(30)).filter((p) => p.kind === RAT);
      expect(pops[0].down - pops[0].up).toBe(first);
      const late = pops.filter((p) => p.up >= ramp);
      expect(late.length).toBeGreaterThan(0);
      expect(late.every((p) => p.down - p.up === floor)).toBe(true);
    }
  });

  it('puts no bombs on easy, about 8% of pops on medium, over 20% on hard', () => {
    expect(popsUntil(createSession('easy', 444444, 10), 7200).some((p) => p.kind === BOMB)).toBe(false);
    const share = (diff: 'medium' | 'hard') => {
      const pops = popsUntil(createSession(diff, 444444, 10), sec(300));
      return pops.filter((p) => p.kind === BOMB).length / pops.length;
    };
    expect(share('medium')).toBeGreaterThan(0.04);
    expect(share('medium')).toBeLessThan(0.13);
    expect(share('hard')).toBeGreaterThan(0.16);
    expect(share('hard')).toBeLessThan(0.3);
  });

  it('on hard, bombs pop in clusters (4 cells next to each other), rarely as many as 5', () => {
    const sizes: number[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const s = createSession('hard', seed, 0);
      popsAt(s, sec(210));
      const byTick = new Map<number, number[]>();
      for (const p of s.pops) if (p.kind === BOMB) byTick.set(p.up, [...(byTick.get(p.up) ?? []), p.hole]);
      for (const holes of byTick.values()) {
        sizes.push(holes.length);
        // Each bomb of a cluster touches another one of it.
        if (holes.length > 1) for (const h of holes) expect(holes.some((g) => Math.abs((g >> 2) - (h >> 2)) + Math.abs((g & 3) - (h & 3)) === 1)).toBe(true);
      }
    }
    const share = (n: number) => sizes.filter((k) => k >= n).length / sizes.length;
    expect(Math.max(...sizes)).toBe(5);
    expect(share(2)).toBeGreaterThan(0.35);
    expect(share(5)).toBeLessThan(0.12);
  });

  it('on hard, a smashed bomb sets off the bombs next to it (4 sides) and theirs, up to 5, -3 each', () => {
    const touch = (a: number, b: number) => Math.abs((a >> 2) - (b >> 2)) + Math.abs((a & 3) - (b & 3)) === 1;
    let checked = 0;
    let big = false;
    for (let seed = 1; seed <= 40; seed++) {
      const s = createSession('hard', seed, 1e6);
      for (let t = 0; t < sec(210); t += 7) {
        goTo(s, t);
        const bombs = popsAt(s, t).filter((i) => s.pops[i].kind === BOMB && !s.hit[i]);
        if (bombs.length < 2) continue;
        // Expected: the bombs connected to the first one, capped at 9.
        const set = [bombs[0]];
        for (let k = 0; k < set.length; k++) for (const b of bombs) if (!set.includes(b) && touch(s.pops[set[k]].hole, s.pops[b].hole)) set.push(b);
        const n = Math.min(5, set.length);
        s.score = 100;
        const r = tap(s, s.pops[bombs[0]].hole);
        expect(r.kind).toBe('bomb');
        expect(1 + (r.chain?.length ?? 0)).toBe(n);
        expect(r.delta).toBe(-3 * n);
        for (const k of r.chain ?? []) expect(s.hit[k]).toBe(true);
        if (n >= 4) big = true;
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(50);
    expect(big).toBe(true);
  });

  it('on medium, a bomb never sets off another: always -3', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const m = createSession('medium', seed, 1e6);
      for (const bomb of popsUntil(m, sec(150)).filter((p) => p.kind === BOMB)) {
        goTo(m, bomb.up);
        m.score = 10;
        expect(tap(m, bomb.hole)).toEqual({ kind: 'bomb', pop: m.pops.indexOf(bomb), delta: -3 });
      }
    }
  });

  it('puts golden rats (Juejue) only on medium and hard, up half as long as a rat popping then, worth +3', () => {
    expect(popsUntil(createSession('easy', 444444, 10), 7200).some((p) => p.kind === GOLD)).toBe(false);
    // How long a rat popping at `tick` stays up: 60 ticks at the start, down to 27 at the end of the ramp.
    const ratUp = (rampSec: number, tick: number) => Math.round(60 + ((27 - 60) * Math.min(tick, sec(rampSec))) / sec(rampSec));
    for (const [diff, rampSec] of [['medium', 160], ['hard', 240]] as const) {
      const s = createSession(diff, 444444, 1000);
      const pops = popsUntil(s, sec(300));
      const golds = pops.filter((p) => p.kind === GOLD);
      const share = golds.length / pops.length;
      expect(share).toBeGreaterThan(0.03);
      expect(share).toBeLessThan(0.13);
      expect(golds.every((p) => p.down - p.up === Math.round(ratUp(rampSec, p.up) / 2))).toBe(true);
      const g = golds[0];
      goTo(s, g.up);
      expect(tap(s, g.hole)).toMatchObject({ kind: 'gold', delta: 3 });
      expect(s.score).toBe(3);
    }
  });

  it('scores a rat +1, a miss -1, a bomb -3, never below 0, and a second tap on a smashed rat misses', () => {
    const s = createSession('hard', 555555, 1000);
    const pops = popsUntil(s, 7200);
    const rats = pops.filter((p) => p.kind === RAT);
    const empty = (t: number) => [...Array(holeCount('hard')).keys()].find((h) => !popsAt(s, t).some((i) => s.pops[i].hole === h))!;

    goTo(s, rats[0].up);
    expect(tap(s, empty(s.tick))).toEqual({ kind: 'miss', pop: -1, delta: 0 });
    expect(s.score).toBe(0);
    const r0 = tap(s, rats[0].hole);
    expect(r0).toMatchObject({ kind: 'hit', delta: 1 });
    expect(s.pops[r0.pop]).toBe(rats[0]);
    expect(tap(s, rats[0].hole)).toEqual({ kind: 'miss', pop: -1, delta: -1 });
    expect(s.score).toBe(0);

    for (const r of rats.slice(1, 5)) {
      goTo(s, r.up + 1);
      tap(s, r.hole);
    }
    expect(s.score).toBe(4);
    expect(s.best).toBe(4);
    goTo(s, s.tick + 1);
    expect(tap(s, empty(s.tick)).delta).toBe(-1);
    expect(s.score).toBe(3);

    const bomb = pops.find((p) => p.kind === BOMB && p.up > s.tick)!;
    goTo(s, bomb.up);
    expect(tap(s, bomb.hole)).toMatchObject({ kind: 'bomb', delta: -3 });
    expect(s.score).toBe(0);
    expect(s.best).toBe(4);
  });

  it('a rat can be hit until its down tick, not after', () => {
    const s = createSession('easy', 666666, 1000);
    const [r] = popsUntil(s, 600).filter((p) => p.kind === RAT);
    goTo(s, r.down);
    expect(tap(s, r.hole).kind).toBe('miss');
    const s2 = createSession('easy', 666666, 1000);
    goTo(s2, r.down - 1);
    expect(tap(s2, r.hole).kind).toBe('hit');
  });

  it('spam on every hole every tick never reaches the goal', () => {
    const goal = goalFor('medium', 777777, 60);
    const s = createSession('medium', 777777, goal);
    const log: [number, number][] = [];
    for (let t = 0; t < 3600; t++) for (let h = 0; h < holeCount('medium'); h++) log.push([t, h]);
    advanceSession(s, log, 0, 3600);
    expect(s.doneAt).toBe(-1);
    expect(s.best).toBeLessThan(goal);
  });

  it('sets the goal at 60% of the rats before the limit, at least 5', () => {
    for (const diff of DIFFS) {
      const rats = popsUntil(createSession(diff, 888888, 10), sec(60)).filter((p) => p.kind === RAT).length;
      expect(goalFor(diff, 888888, 60)).toBe(Math.max(5, Math.round(0.6 * rats)));
    }
    expect(goalFor('easy', 888888, 5)).toBe(5);
  });

  it('autoplay reaches the goal and its log replays to the same result', () => {
    for (const diff of DIFFS) {
      const goal = goalFor(diff, 999999, 60);
      const live = createSession(diff, 999999, goal);
      const log = autoplay(live, sec(60), 15);
      expect(live.doneAt, diff).toBeGreaterThanOrEqual(0);
      const replay = createSession(diff, 999999, goal);
      advanceSession(replay, log, 0, sec(60));
      expect(replay.doneAt).toBe(live.doneAt);
      expect(replay.score).toBe(live.score);
    }
  });

  it('a replay up to the tick of the goal-reaching tap reaches the goal', () => {
    const live = createSession('easy', 999999, 5);
    const log = autoplay(live, sec(60), 15);
    expect(live.doneAt).toBe(log.at(-1)![0]);
    const replay = createSession('easy', 999999, 5);
    advanceSession(replay, log, 0, live.doneAt);
    expect(replay.doneAt).toBe(live.doneAt);
  });
});
