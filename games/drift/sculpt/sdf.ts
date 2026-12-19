export type Vec3 = [number, number, number];
export type Sdf = (p: Vec3) => number;
/** Linear RGB, 0..1. */
export type Paint = (p: Vec3) => Vec3;

export interface RawMesh { pos: Float32Array; nrm: Float32Array; col: Float32Array; idx: Uint32Array }

export const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
export const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);
export const sst = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const mz = (p: Vec3): Vec3 => [p[0], p[1], Math.abs(p[2])];

export function ell(p: Vec3, c: Vec3, r: Vec3): number {
  const x = (p[0] - c[0]) / r[0], y = (p[1] - c[1]) / r[1], z = (p[2] - c[2]) / r[2];
  const k0 = Math.hypot(x, y, z), k1 = Math.hypot(x / r[0], y / r[1], z / r[2]);
  return k1 === 0 ? -Math.min(...r) : (k0 * (k0 - 1)) / k1;
}

export function cap(p: Vec3, a: Vec3, b: Vec3, r: number): number {
  const pa0 = p[0] - a[0], pa1 = p[1] - a[1], pa2 = p[2] - a[2];
  const ba0 = b[0] - a[0], ba1 = b[1] - a[1], ba2 = b[2] - a[2];
  const h = Math.max(0, Math.min(1, (pa0 * ba0 + pa1 * ba1 + pa2 * ba2) / (ba0 * ba0 + ba1 * ba1 + ba2 * ba2)));
  return Math.hypot(pa0 - ba0 * h, pa1 - ba1 * h, pa2 - ba2 * h) - r;
}

/** Cone with round ends: radius r1 at a, r2 at b. */
export function rcone(p: Vec3, a: Vec3, b: Vec3, r1: number, r2: number): number {
  const ba = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], pa = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const l2 = ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2, rr = r1 - r2, a2 = l2 - rr * rr, il2 = 1 / l2;
  const y = pa[0] * ba[0] + pa[1] * ba[1] + pa[2] * ba[2], z = y - l2;
  const xv = [pa[0] * l2 - ba[0] * y, pa[1] * l2 - ba[1] * y, pa[2] * l2 - ba[2] * y];
  const x2 = xv[0] ** 2 + xv[1] ** 2 + xv[2] ** 2, y2 = y * y * l2, z2 = z * z * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

/** Rounded box, centre c, half sizes b, corner radius r. */
export function rbox(p: Vec3, c: Vec3, b: Vec3, r: number): number {
  const q0 = Math.abs(p[0] - c[0]) - b[0] + r, q1 = Math.abs(p[1] - c[1]) - b[1] + r, q2 = Math.abs(p[2] - c[2]) - b[2] + r;
  return Math.hypot(Math.max(q0, 0), Math.max(q1, 0), Math.max(q2, 0)) + Math.min(Math.max(q0, q1, q2), 0) - r;
}

const vn = (x: number, y: number, z: number): number => {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
};
export function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  let s = 0;
  for (let k = 0; k < 8; k++) {
    const a = k & 1, b = (k >> 1) & 1, c = (k >> 2) & 1;
    s += vn(xi + a, yi + b, zi + c) * (a ? u : 1 - u) * (b ? v : 1 - v) * (c ? w : 1 - w);
  }
  return s;
}

const CORNERS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

/** Surface nets over a regular grid; normals from the field gradient, colours from `paint`. */
export function polygonize(sdf: Sdf, paint: Paint, min: Vec3, max: Vec3, step: number): RawMesh {
  const nx = Math.ceil((max[0] - min[0]) / step) + 1, ny = Math.ceil((max[1] - min[1]) / step) + 1, nz = Math.ceil((max[2] - min[2]) / step) + 1;
  const at = (x: number, y: number, z: number) => (z * ny + y) * nx + x;
  const F = new Float32Array(nx * ny * nz);
  const p: Vec3 = [0, 0, 0];
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    p[0] = min[0] + x * step; p[1] = min[1] + y * step; p[2] = min[2] + z * step;
    F[at(x, y, z)] = sdf([p[0], p[1], p[2]]);
  }
  const vid = new Int32Array(nx * ny * nz).fill(-1);
  const pos: number[] = [];
  const v = new Float64Array(8);
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    let neg = 0;
    for (let k = 0; k < 8; k++) { const c = CORNERS[k]; v[k] = F[at(x + c[0], y + c[1], z + c[2])]; if (v[k] < 0) neg++; }
    if (neg === 0 || neg === 8) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [i, j] of EDGES) {
      if ((v[i] < 0) === (v[j] < 0)) continue;
      const t = v[i] / (v[i] - v[j]), a = CORNERS[i], b = CORNERS[j];
      sx += a[0] + (b[0] - a[0]) * t; sy += a[1] + (b[1] - a[1]) * t; sz += a[2] + (b[2] - a[2]) * t; n++;
    }
    vid[at(x, y, z)] = pos.length / 3;
    pos.push(min[0] + (x + sx / n) * step, min[1] + (y + sy / n) * step, min[2] + (z + sz / n) * step);
  }
  const idx: number[] = [];
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const a = F[at(x, y, z)] < 0;
    for (let ax = 0; ax < 3; ax++) {
      const o = ax === 0 ? [1, 0, 0] : ax === 1 ? [0, 1, 0] : [0, 0, 1];
      if (x + o[0] >= nx || y + o[1] >= ny || z + o[2] >= nz) continue;
      if (a === F[at(x + o[0], y + o[1], z + o[2])] < 0) continue;
      const [u, w] = ax === 0 ? [[0, 1, 0], [0, 0, 1]] : ax === 1 ? [[0, 0, 1], [1, 0, 0]] : [[1, 0, 0], [0, 1, 0]];
      const c = (du: number, dw: number) => vid[at(x - u[0] * du - w[0] * dw, y - u[1] * du - w[1] * dw, z - u[2] * du - w[2] * dw)];
      const q = [c(0, 0), c(1, 0), c(1, 1), c(0, 1)];
      if (q.some((i) => i < 0)) continue;
      // Always a fan (a,b,c)(a,c,d) so the codec can store each quad as four indices.
      if (a) idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
      else idx.push(q[0], q[3], q[2], q[0], q[2], q[1]);
    }
  }
  const nrm = new Float32Array(pos.length), col = new Float32Array(pos.length), e = step * 0.5;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    const gx = sdf([x + e, y, z]) - sdf([x - e, y, z]);
    const gy = sdf([x, y + e, z]) - sdf([x, y - e, z]);
    const gz = sdf([x, y, z + e]) - sdf([x, y, z - e]);
    const l = Math.hypot(gx, gy, gz) || 1;
    nrm[i] = gx / l; nrm[i + 1] = gy / l; nrm[i + 2] = gz / l;
    const c = paint([x, y, z]);
    col[i] = c[0]; col[i + 1] = c[1]; col[i + 2] = c[2];
  }
  return { pos: new Float32Array(pos), nrm, col, idx: new Uint32Array(idx) };
}
