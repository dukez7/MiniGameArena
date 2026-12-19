import type { RawMesh } from './sdf.ts';

const MAGIC = 0x31565244; // 'DRV1' little-endian
const HEAD = 4 + 4 + 4 + 24;
const pad4 = (n: number) => (n + 3) & ~3;

export interface Decoded { pos: Float32Array; nrm: Float32Array; col: Float32Array; idx: Uint16Array | Uint32Array }

/** Layout: 'DRV1', nv u32, ni u32, bbox 6×f32, then u16 positions, i8 normals, u8 colours, u16/u32 indices (4-byte aligned). */
export function encodeMesh(m: RawMesh): Uint8Array {
  const nv = m.pos.length / 3, ni = m.idx.length, wide = nv >= 65536;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.pos.length; i++) { const a = i % 3; lo[a] = Math.min(lo[a], m.pos[i]); hi[a] = Math.max(hi[a], m.pos[i]); }
  if (nv === 0) lo.fill(0), hi.fill(0);
  const oPos = HEAD, oNrm = pad4(oPos + nv * 6), oCol = pad4(oNrm + nv * 3), oIdx = pad4(oCol + nv * 3);
  const size = pad4(oIdx + ni * (wide ? 4 : 2));
  const buf = new ArrayBuffer(size), dv = new DataView(buf);
  dv.setUint32(0, MAGIC, true); dv.setUint32(4, nv, true); dv.setUint32(8, ni, true);
  for (let a = 0; a < 3; a++) { dv.setFloat32(12 + a * 4, lo[a], true); dv.setFloat32(24 + a * 4, hi[a], true); }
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
  (wide ? new Uint32Array(buf, oIdx, ni) : new Uint16Array(buf, oIdx, ni)).set(m.idx);
  return new Uint8Array(buf);
}

export function decodeMesh(buf: ArrayBuffer): Decoded {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== MAGIC) throw new Error('not a DRV1 mesh');
  const nv = dv.getUint32(4, true), ni = dv.getUint32(8, true), wide = nv >= 65536;
  const lo = [0, 1, 2].map((a) => dv.getFloat32(12 + a * 4, true)), hi = [0, 1, 2].map((a) => dv.getFloat32(24 + a * 4, true));
  const oPos = HEAD, oNrm = pad4(oPos + nv * 6), oCol = pad4(oNrm + nv * 3), oIdx = pad4(oCol + nv * 3);
  const q = new Uint16Array(buf, oPos, nv * 3), pos = new Float32Array(nv * 3);
  for (let i = 0; i < pos.length; i++) { const a = i % 3; pos[i] = lo[a] + (q[i] / 65535) * (hi[a] - lo[a]); }
  const n8 = new Int8Array(buf, oNrm, nv * 3), nrm = new Float32Array(nv * 3);
  for (let i = 0; i < nrm.length; i++) nrm[i] = n8[i] / 127;
  const c8 = new Uint8Array(buf, oCol, nv * 3), col = new Float32Array(nv * 3);
  for (let i = 0; i < col.length; i++) col[i] = c8[i] / 255;
  const idx = wide ? new Uint32Array(buf.slice(oIdx, oIdx + ni * 4)) : new Uint16Array(buf.slice(oIdx, oIdx + ni * 2));
  return { pos, nrm, col, idx };
}
