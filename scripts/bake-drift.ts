import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BEAK_COLOR, DRIVERS, SPECIES, beakSdf, lin, noseSdf } from '../games/drift/sculpt/drivers.ts';
import { HULL_BOUNDS, hullMask, hullSdf } from '../games/drift/sculpt/hull.ts';
import { encodeMesh } from '../games/drift/sculpt/mesh.ts';
import { asphalt, deck, grain, kerb, leaf, terrainNormal, type Pix } from '../games/drift/coast/tex.ts';
import { encodePng } from './png.ts';
import { polygonize, type Paint, type Sdf, type Vec3 } from '../games/drift/sculpt/sdf.ts';

interface Job { key: string; sdf: Sdf; paint: Paint; min: Vec3; max: Vec3; step: number; lo?: boolean }

function jobs(): Job[] {
  const j: Job[] = [];
  for (const s of SPECIES) {
    const d = DRIVERS[s];
    j.push({ key: `${s}-head`, sdf: d.head, paint: d.paint, min: [-0.42, -0.45, -0.42], max: [0.46, 0.46, 0.42], step: 0.0085, lo: true });
    j.push({ key: `${s}-body`, sdf: d.body, paint: d.bodyPaint, min: [-0.35, -0.1, -0.45], max: [0.6, 0.72, 0.45], step: 0.012, lo: true });
    if (d.nose) {
      const c = lin(d.nose.color ?? 0x16100d);
      j.push({ key: `${s}-nose`, sdf: noseSdf(d), paint: () => c, min: [-0.08, -0.07, -0.1], max: [0.08, 0.07, 0.1], step: 0.004 });
    }
  }
  const beak = lin(BEAK_COLOR);
  j.push({ key: 'penguin-beak', sdf: beakSdf, paint: () => beak, min: [0.18, -0.13, -0.09], max: [0.48, 0.04, 0.09], step: 0.004 });
  j.push({ key: 'hull', sdf: hullSdf, paint: hullMask, min: HULL_BOUNDS[0], max: HULL_BOUNDS[1], step: 0.013, lo: true });
  return j.flatMap((x) => (x.lo ? [x, { ...x, key: `${x.key}-lo`, step: x.step * 2 }] : [x]));
}

export function bakeAll(outDir: string): { key: string; bytes: number }[] {
  mkdirSync(outDir, { recursive: true });
  return jobs().map((x) => {
    const b = encodeMesh(polygonize(x.sdf, x.paint, x.min, x.max, x.step));
    writeFileSync(join(outDir, `${x.key}.bin`), b);
    return { key: x.key, bytes: b.byteLength };
  });
}

/** Map textures as PNGs: grey where the texture is grey (one channel), RGB normals, RGBA leaf. */
export function bakeTextures(outDir: string): { key: string; bytes: number }[] {
  mkdirSync(outDir, { recursive: true });
  const all: [string, Pix, 1 | 3 | 4][] = [];
  for (const size of [1024, 512] as const) {
    const a = asphalt(size), d = deck(size);
    const grey = (p: Pix) => ({ ...p, data: p.data.map((v, i) => (i % 4 === 0 ? p.data[i + 1] : v)) });
    all.push([`deck-map-${size}`, d.map, 3], [`deck-rough-${size}`, grey(d.rough), 1], [`deck-normal-${size}`, d.normal, 3]);
    all.push([`asphalt-map-${size}`, a.map, 1], [`asphalt-rough-${size}`, { ...a.rough, data: a.rough.data.map((v, i) => (i % 4 === 0 ? a.rough.data[i + 1] : v)) }, 1], [`asphalt-normal-${size}`, a.normal, 3]);
  }
  all.push(['grain', grain(512), 1], ['terrain-normal', terrainNormal(512), 3], ['kerb', kerb(), 3], ['leaf', leaf(), 4]);
  return all.map(([key, p, ch]) => {
    const b = encodePng(p, ch);
    writeFileSync(join(outDir, `${key}.png`), b);
    return { key, bytes: b.byteLength };
  });
}

if (import.meta.main) {
  const t = Date.now();
  const r = [...bakeAll('public/drift/meshes'), ...bakeTextures('public/drift/tex')];
  for (const x of r) console.log(`${x.key.padEnd(16)} ${(x.bytes / 1024).toFixed(0).padStart(6)} KB`);
  console.log(`total ${(r.reduce((s, x) => s + x.bytes, 0) / 1048576).toFixed(2)} MB in ${((Date.now() - t) / 1000).toFixed(1)} s`);
}
