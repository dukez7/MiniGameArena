import { beforeAll, describe, expect, it } from 'vitest';
import type { InstancedMesh, Material, Mesh } from 'three';
import { Object3D, Vector3 } from 'three';
import { DRIVERS, SPECIES, type Species } from './sculpt/drivers.ts';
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

  describe('mouths', () => {
    const MOUTHS = SPECIES.filter((s) => DRIVERS[s].mouth);
    const OPEN = ['grit', 'grin', 'laugh', 'oh'];
    const parts = (s: Species) => {
      const d = makeDriver(s, { lod: 'lo', shells: 1 });
      d.root.updateMatrixWorld(true);
      return { d, toHead: d.head.matrixWorld.clone().invert() };
    };
    const meshes = (o: Object3D) => { const r: Mesh[] = []; o.traverse((c) => { if ((c as Mesh).isMesh) r.push(c as Mesh); }); return r; };

    it.each(MOUTHS)('%s: every open mouth hugs the face just outside the fur', (s) => {
      const { d, toHead } = parts(s);
      const def = DRIVERS[s], v = new Vector3(), at = def.furLen * 1.15;
      for (const k of [...OPEN, 'smirk']) for (const m of meshes(d.head.getObjectByName(`mouth-${k}`)!)) {
        const M = toHead.clone().multiply(m.matrixWorld), pos = m.geometry.getAttribute('position');
        let worst = 0;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(M);
          worst = Math.max(worst, Math.abs(def.head([v.x, v.y, v.z]) - at));
        }
        expect(worst, `${s} ${k} ${m.name}`).toBeLessThan(0.02);
      }
    });

    it.each(MOUTHS)('%s: no part of a mouth is dragged away across the head', (s) => {
      const { d, toHead } = parts(s);
      const [, , W] = DRIVERS[s].mouth!, reach = 1.25 * (W * 1.1 + 0.01), v = new Vector3();
      const o = d.head.getObjectByName('mouth-smirk')!.parent!.getWorldPosition(new Vector3()).applyMatrix4(toHead);
      for (const k of [...OPEN, 'smirk']) for (const m of meshes(d.head.getObjectByName(`mouth-${k}`)!)) {
        const M = toHead.clone().multiply(m.matrixWorld), pos = m.geometry.getAttribute('position');
        let far = 0;
        for (let i = 0; i < pos.count; i++) far = Math.max(far, v.fromBufferAttribute(pos, i).applyMatrix4(M).distanceTo(o));
        expect(far, `${s} ${k} ${m.name}`).toBeLessThan(reach);
      }
    });

    it.each(MOUTHS)('%s: no mouth has teeth', (s) => {
      const { d } = parts(s);
      d.head.traverse((o) => expect(o.name).not.toBe('teeth'));
    });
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
