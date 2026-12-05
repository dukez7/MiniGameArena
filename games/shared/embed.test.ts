import { describe, expect, it } from 'vitest';
import { MAX_MOVES, parseGameMsg, parseHostMsg } from './embed.ts';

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
