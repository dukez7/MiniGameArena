import { describe, expect, it } from 'vitest';
import { advance, advanceSession, autoplay, createRun, createSession, goalTicks, JUMP, ORB_BONUS, RELEASE, RESTART, TICK_MS, type Input } from './sim.ts';

const ticks = (sec: number) => Math.round((sec * 1000) / TICK_MS);

describe('runner sim', () => {
  it('is deterministic for a seed and differs between seeds', () => {
    const a = createRun('medium', 123456);
    const b = createRun('medium', 123456);
    const c = createRun('medium', 654321);
    advance(a, [], 0, 200);
    advance(b, [], 0, 200);
    advance(c, [], 0, 200);
    expect(a.obstacles).toEqual(b.obstacles);
    expect(a.deadTick).toBe(b.deadTick);
    expect(c.obstacles).not.toEqual(a.obstacles);
  });

  it('kills a player who never jumps at the first obstacle', () => {
    const r = createRun('easy', 4242);
    advance(r, [], 0, ticks(60));
    expect(r.dead).toBe(true);
    expect(r.deadTick).toBeGreaterThan(ticks(1));
    expect(r.deadTick).toBeLessThan(ticks(10));
  });

  it('can be survived for a full minute on every difficulty, and the input log replays the same run', () => {
    for (const diff of ['easy', 'medium', 'hard'] as const) {
      for (const seed of [111111, 222222, 333333]) {
        const live = createRun(diff, seed);
        const log = autoplay(live, ticks(60));
        expect(live.dead, `${diff} ${seed} died at ${live.deadTick}`).toBe(false);
        const replay = createRun(diff, seed);
        advance(replay, log, 0, ticks(60));
        expect(replay.dead).toBe(false);
        expect(replay.score).toBe(live.score);
        expect(replay.dist).toBe(live.dist);
      }
    }
  });

  it('jumps higher while the jump is held', () => {
    const apex = (inputs: Input[]) => {
      const r = createRun('easy', 1);
      let top = 0;
      let idx = 0;
      for (let t = 0; t < 60; t++) {
        idx = advance(r, inputs, idx, t + 1);
        top = Math.max(top, r.y);
      }
      return top;
    };
    expect(apex([[0, JUMP], [40, RELEASE]])).toBeGreaterThan(apex([[0, JUMP], [1, RELEASE]]) + 30);
  });

  describe('session (restarts and a goal)', () => {
    const SEED = 4242;
    /** Autopilot log for a fresh run, shifted to start at session tick `at`. */
    const runFrom = (at: number, ticksLong: number): Input[] =>
      autoplay(createRun('easy', SEED), ticksLong).map(([t, a]) => [t + at, a] as Input);

    it('needs 75% of the round limit as one unbroken run', () => {
      expect(goalTicks(60)).toBe(ticks(45));
    });

    it('reaches the goal on a clean run, each orb taking ORB_BONUS ticks off the distance', () => {
      const s = createSession('easy', SEED, ticks(20));
      advanceSession(s, runFrom(0, ticks(30)), 0, ticks(60));
      // Same run without the goal: count the orbs it had collected when it got there.
      const plain = createRun('easy', SEED);
      advance(plain, runFrom(0, ticks(30)), 0, s.doneAt);
      expect(plain.score).toBeGreaterThan(0);
      expect(s.doneAt + plain.score * ORB_BONUS).toBeGreaterThanOrEqual(ticks(20));
      expect(s.doneAt).toBeLessThan(ticks(20));
      expect(s.best).toBe(ticks(20));
    });

    it('after a fall, a restart starts a fresh run; the lost time counts and the best run is kept', () => {
      const s = createSession('easy', SEED, ticks(20));
      // No input: the first run dies within seconds. Restart at 12 s, then play cleanly.
      const log: Input[] = [[ticks(12), RESTART], ...runFrom(ticks(12), ticks(30))];
      const idx = advanceSession(s, log, 0, ticks(11));
      expect(s.run.dead).toBe(true);
      const firstFall = s.best;
      expect(firstFall).toBeGreaterThan(0);
      advanceSession(s, log, idx, ticks(60));
      // The second run is the same clean run as above, 12 s later.
      const clean = createSession('easy', SEED, ticks(20));
      advanceSession(clean, runFrom(0, ticks(30)), 0, ticks(60));
      expect(s.doneAt).toBe(clean.doneAt + ticks(12));
      expect(s.best).toBe(ticks(20));
    });

    it('ignores a restart while the run is alive, and any restart without a goal (one life)', () => {
      const live = createSession('easy', SEED, ticks(20));
      const log = runFrom(0, ticks(30));
      const at = log.findIndex(([t]) => t > 60);
      log.splice(at, 0, [61, RESTART]);
      advanceSession(live, log, 0, ticks(60));
      expect(live.doneAt).toBeGreaterThan(0);
      expect(live.best).toBe(ticks(20));

      const once = createSession('easy', SEED, 0);
      advanceSession(once, [[ticks(12), RESTART]], 0, ticks(30));
      expect(once.run.dead).toBe(true);
      expect(once.tick).toBeLessThan(ticks(12));
    });
  });
});
