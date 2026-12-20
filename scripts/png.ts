import { crc32, deflateSync } from 'node:zlib';
import type { Pix } from '../games/drift/coast/tex.ts';

/** RGBA pixels to an 8-bit PNG with 1 (grey, from red), 3 (RGB) or 4 (RGBA) channels. */
export function encodePng(p: Pix, ch: 1 | 3 | 4): Uint8Array {
  const row = 1 + p.w * ch, raw = new Uint8Array(row * p.h);
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++)
    for (let c = 0; c < ch; c++) raw[y * row + 1 + x * ch + c] = p.data[(y * p.w + x) * 4 + c];
  const chunk = (type: string, body: Uint8Array) => {
    const b = new Uint8Array(12 + body.length), v = new DataView(b.buffer);
    v.setUint32(0, body.length);
    b.set(Buffer.from(type, 'latin1'), 4);
    b.set(body, 8);
    v.setUint32(8 + body.length, crc32(b.subarray(4, 8 + body.length)));
    return b;
  };
  const ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer);
  v.setUint32(0, p.w); v.setUint32(4, p.h);
  ihdr.set([8, ch === 1 ? 0 : ch === 3 ? 2 : 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array())]);
}
