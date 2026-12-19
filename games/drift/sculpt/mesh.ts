import type { RawMesh } from './sdf.ts';

const MAGIC = 0x31565244; // 'DRV1' little-endian
const HEAD = 4 + 4 + 4 + 4 + 24;
const QUADS = 1;
const pad4 = (n: number) => (n + 3) & ~3;

export interface Decoded { pos: Float32Array; nrm: Float32Array; col: Float32Array; idx: Uint16Array | Uint32Array }

const isFans = (idx: Uint32Array) => {
  if (idx.length % 6) return false;
  for (let i = 0; i < idx.length; i += 6) if (idx[i + 3] !== idx[i] || idx[i + 4] !== idx[i + 2]) return false;
  return true;
};

const layout = (nv: number) => {
  const oPos = HEAD, oNrm = pad4(oPos + nv * 6), oCol = pad4(oNrm + nv * 3);
  return { oPos, oNrm, oCol, oIdx: pad4(oCol + nv * 3) };
};

/**
 * Layout: 'DRV1', nv u32, ni u32 (triangle indices), flags u32, bbox 6×f32, then u16 positions, i8 normals,
 * u8 colours, u16/u32 indices (4-byte aligned). Flag QUADS: each (a,b,c)(a,c,d) pair is stored as a,b,c,d.
 */
export function encodeMesh(m: RawMesh): Uint8Array {
  const nv = m.pos.length / 3, ni = m.idx.length, wide = nv >= 65536, quads = isFans(m.idx);
  const stored = quads ? (ni / 6) * 4 : ni;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.pos.length; i++) { const a = i % 3; lo[a] = Math.min(lo[a], m.pos[i]); hi[a] = Math.max(hi[a], m.pos[i]); }
  if (nv === 0) lo.fill(0), hi.fill(0);
  const { oPos, oNrm, oCol, oIdx } = layout(nv);
  const buf = new ArrayBuffer(pad4(oIdx + stored * (wide ? 4 : 2))), dv = new DataView(buf);
  dv.setUint32(0, MAGIC, true); dv.setUint32(4, nv, true); dv.setUint32(8, ni, true); dv.setUint32(12, quads ? QUADS : 0, true);
  for (let a = 0; a < 3; a++) { dv.setFloat32(16 + a * 4, lo[a], true); dv.setFloat32(28 + a * 4, hi[a], true); }
  // Quantise against the f32-rounded bbox the decoder will read back.
  const flo = new Float32Array(lo), fhi = new Float32Array(hi);
  const pos = new Uint16Array(buf, oPos, nv * 3);
  for (let i = 0; i < pos.length; i++) {
    const a = i % 3, span = fhi[a] - flo[a];
    pos[i] = span > 0 ? Math.round(((m.pos[i] - flo[a]) / span) * 65535) : 0;
  }
  const nrm = new Int8Array(buf, oNrm, nv * 3);
  for (let i = 0; i < nrm.length; i++) nrm[i] = Math.round(Math.max(-1, Math.min(1, m.nrm[i])) * 127);
  const col = new Uint8Array(buf, oCol, nv * 3);
  for (let i = 0; i < col.length; i++) col[i] = Math.round(Math.max(0, Math.min(1, m.col[i])) * 255);
  const out = wide ? new Uint32Array(buf, oIdx, stored) : new Uint16Array(buf, oIdx, stored);
  if (!quads) out.set(m.idx);
  else for (let i = 0, o = 0; i < ni; i += 6, o += 4) { out[o] = m.idx[i]; out[o + 1] = m.idx[i + 1]; out[o + 2] = m.idx[i + 2]; out[o + 3] = m.idx[i + 5]; }
  return new Uint8Array(buf);
}

export function decodeMesh(buf: ArrayBuffer): Decoded {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('not a DRV1 mesh');
  const nv = dv.getUint32(4, true), ni = dv.getUint32(8, true), quads = dv.getUint32(12, true) & QUADS, wide = nv >= 65536;
  const lo = [0, 1, 2].map((a) => dv.getFloat32(16 + a * 4, true)), hi = [0, 1, 2].map((a) => dv.getFloat32(28 + a * 4, true));
  const { oPos, oNrm, oCol, oIdx } = layout(nv);
  const q = new Uint16Array(buf, oPos, nv * 3), pos = new Float32Array(nv * 3);
  for (let i = 0; i < pos.length; i++) { const a = i % 3; pos[i] = lo[a] + (q[i] / 65535) * (hi[a] - lo[a]); }
  const n8 = new Int8Array(buf, oNrm, nv * 3), nrm = new Float32Array(nv * 3);
  for (let i = 0; i < nrm.length; i++) nrm[i] = n8[i] / 127;
  const c8 = new Uint8Array(buf, oCol, nv * 3), col = new Float32Array(nv * 3);
  for (let i = 0; i < col.length; i++) col[i] = c8[i] / 255;
  const stored = quads ? (ni / 6) * 4 : ni;
  const src = wide ? new Uint32Array(buf, oIdx, stored) : new Uint16Array(buf, oIdx, stored);
  const idx = wide ? new Uint32Array(ni) : new Uint16Array(ni);
  if (!quads) idx.set(src);
  else for (let i = 0, s = 0; i < ni; i += 6, s += 4) {
    const a = src[s], b = src[s + 1], c = src[s + 2], d = src[s + 3];
    idx[i] = a; idx[i + 1] = b; idx[i + 2] = c; idx[i + 3] = a; idx[i + 4] = c; idx[i + 5] = d;
  }
  return { pos, nrm, col, idx };
}
