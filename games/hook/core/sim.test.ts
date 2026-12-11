import { describe, expect, it } from 'vitest';
import {
  advance, applyInput, autoplay, BACK, BLAST_R, CHEST, createRun, CUT, CUT_COST, DIAMOND, FIRE, goalFor, IDLE, JEWELS, LEN0, OUT, PIVOT_X, PIVOT_Y, POINTS,
  ROCK, SKULL, SLOW_TICKS, step, swingRate, TNT, type Run,
} from './sim.ts';

const runTo = (r: Run, tick: number) => {
  while (r.tick < tick) step(r);
};
/** Puts one item straight under the pivot and clears the rest of the field for this player. */
const only = (r: Run, kind: number, y = 300) => {
  for (const it of r.items) r.gone.add(it.id);
  const it = { id: r.items.length, kind, x: PIVOT_X, y, from: 0, to: 1e9 };
  r.items.push(it);
  return it;
};

describe('hook sim', () => {
  it('spawns the same field for the same seed, whatever the player does', () => {
    const a = createRun(7);
    const b = createRun(7);
    applyInput(b, FIRE);
    runTo(a, 3000);
    runTo(b, 3000);
    expect(b.items.map(({ id, kind, x, y, from, to }) => [id, kind, x, y, from, to])).toEqual(
      a.items.map(({ id, kind, x, y, from, to }) => [id, kind, x, y, from, to]),
    );
    expect(a.items.length).toBeGreaterThan(20);
    expect(createRun(8).items[0]).not.toEqual(createRun(7).items[0]);
  });

  it('reels in a hooked item and scores it', () => {
    const r = createRun(1);
    only(r, DIAMOND);
    applyInput(r, FIRE);
    let guard = 0;
    while (r.state !== IDLE && guard++ < 1000) step(r);
    expect(r.points).toBe(POINTS[DIAMOND]);
    expect(r.len).toBe(LEN0);
  });

  it('TNT costs points (never below 0) and slows the winch', () => {
    const r = createRun(1);
    r.points = 3;
    only(r, TNT);
    applyInput(r, FIRE);
    while (r.state !== BACK) step(r);
    expect(r.points).toBe(0);
    expect(r.slowUntil).toBe(r.tick + SLOW_TICKS);
    expect(r.held).toBeNull();
  });

  it('cut works only while reeling a load and costs a point', () => {
    const r = createRun(1);
    r.points = 3;
    only(r, ROCK, PIVOT_Y + 200);
    applyInput(r, FIRE);
    step(r);
    applyInput(r, CUT);
    expect(r.state).toBe(OUT);
    while (r.state !== BACK) step(r);
    expect(r.held?.kind).toBe(ROCK);
    applyInput(r, CUT);
    expect(r.held).toBeNull();
    expect(r.points).toBe(3 - CUT_COST);
    while (r.state !== IDLE) step(r);
    expect(r.points).toBe(3 - CUT_COST);
    applyInput(r, CUT);
    expect(r.points).toBe(3 - CUT_COST);
  });

  it('a blast sets off TNT in reach, which clears what is near it', () => {
    const r = createRun(1);
    r.points = 3;
    only(r, TNT);
    const second = { id: 900, kind: TNT, x: PIVOT_X + BLAST_R - 20, y: 300, from: 0, to: 1e9 };
    const far = { id: 901, kind: DIAMOND, x: PIVOT_X + BLAST_R * 2 - 50, y: 300, from: 0, to: 1e9 };
    r.items.push(second, far);
    applyInput(r, FIRE);
    while (r.state !== BACK) step(r);
    expect(r.chain.map((c) => c[2])).toEqual([0, 1]);
    expect(r.gone.has(second.id) && r.gone.has(far.id)).toBe(true);
    expect(r.points).toBe(0);
  });

  it('a chest holds the same seeded prize for everyone and pays it out', () => {
    const chests = (seed: number) => {
      const r = createRun(seed);
      runTo(r, 6000);
      return r.items.filter((it) => it.kind === CHEST).map((it) => it.prize);
    };
    const prizes = chests(5);
    expect(prizes.length).toBeGreaterThan(0);
    expect(prizes.every((p) => p === JEWELS || p === SKULL)).toBe(true);
    expect(chests(5)).toEqual(prizes);
    const r = createRun(1);
    r.points = 10;
    Object.assign(only(r, CHEST), { prize: SKULL });
    applyInput(r, FIRE);
    while (r.state !== IDLE) step(r);
    expect(r.points).toBe(10 + SKULL);
  });

  it('swings faster over the last 20 s', () => {
    const r = createRun(1, 0, 60);
    expect(swingRate(r)).toBe(1);
    runTo(r, 59 * 60);
    expect(swingRate(r)).toBeGreaterThan(1.8);
  });

  it('replays an autopilot log to the same result and reaches the goal', () => {
    const goal = goalFor(120);
    const log = autoplay(createRun(42, goal), 120 * 60);
    const r = createRun(42, goal);
    advance(r, log, 0, 120 * 60);
    expect(r.doneAt).toBeGreaterThan(0);
    expect(r.points).toBeGreaterThanOrEqual(goal);
  });
});
