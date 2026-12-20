import { BufferGeometry, Float32BufferAttribute, IcosahedronGeometry, Vector3 } from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

interface Frond { a: number; len: number; rise: number; droop: number }

/** Fronds from a crown, as strips textured base (v = 1) to tip (v = 0), the midrib folded up and the edges drooping. */
function fronds(crown: Vector3, list: Frond[], half: number): BufferGeometry {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const SEG = 10;
  for (const f of list) {
    const [dx, dz] = [Math.cos(f.a), Math.sin(f.a)];
    const base = pos.length / 3;
    for (let k = 0; k <= SEG; k++) {
      const s = k / SEG;
      const w = half * (1 - 0.2 * s);
      const cx = crown.x + dx * (0.15 + f.len * s * 0.95);
      const cy = crown.y + f.len * (f.rise * s - f.droop * s * s);
      const cz = crown.z + dz * (0.15 + f.len * s * 0.95);
      for (const u of [0, 0.5, 1]) {
        const side = (u - 0.5) * 2 * w;
        const fold = u === 0.5 ? 0.12 * w : -0.25 * s * w;
        pos.push(cx - dz * side, cy + fold, cz + dx * side);
        uv.push(u, 1 - s);
      }
      if (k < SEG) {
        const r = base + k * 3;
        idx.push(r, r + 3, r + 1, r + 1, r + 3, r + 4, r + 1, r + 4, r + 2, r + 2, r + 4, r + 5);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A coconut palm: a leaning, ringed trunk (vertex colour darkens the grooves) and 9 to 11 fronds. */
export function palm(rnd: () => number): { trunk: BufferGeometry; leaves: BufferGeometry; fronds: number } {
  const H = 7 + rnd() * 2.5, L = 0.8 + rnd() * 1.6;
  const SEG = 96, RAD = 10;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  for (let k = 0; k <= SEG; k++) {
    const t = k / SEG;
    const [x, y] = [L * t * t, H * t];
    const tl = Math.hypot(2 * L * t, H);
    const [tx, ty] = [(2 * L * t) / tl, H / tl];
    const ring = 0.5 + 0.5 * Math.cos((2 * Math.PI * y) / 0.34);
    const r = 0.26 - 0.1 * t + 0.14 * (1 - t) ** 4 + 0.02 * ring;
    const shade = 0.62 + 0.38 * ring;
    for (let j = 0; j <= RAD; j++) {
      const a = (j / RAD) * Math.PI * 2;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      // Cross-section in the plane normal to the trunk: (ty, -tx, 0) and (0, 0, 1).
      pos.push(x + c * r * ty, y - c * r * tx, s * r);
      col.push(shade, shade, shade);
      if (k < SEG && j < RAD) {
        const q = k * (RAD + 1) + j;
        idx.push(q, q + 1, q + RAD + 1, q + 1, q + RAD + 2, q + RAD + 1);
      }
    }
  }
  const trunk = new BufferGeometry();
  trunk.setAttribute('position', new Float32BufferAttribute(pos, 3));
  trunk.setAttribute('color', new Float32BufferAttribute(col, 3));
  trunk.setIndex(idx);
  trunk.computeVertexNormals();
  const n = 9 + Math.floor(rnd() * 3);
  const list: Frond[] = [];
  for (let k = 0; k < n; k++) {
    list.push({ a: (k / n) * Math.PI * 2 + rnd() * 0.4, len: 3.6 + rnd() * 1.2, rise: 0.2 + rnd() * 0.45, droop: 0.75 + rnd() * 0.45 });
  }
  return { trunk, leaves: fronds(new Vector3(L, H, 0), list, 1.1), fronds: n };
}

/** A low clump of short fronds straight from the ground, sharing the palm leaf. */
export function shrub(rnd: () => number): BufferGeometry {
  const list: Frond[] = [];
  for (let k = 0; k < 8; k++) list.push({ a: (k / 8) * Math.PI * 2 + rnd() * 0.5, len: 1.3 + rnd() * 0.6, rise: 0.6 + rnd() * 0.4, droop: 0.9 });
  return fronds(new Vector3(0, 0.1, 0), list, 0.45);
}

/** A weathered boulder: an icosphere pushed in and out by a few seeded waves, flattened underneath. */
export function rock(rnd: () => number): BufferGeometry {
  const g = mergeVertices(new IcosahedronGeometry(1, 3).deleteAttribute('normal').deleteAttribute('uv'));
  const waves = [0.13, 0.08, 0.05].map((amp, i) => ({
    amp, f: 2 + i * 2.5 + rnd(), ph: rnd() * 6.28,
    d: new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize(),
  }));
  const p = g.attributes.position, v = new Vector3(), col: number[] = [];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let r = 1;
    for (const w of waves) r += w.amp * Math.cos(w.f * w.d.dot(v) + w.ph);
    v.multiplyScalar(r);
    v.y *= 0.72;
    if (v.y < -0.25) v.y = -0.25 + (v.y + 0.25) * 0.3;
    p.setXYZ(i, v.x, v.y, v.z);
    const c = 0.72 + 0.28 * Math.min(1, Math.max(0, v.y + 0.4));
    col.push(c, c * 0.97, c * 0.93);
  }
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** An asteroid: lumpy like a boulder, round all over, pitted with a few rimmed craters; darker in the pits. */
export function asteroid(rnd: () => number): BufferGeometry {
  const g = mergeVertices(new IcosahedronGeometry(1, 3).deleteAttribute('normal').deleteAttribute('uv'));
  const waves = [0.16, 0.09, 0.05].map((amp, i) => ({
    amp, f: 1.6 + i * 2.7 + rnd(), ph: rnd() * 6.28,
    d: new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize(),
  }));
  const craters = Array.from({ length: 5 + Math.floor(rnd() * 4) }, () => ({
    c: new Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize(), r: 0.22 + rnd() * 0.3,
  }));
  const p = g.attributes.position, v = new Vector3(), col: number[] = [];
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let r = 1, pit = 0;
    for (const w of waves) r += w.amp * Math.cos(w.f * w.d.dot(v) + w.ph);
    for (const c of craters) {
      const d = v.distanceTo(c.c) / c.r;
      // A bowl inside the rim, a lip just outside it.
      if (d < 1) pit = Math.max(pit, 1 - d * d);
      else if (d < 1.4) r += 0.04 * c.r * (1 - Math.abs(d - 1.15) / 0.25);
    }
    r -= 0.45 * pit * craters.reduce((m, c) => Math.max(m, v.distanceTo(c.c) < c.r ? c.r : 0), 0);
    v.multiplyScalar(r);
    p.setXYZ(i, v.x, v.y, v.z);
    const s = (0.6 + 0.28 * Math.cos(5.3 * v.x + 2.1 * v.z) * Math.cos(3.1 * v.y - 1.7 * v.x)) * (1 - 0.5 * pit);
    col.push(s, s * 0.95, s * 0.92);
  }
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
