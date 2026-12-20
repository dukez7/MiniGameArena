import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { encodePng } from './png.ts';

const chunk = (b: Uint8Array, type: string) => {
  for (let o = 8; o < b.length;) {
    const len = new DataView(b.buffer, b.byteOffset + o).getUint32(0);
    if (String.fromCharCode(...b.subarray(o + 4, o + 8)) === type) return b.subarray(o + 8, o + 8 + len);
    o += 12 + len;
  }
  return null;
};

describe('encodePng', () => {
  const pix = { w: 3, h: 2, data: new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) };

  it.each([[1, 0], [3, 2], [4, 6]] as const)('writes %i channel(s) as colour type %i', (ch, type) => {
    const b = encodePng(pix, ch);
    expect([...b.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = chunk(b, 'IHDR')!;
    expect([ihdr[3], ihdr[7], ihdr[8], ihdr[9]]).toEqual([3, 2, 8, type]);
    const raw = inflateSync(chunk(b, 'IDAT')!);
    expect(raw.length).toBe(2 * (1 + 3 * ch));
    expect(raw[1]).toBe(10);
    if (ch === 4) expect(raw[4]).toBe(40);
  });
});
