import { describe, expect, it } from 'vitest';
import { DRIVERS, SPECIES, WHEEL_AT } from './drivers.ts';
import { hullMask, hullSdf } from './hull.ts';
import { meshKeys, meshUrl } from './keys.ts';

describe('drivers', () => {
  it('lists slots in kart-colour order', () => expect(SPECIES).toEqual(['bear', 'bunny', 'frog', 'pig', 'penguin', 'cat', 'panda', 'fox']));

  it.each(SPECIES)('%s: head is solid inside and open at the bounds', (s) => {
    expect(DRIVERS[s].head([0, 0, 0])).toBeLessThan(0);
    expect(DRIVERS[s].head([-0.42, -0.45, -0.42])).toBeGreaterThan(0);
    expect(DRIVERS[s].head([0.46, 0.46, 0.42])).toBeGreaterThan(0);
  });

  it.each(SPECIES)('%s: eyes sit in their sockets', (s) => {
    const { at, r } = DRIVERS[s].eyes;
    expect(Math.abs(DRIVERS[s].head(at))).toBeLessThan(r * 1.5);
  });

  it.each(SPECIES)('%s: hands reach the wheel', (s) => expect(DRIVERS[s].body(WHEEL_AT)).toBeLessThan(0.02));

  // The driver puts the mouth furLen·1.15 forward; local y up is turned by the tilt.
  it.each(['cat', 'fox'] as const)('%s: muzzle does not cover the teeth or tongue', (s) => {
    const d = DRIVERS[s];
    const [mx, my, W, t = -0.25] = d.mouth!;
    const X = mx + d.furLen * 1.15;
    const clear = (y: number, z: number) => d.head([X - y * Math.sin(t), my + y * Math.cos(t), z]) - d.furLen;
    for (const z of [0, W / 2]) for (const y of [0.02, 0.035]) expect(clear(y, z)).toBeGreaterThan(-0.004);
    expect(clear(-0.03, 0)).toBeGreaterThan(0.003);
  });

  it.each(SPECIES)('%s: paints stay in 0..1', (s) => {
    for (const p of [[0.3, 0, 0], [0, 0.3, 0.1], [-0.2, -0.2, 0.2]] as const) {
      for (const c of [...DRIVERS[s].paint([...p]), ...DRIVERS[s].bodyPaint([...p])]) { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThanOrEqual(1); }
    }
  });
});

describe('hull', () => {
  it('is open at the cockpit and closed at the nose', () => {
    expect(hullSdf([-0.12, 0.7, 0])).toBeGreaterThan(0);
    expect(hullSdf([0.6, 0.35, 0])).toBeLessThan(0);
  });
  it('masks the body colour on the flank', () => expect(hullMask([0.1, 0.45, 0.42])[0]).toBeGreaterThan(0.9));
});

describe('keys', () => {
  it('mesh keys are unique and cover every part', () => {
    const k = meshKeys();
    expect(new Set(k).size).toBe(k.length);
    for (const x of ['penguin-beak', 'hull', 'hull-lo', 'bear-head', 'fox-body-lo', 'cat-nose']) expect(k).toContain(x);
    expect(k).not.toContain('frog-nose');
    expect(meshUrl('hull')).toBe('/drift/meshes/hull.bin');
  });
});
