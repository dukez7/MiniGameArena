import { describe, expect, it } from 'vitest';
import type { Track } from '../core/track.ts';
import { profileStrip } from './strip.ts';

/** Counter-clockwise circle: travel turns left, so the centre is on the +d side. */
function circle(r: number, n: number): Track {
  const a = (i: number) => (i / n) * Math.PI * 2;
  const f = (g: (i: number) => number) => Float64Array.from({ length: n }, (_, i) => g(i));
  return {
    n, hw: 6, length: 2 * Math.PI * r,
    x: f((i) => r * Math.cos(a(i))), y: f((i) => r * Math.sin(a(i))), z: f(() => 1),
    tx: f((i) => -Math.sin(a(i))), ty: f((i) => Math.cos(a(i))),
  } as unknown as Track;
}

describe('profileStrip', () => {
  const t = circle(30, 64);

  it('has one ring of profile points per sample plus the seam', () => {
    const g = profileStrip(t, [[-1, 0, 0], [0, 0.1, 0.5], [1, 0, 1]], 10);
    expect(g.getAttribute('position').count).toBe(65 * 3);
    const p = g.getAttribute('position');
    expect([p.getX(1), p.getY(1), p.getZ(1)].map((v) => +v.toFixed(5) + 0)).toEqual([30, 1.1, 0]);
  });

  it('faces up when the profile runs from +d to -d', () => {
    const n = profileStrip(t, [[1, 0, 0], [-1, 0, 1]], 10).getAttribute('normal');
    for (let i = 0; i < n.count; i++) expect(n.getY(i)).toBeGreaterThan(0.99);
  });

  it('clamps an offset past the curve centre so the strip never folds', () => {
    const p = profileStrip(t, [[0, 0, 0], [40, 0, 1]], 10).getAttribute('position');
    for (let i = 0; i < p.count; i++) expect(Math.hypot(p.getX(i), p.getZ(i))).toBeLessThanOrEqual(30.001);
  });

  it('keeps offsets on the outside of the curve', () => {
    const p = profileStrip(t, [[-40, 0, 0]], 10).getAttribute('position');
    expect(Math.hypot(p.getX(0), p.getZ(0))).toBeCloseTo(70, 3);
  });
});
