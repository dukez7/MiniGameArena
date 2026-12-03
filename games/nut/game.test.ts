import { describe, expect, it } from 'vitest';
import type { Level } from './core/generator.ts';
import { Game } from './game.ts';

const small = (): Level => ({ diff: 'easy', seed: 0, cap: 2, bolts: [[0, 1], [1, 0], []] });

function setup(level: Level = small()) {
  const clock = { t: 0 };
  const g = new Game(level, () => clock.t);
  return { g, clock };
}

describe('Game', () => {
  it('ignores taps before start', () => {
    const { g } = setup();
    expect(g.tap(0).kind).toBe('ignored');
    expect(g.phase).toBe('pending');
  });

  it('select / deselect', () => {
    const { g } = setup();
    g.start();
    expect(g.tap(0)).toEqual({ kind: 'select', bolt: 0, count: 1 });
    expect(g.tap(0)).toEqual({ kind: 'deselect', bolt: 0, count: 1 });
    expect(g.selected).toBeNull();
  });

  it('ignores selecting an empty bolt', () => {
    const { g } = setup();
    g.start();
    expect(g.tap(2).kind).toBe('ignored');
  });

  it('invalid keeps selection', () => {
    const { g } = setup();
    g.start();
    g.tap(0);
    expect(g.tap(1)).toEqual({ kind: 'invalid', from: 0, to: 1 });
    expect(g.selected).toBe(0);
  });

  it('undo reverts a partial move', () => {
    const lv: Level = { diff: 'easy', seed: 0, cap: 4, bolts: [[1, 1, 1], [0, 0, 1], []] };
    const { g } = setup(lv);
    g.start();
    g.tap(0);
    const r = g.tap(1);
    expect(r).toMatchObject({ kind: 'move', from: 0, to: 1, count: 1, lifted: 3, completed: false, won: false });
    expect(g.undo().reverted).toEqual({ from: 0, to: 1, count: 1 });
    expect(g.state).toEqual(lv.bolts);
    expect(g.history).toHaveLength(0);
  });

  it('undo deselects first', () => {
    const { g } = setup();
    g.start();
    g.tap(0);
    g.tap(2);
    expect(g.tap(2).kind).toBe('select');
    const u = g.undo();
    expect(u.deselected).toEqual({ kind: 'deselect', bolt: 2, count: 1 });
    expect(u.reverted).toEqual({ from: 0, to: 2, count: 1 });
    expect(g.selected).toBeNull();
    expect(g.state).toEqual(small().bolts);
  });

  it('wins and freezes the clock', () => {
    const { g, clock } = setup();
    g.start();
    const play = (a: number, b: number) => {
      g.tap(a);
      return g.tap(b);
    };
    play(0, 2);
    expect(play(1, 0)).toMatchObject({ kind: 'move', completed: true, won: false });
    clock.t = 5000;
    expect(play(1, 2)).toMatchObject({ kind: 'move', won: true });
    expect(g.phase).toBe('won');
    clock.t = 9000;
    expect(g.elapsedMs()).toBe(5000);
    expect(g.moves()).toEqual([[0, 2], [1, 0], [1, 2]]);
    expect(g.tap(0).kind).toBe('ignored');
  });

  it('restart keeps the clock', () => {
    const { g, clock } = setup();
    g.start();
    g.tap(0);
    g.tap(2);
    clock.t = 3000;
    g.tap(1);
    g.restart();
    expect(g.state).toEqual(small().bolts);
    expect(g.selected).toBeNull();
    expect(g.history).toHaveLength(0);
    expect(g.elapsedMs()).toBe(3000);
  });

  it('elapsed is 0 while pending', () => {
    const { g, clock } = setup();
    clock.t = 1234;
    expect(g.elapsedMs()).toBe(0);
  });
});
