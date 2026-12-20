import { expect, it } from 'vitest';
import { scatter } from './scatter.ts';

const rng = (s: number) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };

it('places at most n points, all accepted, the same for the same seed', () => {
  const ok = (x: number) => x > 0;
  const a = scatter(50, rng(1), ok, [-10, -10, 10, 10]);
  expect(a.length / 2).toBeLessThanOrEqual(50);
  expect(a.length / 2).toBeGreaterThan(40);
  for (let i = 0; i < a.length; i += 2) expect(a[i]).toBeGreaterThan(0);
  expect(scatter(50, rng(1), ok, [-10, -10, 10, 10])).toEqual(a);
});

it('stops when nothing fits', () => expect(scatter(50, rng(2), () => false, [0, 0, 1, 1]).length).toBe(0));
