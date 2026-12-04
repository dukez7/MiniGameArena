import { describe, expect, it } from 'vitest';
import { advance, advanceSession, autoplay, BLADE, bladeDir, createRun, HUB_Y, WINDMILL, CEIL_Y, CEILING, cloneRun, createSession, DRONE, goalTicks, LASER, laserHigh, PLAYER_W, PLAYER_X, PYLON, JUMP, ORB_BONUS, RELEASE, RESTART, TICK_MS, type Input } from './sim.ts';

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

  describe('hard mode movement', () => {
    it('drones bob between duck and standing height; pylons slide once asked, and a run stays survivable', () => {
      for (const seed of [111111, 222222, 333333]) {
        const play = createRun('hard', seed);
        play.slide = true;
        const log = autoplay(play, ticks(60));
        // Replay the autopilot's run in steps to watch the obstacles move.
        const r = createRun('hard', seed);
        r.slide = true;
        const moved = { drone: false, pylon: false };
        let idx = 0;
        for (let t = 30; t <= ticks(60) && !r.dead; t += 30) {
          idx = advance(r, log, idx, t);
          for (const o of r.obstacles) {
            if (o.kind === DRONE) {
              expect(o.bob).toBeGreaterThan(0);
              expect(Math.abs(o.y - o.y0)).toBeLessThanOrEqual(o.bob);
              // Low drones: above a ducking runner (top 22), into a standing one (top 46). High ones: above standing.
              if (o.y0 < 50) expect([o.y > 22, o.y < 46]).toEqual([true, true]);
              else expect(o.y).toBeGreaterThan(46);
              if (o.y !== o.y0) moved.drone = true;
            } else if (o.kind === PYLON && o.slide) {
              expect(o.slide).toBe(45);
              expect(Math.abs(o.x - o.x0)).toBeLessThanOrEqual(45);
              if (o.x !== o.x0) moved.pylon = true;
            }
          }
        }
        expect(r.dead).toBe(false);
        expect(moved).toEqual({ drone: true, pylon: true });
      }
    });

    it('stays still on easy and medium', () => {
      for (const diff of ['easy', 'medium'] as const) {
        const r = createRun(diff, 111111);
        r.slide = true;
        autoplay(r, ticks(60));
        expect(r.obstacles.every((o) => o.kind <= DRONE && o.bob === 0 && o.slide === 0 && o.x === o.x0 && o.y === o.y0)).toBe(true);
      }
    });

    it('lasers switch 18 to 30 ticks before the runner reaches them and never while it passes; tunnels show up', () => {
      const leads: number[] = [];
      let tunnels = 0;
      for (const seed of [111111, 222222, 333333]) {
        const log = autoplay(createRun('hard', seed), ticks(60));
        const r = createRun('hard', seed);
        const level = new Map<number, boolean>();
        const ceilings = new Set<number>();
        let idx = 0;
        while (!r.dead && r.tick < ticks(60)) {
          idx = advance(r, log, idx, r.tick + 1);
          const right = r.dist + PLAYER_X + PLAYER_W / 2 - 4;
          const left = r.dist + PLAYER_X - PLAYER_W / 2 + 4;
          for (const o of r.obstacles) {
            if (o.kind === CEILING) ceilings.add(o.x0);
            if (o.kind !== LASER || o.x > right || o.x + o.w <= left) continue;
            const high = laserHigh(o, r.tick);
            if (!level.has(o.x0)) {
              level.set(o.x0, high);
              let k = 1;
              while (laserHigh(o, r.tick - k) === high) k++;
              leads.push(k - 1);
            } else expect(high).toBe(level.get(o.x0));
          }
        }
        expect(r.dead).toBe(false);
        tunnels += ceilings.size;
      }
      expect(leads.length).toBeGreaterThan(10);
      expect(Math.min(...leads)).toBeGreaterThanOrEqual(18);
      expect(Math.max(...leads)).toBeLessThan(30);
      expect(tunnels).toBeGreaterThan(3);
    });

    it('windmill blades turn smoothly, never reach a ducking runner, and are down or flat as the runner passes', () => {
      // The polynomial sin/cos match Math's over a half turn.
      for (let k = 0; k < 120; k++) {
        const [sn, cs] = bladeDir({ phase: 0 } as Parameters<typeof bladeDir>[0], k);
        expect(Math.abs(sn - Math.sin((k / 120) * Math.PI))).toBeLessThan(1e-5);
        expect(Math.abs(cs - Math.cos((k / 120) * Math.PI))).toBeLessThan(1e-5);
        // Lowest point of the blades (less the beam's half thickness) stays above a ducking runner's top (22).
        expect(HUB_Y - BLADE * Math.abs(cs) - 3).toBeGreaterThan(22);
      }
      let down = 0;
      let flat = 0;
      for (const seed of [111111, 222222, 333333]) {
        const play = createRun('hard', seed);
        play.slide = true;
        const log = autoplay(play, ticks(60));
        const r = createRun('hard', seed);
        r.slide = true;
        const state = new Map<number, 'down' | 'flat'>();
        let idx = 0;
        while (!r.dead && r.tick < ticks(60)) {
          idx = advance(r, log, idx, r.tick + 1);
          const px = r.dist + PLAYER_X;
          for (const o of r.obstacles) {
            if (o.kind !== WINDMILL) continue;
            const hub = o.x + BLADE;
            const cs = Math.abs(bladeDir(o, r.tick)[1]);
            if (!state.has(o.x0) && px >= hub) {
              // First tick the runner's centre is past the hub: straight down or flat, give or take a tick of turn.
              const s = cs > 0.99 ? 'down' : cs < 0.05 ? 'flat' : null;
              expect(s).not.toBeNull();
              state.set(o.x0, s!);
              if (s === 'down') down++;
              else flat++;
            }
            // While the runner is anywhere under a flat windmill, the blades stay away from a standing head.
            if (Math.abs(px - hub) <= BLADE + 16 && state.get(o.x0) === 'flat') expect(cs).toBeLessThan(0.85);
          }
        }
        expect(r.dead).toBe(false);
      }
      expect(down).toBeGreaterThan(2);
      expect(flat).toBeGreaterThan(2);
    });

    it('a tunnel ceiling lets a tap jump through and stops a held one', () => {
      const r = createRun('hard', 111111);
      r.nextAt = 1e9;
      advance(r, [], 0, 10);
      r.obstacles = [{ kind: CEILING, x: r.dist, w: 5000, y: CEIL_Y, h: 1000, x0: r.dist, y0: CEIL_Y, bob: 0, slide: 0, phase: 0 }];
      const t = r.tick;
      const tap = cloneRun(r);
      advance(tap, [[t, JUMP], [t + 4, RELEASE]], 0, t + 60);
      expect(tap.dead).toBe(false);
      const held = cloneRun(r);
      advance(held, [[t, JUMP]], 0, t + 60);
      expect(held.dead).toBe(true);
    });

    it('turns pylon sliding on for the last third of the round only', () => {
      const s = createSession('hard', 111111, 0, 60);
      expect(s.slideFrom).toBe(ticks(40));
      advanceSession(s, [], 0, 1);
      expect(s.run.slide).toBe(false);
      s.tick = s.slideFrom;
      advanceSession(s, [], 0, s.slideFrom + 1);
      expect(s.run.slide).toBe(true);
      expect(createSession('hard', 111111, 0).slideFrom).toBe(-1);
    });
  });
});
