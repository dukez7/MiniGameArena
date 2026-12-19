import { expect, it, vi } from 'vitest';
import { loadMeshes, meshesReady } from './driver.ts';
import { encodeMesh } from './sculpt/mesh.ts';
import { meshUrl } from './sculpt/keys.ts';

const tri = encodeMesh({ pos: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), nrm: new Float32Array(9).fill(0.5), col: new Float32Array(9).fill(1), idx: Uint32Array.from([0, 1, 2]) });

it('fetches only the meshes a race needs, each once', async () => {
  const urls: string[] = [];
  vi.stubGlobal('fetch', async (u: string) => { urls.push(u); return new Response(tri.slice().buffer); });
  expect(meshesReady(['cat-head', 'hull'])).toBe(false);
  await loadMeshes(['cat-head', 'hull']);
  expect(meshesReady(['cat-head', 'hull'])).toBe(true);
  expect(meshesReady(['cat-head', 'fox-head-lo'])).toBe(false);
  await loadMeshes(['hull', 'fox-head-lo']);
  expect(urls.sort()).toEqual([meshUrl('cat-head'), meshUrl('fox-head-lo'), meshUrl('hull')].sort());
});

it('retries a key whose fetch failed', async () => {
  let fail = true;
  vi.stubGlobal('fetch', async () => (fail ? new Response('', { status: 503 }) : new Response(tri.slice().buffer)));
  await expect(loadMeshes(['bear-body'])).rejects.toThrow();
  fail = false;
  await loadMeshes(['bear-body']);
  expect(meshesReady(['bear-body'])).toBe(true);
});
