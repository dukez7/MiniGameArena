import { BufferAttribute, BufferGeometry } from 'three';
import type { Track } from '../core/track.ts';

/**
 * Runs a cross-section along the closed track. Profile points are [d, y, u]: offset left of travel, height above the
 * road, texture u. v runs along the track, one repeat every `vRep` metres.
 */
export function profileStrip(t: Track, profile: [number, number, number][], vRep: number): BufferGeometry {
  const P = profile.length, n = t.n + 1;
  const pos = new Float32Array(n * P * 3), uv = new Float32Array(n * P * 2), idx: number[] = [];
  for (let k = 0; k < n; k++) {
    const i = k % t.n, j = (i + 1) % t.n, h = (i - 1 + t.n) % t.n;
    // Signed curvature from the turn of the tangent; its centre lies on the +d side when it is positive.
    const turn = Math.atan2(t.tx[h] * t.ty[j] - t.ty[h] * t.tx[j], t.tx[h] * t.tx[j] + t.ty[h] * t.ty[j]);
    const ds = Math.hypot(t.x[j] - t.x[h], t.y[j] - t.y[h]) || 1e-9;
    const r = Math.abs(turn) > 1e-9 ? ds / Math.abs(turn) : Infinity, side = Math.sign(turn);
    for (let p = 0; p < P; p++) {
      const [d0, y, u] = profile[p];
      const d = Math.sign(d0) === side && Math.abs(d0) > r - 0.3 ? side * Math.max(0, r - 0.3) : d0;
      pos.set([t.x[i] - t.ty[i] * d, t.z[i] + y, -(t.y[i] + t.tx[i] * d)], (k * P + p) * 3);
      uv.set([u, (k * t.length) / t.n / vRep], (k * P + p) * 2);
      if (k < n - 1 && p < P - 1) {
        const a = k * P + p, b = a + P;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
