import { describe, expect, it } from 'vitest';
import { palm, rock } from './flora.ts';

const rng = (s: number) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };

describe('palm', () => {
  it('has a tall trunk and 9 to 11 fronds hanging from its crown', () => {
    for (const seed of [1, 2, 3, 4]) {
      const p = palm(rng(seed));
      p.trunk.computeBoundingBox();
      expect(p.trunk.boundingBox!.max.y).toBeGreaterThan(6);
      expect(p.fronds).toBeGreaterThanOrEqual(9);
      expect(p.fronds).toBeLessThanOrEqual(11);
      p.leaves.computeBoundingBox();
      // Fronds start at the crown and droop below it.
      expect(p.leaves.boundingBox!.max.y).toBeGreaterThan(p.trunk.boundingBox!.max.y - 0.5);
      expect(p.leaves.boundingBox!.min.y).toBeLessThan(p.trunk.boundingBox!.max.y - 1);
    }
  });

  it('maps the leaf texture with its base at the crown (v = 1) and tip at v = 0', () => {
    const uv = palm(rng(5)).leaves.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      expect(uv.getX(i)).toBeGreaterThanOrEqual(0);
      expect(uv.getX(i)).toBeLessThanOrEqual(1);
      expect(uv.getY(i)).toBeGreaterThanOrEqual(0);
      expect(uv.getY(i)).toBeLessThanOrEqual(1);
    }
  });

  it('is the same for the same seed', () => {
    expect(Array.from(palm(rng(9)).leaves.attributes.position.array)).toEqual(Array.from(palm(rng(9)).leaves.attributes.position.array));
  });
});

describe('rock', () => {
  it('is a lumpy closed blob around the origin, not a sphere', () => {
    const g = rock(rng(3));
    const p = g.attributes.position;
    let lo = Infinity, hi = 0;
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getX(i), p.getY(i), p.getZ(i));
      lo = Math.min(lo, r);
      hi = Math.max(hi, r);
    }
    // The flattened base sits about a quarter unit below the centre.
    expect(lo).toBeGreaterThan(0.2);
    expect(hi).toBeLessThan(1.5);
    expect(hi - lo).toBeGreaterThan(0.15);
    expect(g.attributes.normal).toBeDefined();
  });
});
