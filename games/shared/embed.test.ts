import { describe, expect, it } from 'vitest';
import { MAX_MOVES, parseGameMsg, parseHostMsg, WATCH_LAG_TICKS, watchPace } from './embed.ts';

describe('parseHostMsg', () => {
  it('accepts valid messages', () => {
    expect(parseHostMsg({ type: 'arena:load', diff: 'hard', seed: 123456 })).toEqual({ type: 'arena:load', diff: 'hard', seed: 123456, goal: 0, limit: 0, image: '' });
    expect(parseHostMsg({ type: 'arena:load', diff: 'easy', seed: 1, goal: 2700, limit: 60 })).toEqual({ type: 'arena:load', diff: 'easy', seed: 1, goal: 2700, limit: 60, image: '' });
    // elapsed: how long ago the round started; missing, negative or not a number means it starts now.
    expect(parseHostMsg({ type: 'arena:start' })).toEqual({ type: 'arena:start', elapsed: 0 });
    expect(parseHostMsg({ type: 'arena:start', elapsed: 4321.5 })).toEqual({ type: 'arena:start', elapsed: 4321.5 });
    expect(parseHostMsg({ type: 'arena:start', elapsed: -5 })).toEqual({ type: 'arena:start', elapsed: 0 });
    expect(parseHostMsg({ type: 'arena:start', elapsed: '9' })).toEqual({ type: 'arena:start', elapsed: 0 });
    expect(parseHostMsg({ type: 'arena:stop', extra: 1 })).toEqual({ type: 'arena:stop' });
  });
  it('rejects malformed messages', () => {
    expect(parseHostMsg({ type: 'arena:load', diff: 'insane', seed: 1 })).toBeNull();
    expect(parseHostMsg({ type: 'arena:load', diff: 'easy', seed: -1 })).toBeNull();
    expect(parseHostMsg({ type: 'arena:load', diff: 'easy', seed: 1.5 })).toBeNull();
    expect(parseHostMsg({ type: 'nutsort:start' })).toBeNull();
    expect(parseHostMsg(null)).toBeNull();
  });
});

describe('parseGameMsg', () => {
  it('accepts valid messages', () => {
    expect(parseGameMsg({ type: 'arena:ready' })).toEqual({ type: 'arena:ready' });
    expect(parseGameMsg({ type: 'arena:progress', moves: [[0, 1]] })).toEqual({ type: 'arena:progress', moves: [[0, 1]] });
    expect(parseGameMsg({ type: 'arena:finish', moves: [] })).toEqual({ type: 'arena:finish', moves: [] });
    expect(parseGameMsg({ type: 'arena:progress', moves: [], tick: 90 })).toEqual({ type: 'arena:progress', moves: [], tick: 90 });
    expect(parseGameMsg({ type: 'arena:progress', moves: [], tick: -1 })).toEqual({ type: 'arena:progress', moves: [] });
    expect(parseGameMsg({ type: 'arena:pointer', p: [0.5, -1.25, 3, 600] })).toEqual({ type: 'arena:pointer', p: [0.5, -1.25, 3, 600] });
  });
  it('rejects bad pointer samples', () => {
    for (const p of [[], [1, 2, 3, 4, 5], [NaN], [1e9], 'x', [Infinity]]) expect(parseGameMsg({ type: 'arena:pointer', p })).toBeNull();
    expect(parseHostMsg({ type: 'arena:watched', on: 1 })).toEqual({ type: 'arena:watched', on: false });
  });
  it('rejects bad move lists and unknown types', () => {
    expect(parseGameMsg({ type: 'arena:progress', moves: Array(MAX_MOVES + 1).fill([0, 1]) })).toBeNull();
    expect(parseGameMsg({ type: 'arena:progress', moves: [[1]] })).toBeNull();
    expect(parseGameMsg({ type: 'arena:finish' })).toBeNull();
    expect(parseGameMsg({ type: 'arena:whatever' })).toBeNull();
  });
});
describe('arena:load image', () => {
  const load = (image: unknown) => parseHostMsg({ type: 'arena:load', diff: 'easy', seed: 1, goal: 0, limit: 60, image });

  it('keeps same-origin paths and drops anything else', () => {
    expect(load('/api/room/AB12/images/x')).toMatchObject({ image: '/api/room/AB12/images/x' });
    expect(load('https://evil.example/x.jpg')).toMatchObject({ image: '' });
    expect(load('//evil.example/x.jpg')).toMatchObject({ image: '' });
    expect(load(undefined)).toMatchObject({ image: '' });
  });
});

describe('fight messages', () => {
  const b = [100, -200, 3, 0, 50, 60, 7, 5];
  it('parses arena:state with a numeric snapshot and rejects junk', () => {
    const k = [3, 10, -20, 45, 0, 1];
    expect(parseHostMsg({ type: 'arena:state', s: { tick: 4, r: 99.5, b, k } })).toEqual({ type: 'arena:state', s: { tick: 4, r: 99.5, b, k } });
    expect(parseHostMsg({ type: 'arena:state', s: { tick: 4, r: 99.5, b } })).toEqual({ type: 'arena:state', s: { tick: 4, r: 99.5, b, k: [] } });
    expect(parseHostMsg({ type: 'arena:state', s: { tick: 4, r: 99.5, b, k: [1, 2, 3] } })).toBeNull();
    expect(parseHostMsg({ type: 'arena:state', s: { tick: 4, r: 99.5, b, k: [1, 2, 3, 4, 5, 'x'] } })).toBeNull();
    expect(parseHostMsg({ type: 'arena:state', s: { tick: 4, r: 99.5, b, k: Array(33 * 6).fill(0) } })).toBeNull();
    expect(parseHostMsg({ type: 'arena:state', s: { tick: 4, r: 99.5, b: 'x' } })).toBeNull();
    expect(parseHostMsg({ type: 'arena:state', s: { tick: 4, r: 99.5, b: [1, 2, 'a', 4] } })).toBeNull();
    expect(parseHostMsg({ type: 'arena:state', s: { tick: 4, r: 99.5, b: Array(16 * 4 + 4).fill(0) } })).toBeNull();
    expect(parseHostMsg({ type: 'arena:state', s: { tick: 4, r: 99.5, b: [1, 2, 3] } })).toBeNull();
    expect(parseHostMsg({ type: 'arena:state' })).toBeNull();
  });
  it('parses arena:roster names (at most 16, each at most 40 chars) and me in -1..15', () => {
    expect(parseHostMsg({ type: 'arena:roster', names: ['An', 'Bo'], me: 1 })).toEqual({ type: 'arena:roster', names: ['An', 'Bo'], me: 1 });
    expect(parseHostMsg({ type: 'arena:roster', names: ['An'], me: -1 })).toEqual({ type: 'arena:roster', names: ['An'], me: -1 });
    expect(parseHostMsg({ type: 'arena:roster', names: ['An'], me: 16 })).toBeNull();
    expect(parseHostMsg({ type: 'arena:roster', names: Array(17).fill('x'), me: 0 })).toBeNull();
    expect(parseHostMsg({ type: 'arena:roster', names: ['x'.repeat(41)], me: 0 })).toBeNull();
    expect(parseHostMsg({ type: 'arena:roster', names: [3], me: 0 })).toBeNull();
  });
  it('parses arena:ghost inputs for a slot and arena:events of 6 integers each', () => {
    expect(parseHostMsg({ type: 'arena:ghost', slot: 2, from: 0, moves: [[5, 1]], tick: 9 })).toEqual({ type: 'arena:ghost', slot: 2, from: 0, moves: [[5, 1]], tick: 9 });
    expect(parseHostMsg({ type: 'arena:ghost', slot: 16, from: 0, moves: [], tick: 0 })).toBeNull();
    expect(parseHostMsg({ type: 'arena:ghost', slot: 0, from: -1, moves: [], tick: 0 })).toBeNull();
    const ev = [300, 0, 1, 2, 10, -20];
    expect(parseHostMsg({ type: 'arena:events', events: [ev] })).toEqual({ type: 'arena:events', events: [ev] });
    expect(parseHostMsg({ type: 'arena:events', events: [] })).toEqual({ type: 'arena:events', events: [] });
    expect(parseHostMsg({ type: 'arena:events', events: [[1, 2, 3]] })).toBeNull();
    expect(parseHostMsg({ type: 'arena:events', events: [[1, 2, 3, 4, 5, 0.5]] })).toBeNull();
    expect(parseHostMsg({ type: 'arena:events', events: Array(513).fill(ev) })).toBeNull();
  });
  it('parses arena:winner with a blob index', () => {
    expect(parseHostMsg({ type: 'arena:winner', i: 3 })).toEqual({ type: 'arena:winner', i: 3 });
    expect(parseHostMsg({ type: 'arena:winner', i: 16 })).toBeNull();
    expect(parseHostMsg({ type: 'arena:winner', i: -1 })).toBeNull();
  });
  it('parses arena:input and rejects dir 16 or dash 2', () => {
    expect(parseGameMsg({ type: 'arena:input', dir: -1, dash: 0 })).toEqual({ type: 'arena:input', dir: -1, dash: 0 });
    expect(parseGameMsg({ type: 'arena:input', dir: 15, dash: 1 })).toEqual({ type: 'arena:input', dir: 15, dash: 1 });
    expect(parseGameMsg({ type: 'arena:input', dir: 16, dash: 0 })).toBeNull();
    expect(parseGameMsg({ type: 'arena:input', dir: 2, dash: 2 })).toBeNull();
    expect(parseGameMsg({ type: 'arena:input', dir: 0.5, dash: 0 })).toBeNull();
  });
});

describe('watchPace', () => {
  /** Plays clock ticks 0..end with a feed that reports every 6 ticks and reaches the spectator `delay` ticks late. */
  const play = (delay: number, end = 600) => {
    const pace = watchPace();
    const out: number[] = [];
    for (let c = 0; c <= end; c++) out.push(pace(c, Math.max(0, Math.floor((c - delay) / 6) * 6)));
    return out;
  };

  it('keeps the base lag when reports arrive in time', () => {
    expect(play(5).at(-1)).toBe(600 - WATCH_LAG_TICKS);
  });

  it('moves every frame once settled when reports arrive later than the base lag', () => {
    const out = play(40);
    const steps = out.slice(120).map((v, i) => v - out[119 + i]);
    expect(Math.min(...steps)).toBeGreaterThan(0.9);
  });
});
