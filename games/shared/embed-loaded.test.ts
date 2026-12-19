import { beforeEach, describe, expect, it, vi } from 'vitest';

// A framed page: the arena is `parent`, messages come in through `message` listeners, frames run at once.
const posted: { type: string }[] = [];
const listeners: ((e: MessageEvent) => void)[] = [];
const parent = { postMessage: (m: { type: string }) => posted.push(m) };
vi.stubGlobal('location', { origin: 'https://a.test', hash: '', search: '' });
vi.stubGlobal('window', { parent, addEventListener: (_: string, f: (e: MessageEvent) => void) => listeners.push(f), removeEventListener() {}, setTimeout });
vi.stubGlobal('requestAnimationFrame', (f: () => void) => f());
const embed = await import('./embed.ts');
const send = (data: unknown) => listeners.forEach((f) => f({ source: parent, origin: 'https://a.test', data } as unknown as MessageEvent));
const load = { type: 'arena:load', diff: 'hard', seed: 1, goal: 1 };

describe('arena:loaded', () => {
  beforeEach(() => { posted.length = 0; listeners.length = 0; });

  it('is sent two frames after arena:load by default', () => {
    embed.onHostMessage(() => undefined);
    send(load);
    expect(posted.map((m) => m.type)).toEqual(['arena:loaded']);
  });

  it('waits for the game when it reports loading itself', () => {
    embed.onHostMessage(() => undefined, { manualLoaded: true });
    send(load);
    expect(posted).toEqual([]);
    embed.sendLoaded();
    expect(posted.map((m) => m.type)).toEqual(['arena:loaded']);
  });
});
