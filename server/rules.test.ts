import { describe, expect, it } from 'vitest';
import { eliminate, finalTarget, overallStandings, quota, rankByScore, rankRound, rankSurvival } from './rules.ts';

describe('rankRound', () => {
  it('puts finishers first by time, then the rest by progress and how early they got it', () => {
    expect(
      rankRound([
        { id: 'a', finishedMs: null, done: 3, doneAt: 9000 },
        { id: 'b', finishedMs: 50000, done: 7, doneAt: 40000 },
        { id: 'c', finishedMs: null, done: 3, doneAt: 5000 },
        { id: 'd', finishedMs: 42000, done: 7, doneAt: 30000 },
      ]),
    ).toEqual(['d', 'b', 'c', 'a']);
  });
});

describe('rankByScore', () => {
  it('ranks by score first, then by how long they lasted', () => {
    expect(
      rankByScore([
        { id: 'a', deadMs: 30000, score: 12 },
        { id: 'b', deadMs: null, score: 4 },
        { id: 'c', deadMs: 9000, score: 0 },
        { id: 'd', deadMs: 20000, score: 4 },
      ]),
    ).toEqual(['a', 'b', 'd', 'c']);
  });
});

describe('rankSurvival', () => {
  it('puts runners still alive first by orbs, then the fallen by how long they lasted', () => {
    expect(
      rankSurvival([
        { id: 'a', deadMs: 12000, score: 9 },
        { id: 'b', deadMs: null, score: 2 },
        { id: 'c', deadMs: 30000, score: 1 },
        { id: 'd', deadMs: null, score: 5 },
        { id: 'e', deadMs: 30000, score: 4 },
      ]),
    ).toEqual(['d', 'b', 'e', 'c', 'a']);
  });
});

describe('quota', () => {
  it('spreads eliminations so the final has about three players', () => {
    expect(finalTarget(5)).toBe(3);
    expect(finalTarget(3)).toBe(3);
    expect(finalTarget(2)).toBe(2);
    expect(quota(5, 5, 0, 3)).toBe(1);
    expect(quota(4, 5, 1, 3)).toBe(1);
    expect(quota(12, 12, 0, 3)).toBe(5);
    expect(quota(7, 12, 1, 3)).toBe(4);
    expect(quota(2, 2, 0, 3)).toBe(0);
    expect(quota(3, 3, 0, 2)).toBe(0); // default top 3 keeps all three
    expect(quota(2, 12, 1, 3)).toBe(0);
  });
  it('aims for the host-chosen number of finalists, capped by who started', () => {
    expect(finalTarget(8, 5)).toBe(5);
    expect(finalTarget(4, 1)).toBe(1);
    expect(finalTarget(3, 6)).toBe(3);
    expect(finalTarget(3, null)).toBe(3);
    expect(quota(8, 5, 0, 2, 5)).toBe(3);
    expect(quota(10, 10, 0, 3, 1)).toBe(5);
    expect(quota(3, 3, 0, 2, 6)).toBe(0);
  });
  it('never eliminates by quota in the final or a single-round event', () => {
    expect(quota(9, 9, 2, 3)).toBe(0);
    expect(quota(9, 9, 0, 1)).toBe(0);
  });
});

describe('eliminate', () => {
  const ranked = ['a', 'b', 'c', 'd', 'e'];
  it('eliminates nobody in the final', () => {
    expect(eliminate(ranked, new Set(), 3, true)).toEqual([]);
  });
  it('takes the quota from the bottom when everyone finished', () => {
    expect(eliminate(ranked, new Set(ranked), 1, false)).toEqual(['e']);
  });
  it('eliminates every timeout even beyond the quota', () => {
    expect(eliminate(ranked, new Set(['a', 'b']), 1, false)).toEqual(['c', 'd', 'e']);
  });
  it('uses only the quota when nobody finished', () => {
    expect(eliminate(ranked, new Set(), 2, false)).toEqual(['d', 'e']);
  });
  it('keeps the host-chosen number of prize winners alive even when more time out', () => {
    expect(eliminate(ranked, new Set(['a']), 1, false, 3)).toEqual(['d', 'e']);
    expect(eliminate(ranked, new Set(), 9, false, 4)).toEqual(['e']);
  });
  it('always keeps at least one player', () => {
    expect(eliminate(ranked, new Set(), 9, false)).toEqual(['b', 'c', 'd', 'e']);
  });
});

describe('overallStandings', () => {
  it('ranks finalists, then later eliminations, then by round place', () => {
    expect(
      overallStandings([
        { id: 'x', out: 0, rank: 1 },
        { id: 'y', out: null, rank: 1 },
        { id: 'z', out: 1, rank: 0 },
        { id: 'w', out: null, rank: 0 },
        { id: 'v', out: 0, rank: 0 },
      ]),
    ).toEqual(['w', 'y', 'z', 'v', 'x']);
  });
});
