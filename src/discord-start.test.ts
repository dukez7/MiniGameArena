import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@discord/embedded-app-sdk', () => {
  throw new Error('chunk failed to load');
});

afterEach(() => vi.unstubAllGlobals());

it('startDiscord falls back to a plain launch when the SDK cannot load', async () => {
  vi.stubGlobal('location', { search: '?frame_id=f&instance_id=inst-9' });
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ clientId: 'cid', oauth: true }) }));
  const { startDiscord } = await import('./discord.ts');
  await expect(startDiscord()).resolves.toMatchObject({ instanceId: 'inst-9', name: null });
});
