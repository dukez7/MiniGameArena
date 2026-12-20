import { describe, expect, it } from 'vitest';
import { asphalt, deck, grain, kerb, leaf, terrainNormal, type Pix } from './tex.ts';

const px = (p: Pix, x: number, y: number, c = 0) => p.data[(y * p.w + x) * 4 + c];

describe('coast textures', () => {
  it('fill w·h RGBA at the asked size', () => {
    for (const p of [...Object.values(asphalt(64)), grain(64), terrainNormal(64), kerb(), leaf()]) {
      expect(p.data.length).toBe(p.w * p.h * 4);
    }
    expect(asphalt(128).map.w).toBe(128);
  });

  it('are deterministic', () => expect(asphalt(64).map.data).toEqual(asphalt(64).map.data));

  it('asphalt tiles across its edges', () => {
    const { map } = asphalt(256);
    // Block means: single-pixel grain differs on purpose, the large-scale noise must wrap.
    let diff = 0;
    for (let b = 0; b < 32; b++) {
      let l = 0, r = 0;
      for (let y = b * 8; y < b * 8 + 8; y++) for (let k = 0; k < 4; k++) { l += px(map, k, y); r += px(map, 255 - k, y); }
      diff += Math.abs(l - r) / 32;
    }
    expect(diff / 32).toBeLessThan(6);
  });

  it('asphalt has bright edge lines', () => {
    const { map } = asphalt(256), x = Math.round(0.042 * 256);
    let line = 0, road = 0;
    for (let y = 0; y < 256; y++) { line += px(map, x, y); road += px(map, Math.round(0.2 * 256), y); }
    expect((line - road) / 256).toBeGreaterThan(80);
  });

  it('leaf is cut out', () => {
    const p = leaf(), a = new Set<number>();
    for (let i = 3; i < p.data.length; i += 4) a.add(p.data[i]);
    expect(a.has(0) && a.has(255)).toBe(true);
  });

  it('deck has dark seams between brighter plates, and tiles', () => {
    const { map, rough, normal } = deck(256);
    for (const p of [map, rough, normal]) expect(p.w).toBe(256);
    let seam = 0, plate = 0;
    for (let y = 0; y < 256; y++) { seam += px(map, 64, y); plate += px(map, 96, y); }
    expect((plate - seam) / 256).toBeGreaterThan(25);
    let diff = 0;
    for (let b = 0; b < 32; b++) {
      let l = 0, r = 0;
      for (let y = b * 8; y < b * 8 + 8; y++) for (let k = 2; k < 6; k++) { l += px(map, k + 8, y); r += px(map, 256 - 8 - k, y); }
      diff += Math.abs(l - r) / 32;
    }
    expect(diff / 32).toBeLessThan(8);
  });
});
