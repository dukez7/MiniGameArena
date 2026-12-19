import { describe, expect, it } from 'vitest';
import { polygonize, type RawMesh } from './sdf.ts';
import { decodeMesh, encodeMesh } from './mesh.ts';

const sphere = (): RawMesh =>
  polygonize((p) => Math.hypot(...p) - 0.3, () => [1, 0.5, 0.25], [-0.4, -0.4, -0.4], [0.4, 0.4, 0.4], 0.02);

describe('polygonize', () => {
  const m = sphere();

  it('meshes a sphere onto its surface', () => {
    expect(m.pos.length).toBeGreaterThan(300);
    for (let i = 0; i < m.pos.length; i += 3) expect(Math.abs(Math.hypot(m.pos[i], m.pos[i + 1], m.pos[i + 2]) - 0.3)).toBeLessThan(0.01);
  });

  it('makes a closed surface: every edge is shared by exactly two triangles', () => {
    const n = new Map<string, number>();
    for (let t = 0; t < m.idx.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = m.idx[t + e], b = m.idx[t + ((e + 1) % 3)];
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      n.set(k, (n.get(k) ?? 0) + 1);
    }
    expect(n.size).toBeGreaterThan(0);
    for (const c of n.values()) expect(c).toBe(2);
  });

  it('points normals outward', () => {
    for (let i = 0; i < m.pos.length; i += 3) expect(m.nrm[i] * m.pos[i] + m.nrm[i + 1] * m.pos[i + 1] + m.nrm[i + 2] * m.pos[i + 2]).toBeGreaterThan(0);
  });

  it('winds triangles outward', () => {
    for (let t = 0; t < m.idx.length; t += 3) {
      const [a, b, c] = [m.idx[t] * 3, m.idx[t + 1] * 3, m.idx[t + 2] * 3];
      const u = [m.pos[b] - m.pos[a], m.pos[b + 1] - m.pos[a + 1], m.pos[b + 2] - m.pos[a + 2]];
      const v = [m.pos[c] - m.pos[a], m.pos[c + 1] - m.pos[a + 1], m.pos[c + 2] - m.pos[a + 2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      expect(n[0] * m.pos[a] + n[1] * m.pos[a + 1] + n[2] * m.pos[a + 2]).toBeGreaterThan(0);
    }
  });
});

describe('mesh codec', () => {
  it('round-trips through the codec within quantisation', () => {
    const m = sphere();
    const d = decodeMesh(encodeMesh(m).buffer as ArrayBuffer);
    expect(d.idx).toBeInstanceOf(Uint16Array);
    expect(d.nrm).toBeInstanceOf(Int8Array);
    expect(d.col).toBeInstanceOf(Uint8Array);
    expect(Array.from(d.idx)).toEqual(Array.from(m.idx));
    const tol = (0.8 / 65535) * 2;
    for (let i = 0; i < m.pos.length; i++) {
      expect(Math.abs(d.pos[i] - m.pos[i])).toBeLessThan(tol);
      expect(Math.abs(d.col[i] / 255 - m.col[i])).toBeLessThanOrEqual(1 / 255);
      expect(Math.abs(d.nrm[i] / 127 - m.nrm[i])).toBeLessThan(0.02);
    }
  });

  it('packs surface-net quads as four indices', () => {
    const m = sphere(), nv = m.pos.length / 3;
    expect(encodeMesh(m).byteLength).toBeLessThan(64 + nv * 12 + (m.idx.length * 2 * 4) / 6);
  });

  it('uses 32-bit indices past 65535 vertices', () => {
    const nv = 70000;
    const m: RawMesh = {
      pos: new Float32Array(nv * 3).map((_, i) => i / (nv * 3)),
      nrm: new Float32Array(nv * 3).fill(0.5),
      col: new Float32Array(nv * 3).fill(0.5),
      idx: Uint32Array.from([0, 1, 69999]),
    };
    const d = decodeMesh(encodeMesh(m).buffer as ArrayBuffer);
    expect(d.idx).toBeInstanceOf(Uint32Array);
    expect(Array.from(d.idx)).toEqual([0, 1, 69999]);
  });
});
