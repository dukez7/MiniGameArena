import { describe, expect, it } from 'vitest';
import { advance, autoplay, createRun, JUMP, RELEASE, TICK_MS, type Input } from './sim.ts';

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
});
