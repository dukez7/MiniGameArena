import { expect, it } from 'vitest';
import { shoreGeometry } from './foam.ts';

/** A 10×10 cell ramp rising along x from 4 below water level 0 to 1.5 above it, 0.55 per 4 m column. */
function ramp() {
  const GX = 10, GY = 10, pos = new Float32Array((GX + 1) * (GY + 1) * 3);
  for (let j = 0; j <= GY; j++) for (let i = 0; i <= GX; i++) pos.set([i * 4, -4 + i * 0.55, -j * 4], (j * (GX + 1) + i) * 3);
  return { pos, GX, GY };
}

it('covers only cells near the waterline, flat just above the water, with the depth below it per vertex', () => {
  const { pos, GX, GY } = ramp();
  const g = shoreGeometry(pos, GX, GY, 0);
  const p = g.attributes.position, d = g.attributes.depth;
  expect(p.count).toBeGreaterThan(0);
  let minX = Infinity, maxX = -Infinity;
  for (let i = 0; i < p.count; i++) {
    expect(p.getY(i)).toBeCloseTo(0.03, 5);
    minX = Math.min(minX, p.getX(i));
    maxX = Math.max(maxX, p.getX(i));
    // Depth is water minus ground: the same column of the ramp gives the same depth.
    expect(d.getX(i)).toBeCloseTo(4 - (p.getX(i) / 4) * 0.55, 4);
  }
  // Cells touching depth 1.6..-0.5: from column 4 (depth 1.8, its neighbour 1.25) to column 9 (its neighbour -0.4).
  expect(minX).toBe(16);
  expect(maxX).toBe(36);
});

it('is empty when no ground reaches the water', () => {
  const { pos, GX, GY } = ramp();
  expect(shoreGeometry(pos, GX, GY, -50).attributes.position.count).toBe(0);
});
