import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { bakeAll } from '../../../scripts/bake-drift.ts';
import { meshKeys } from './keys.ts';
import { decodeMesh } from './mesh.ts';

it('bakes every key within the size budget', () => {
  const out = mkdtempSync(join(tmpdir(), 'drift-'));
  const r = bakeAll(out);
  expect(r.map((x) => x.key).sort()).toEqual(meshKeys().sort());
  expect(r.reduce((s, x) => s + x.bytes, 0)).toBeLessThan(12 * 1024 * 1024);
  const b = readFileSync(join(out, 'bear-head.bin'));
  const m = decodeMesh(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
  expect(m.idx.length).toBeGreaterThan(1000);
  const lo = r.find((x) => x.key === 'bear-head-lo')!, hi = r.find((x) => x.key === 'bear-head')!;
  expect(lo.bytes).toBeLessThan(hi.bytes / 2);
}, 120_000);
