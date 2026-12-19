import { beforeAll, describe, expect, it } from 'vitest';
import type { InstancedMesh, Material, Mesh } from 'three';
import { EXPR, lidTurn, makeDriver, registerTestMeshes } from './driver.ts';
import { makeKart } from './kart.ts';

// Name tags and number roundels draw on a canvas; node has none, so hand them one that ignores every call.
beforeAll(() => {
  const gradient = { addColorStop: () => undefined };
  const call = (k: string | symbol) => (k === 'measureText' ? { width: 10 } : gradient);
  const ctx = new Proxy({}, { get: (_t, k) => () => call(k) });
  (globalThis as any).document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  registerTestMeshes();
});

describe('makeKart', () => {
  it.each([true, false])('mats covers every material under the kart (ghost %s)', (ghost) => {
    const c = makeKart(0, ghost, 'Ana');
    const seen = new Set<Material>();
    c.root.traverse((o) => { const m = (o as Mesh).material; if (m) [m].flat().forEach((x) => seen.add(x)); });
    expect(seen.size).toBeGreaterThan(10);
    for (const m of seen) expect(c.mats).toContain(m);
  });

  it('builds every slot', () => { for (let s = 0; s < 8; s++) expect(makeKart(s, s > 0).driver.head).toBeTruthy(); });
});

describe('driver', () => {
  it('set() then update() reaches the expression', () => {
    const d = makeDriver('bear', { lod: 'lo', shells: 4 });
    const lid = d.head.getObjectByName('lidUp')!;
    expect(lid.rotation.z).toBeCloseTo(lidTurn(EXPR.race.up[0], true));
    d.set('hit');
    d.update(1);
    expect(lid.rotation.z).toBeCloseTo(lidTurn(EXPR.hit.up[0], true));
    expect(d.head.getObjectByName('mouth-oh')!.visible).toBe(true);
    expect(d.head.getObjectByName('mouth-smirk')!.visible).toBe(false);
  });

  it('detail() draws fewer shells spread over the same fur length', () => {
    const d = makeDriver('bear', { lod: 'lo', shells: 8 });
    const coats: InstancedMesh[] = [];
    d.root.traverse((o) => { if ((o as InstancedMesh).isInstancedMesh) coats.push(o as InstancedMesh); });
    expect(coats.length).toBe(2);
    const u = (coats[0].material as Material).userData.shells;
    expect([coats[0].count, u.value]).toEqual([8, 8]);
    d.detail(0.25);
    expect(coats.map((c) => c.count)).toEqual([2, 2]);
    expect(u.value).toBe(2);
    d.detail(0.01);
    expect(coats[0].count).toBe(1);
    d.detail(1);
    expect(coats[0].count).toBe(8);
  });

  it('fur casts its shadow from the base layer only', () => {
    const d = makeDriver('fox', { lod: 'lo', shells: 8 });
    d.root.traverse((o) => { if ((o as InstancedMesh).isInstancedMesh) expect(o.customDepthMaterial).toBeTruthy(); });
  });

  it('skin drivers stay one layer', () => {
    const d = makeDriver('frog', { lod: 'lo', shells: 8 });
    d.detail(0.5);
    d.root.traverse((o) => { if ((o as InstancedMesh).isInstancedMesh) expect((o as InstancedMesh).count).toBe(1); });
  });

  it('swaps the mouth only once the ease is half done', () => {
    const d = makeDriver('cat', { lod: 'lo', shells: 4 });
    d.set('finish');
    d.update(0.01);
    expect(d.head.getObjectByName('mouth-smirk')!.visible).toBe(true);
    d.update(0.2);
    expect(d.head.getObjectByName('mouth-laugh')!.visible).toBe(true);
  });
});
