import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { cleanAvatar, exchangeCode, fetchAvatar, fetchNick, registerDiscord } from './discord.ts';

const env = { id: 'cid', secret: 'shh' };
const answer = (ok: boolean, body: object) => vi.fn(async () => ({ ok, json: async () => body }) as Response);

describe('exchangeCode', () => {
  it('rejects a missing, non-string or > 128-char code without calling Discord', async () => {
    const f = answer(true, { access_token: 'tok' });
    for (const code of [undefined, 5, '', 'x'.repeat(129)]) expect(await exchangeCode(code, env, f)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('returns null when env is unset', async () => {
    const f = answer(true, { access_token: 'tok' });
    expect(await exchangeCode('abc', { id: 'cid' }, f)).toBeNull();
    expect(await exchangeCode('abc', {}, f)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('posts form data to https://discord.com/api/oauth2/token', async () => {
    const f = answer(true, { access_token: 'tok' });
    expect(await exchangeCode('abc', env, f)).toBe('tok');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://discord.com/api/oauth2/token');
    expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({
      client_id: 'cid',
      client_secret: 'shh',
      grant_type: 'authorization_code',
      code: 'abc',
    });
  });

  it('returns null when Discord answers non-ok or without access_token', async () => {
    expect(await exchangeCode('abc', env, answer(false, { access_token: 'tok' }))).toBeNull();
    expect(await exchangeCode('abc', env, answer(true, {}))).toBeNull();
    expect(await exchangeCode('abc', env, vi.fn(async () => Promise.reject(new Error('offline'))))).toBeNull();
  });
});

describe('fetchNick', () => {
  const guild = '123456789012345678';
  it('asks Discord for the member with the bearer token and returns the nick', async () => {
    const f = answer(true, { nick: 'Đức', user: {} });
    expect(await fetchNick('tok', guild, f)).toBe('Đức');
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://discord.com/api/users/@me/guilds/${guild}/member`);
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
  });

  it('returns null without a valid guild id, a nick, or a good answer', async () => {
    const f = answer(true, { nick: 'Đức' });
    for (const g of [undefined, null, 'abc', '../../x', '1'.repeat(30)]) expect(await fetchNick('tok', g, f)).toBeNull();
    expect(f).not.toHaveBeenCalled();
    expect(await fetchNick('tok', guild, answer(true, { nick: null }))).toBeNull();
    expect(await fetchNick('tok', guild, answer(false, { nick: 'Đức' }))).toBeNull();
    expect(await fetchNick('tok', guild, vi.fn(async () => Promise.reject(new Error('offline'))))).toBeNull();
  });
});

describe('routes', () => {
  const app = (e: { id?: string; secret?: string }) => {
    const a = Fastify();
    registerDiscord(a, e);
    return a;
  };

  it('config is 404 without an id, and says whether OAuth is on', async () => {
    expect((await app({}).inject('/api/discord/config')).statusCode).toBe(404);
    expect((await app({ id: 'cid' }).inject('/api/discord/config')).json()).toEqual({ clientId: 'cid', oauth: false });
    expect((await app(env).inject('/api/discord/config')).json()).toEqual({ clientId: 'cid', oauth: true });
  });

  it('token calls to Discord are capped per minute, then answer 429', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ access_token: 'tok' }) }));
    const a = Fastify();
    registerDiscord(a, env, 2);
    const post = () => a.inject({ method: 'POST', url: '/api/discord/token', payload: { code: 'abc' } });
    expect((await post()).statusCode).toBe(200);
    expect((await post()).statusCode).toBe(200);
    const res = await post();
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({ error: 'err.discord' });
    vi.unstubAllGlobals();
  });

  it('token refuses a bad code with 400', async () => {
    const res = await app(env).inject({ method: 'POST', url: '/api/discord/token', payload: { code: 5 } });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'err.discord' });
  });
});

it('gives up on a Discord call that hangs', async () => {
  const hang = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))));
  const p = exchangeCode('abc', env, hang as unknown as typeof fetch, 50);
  expect(await p).toBeNull();
});

describe('avatars', () => {
  const key = '123456789012345678/0123456789abcdef0123456789abcdef';

  it('accepts only a user id and an avatar hash', () => {
    expect(cleanAvatar(key)).toBe(key);
    expect(cleanAvatar('123456789012345678/a_0123456789abcdef0123456789abcdef')).not.toBeNull();
    for (const bad of [undefined, 5, '', '12/0123456789abcdef0123456789abcdef', `${key}/x`, '../../etc/passwd']) expect(cleanAvatar(bad)).toBeNull();
  });

  it('fetches a picture from the Discord CDN once and serves it from memory after', async () => {
    const f = vi.fn(async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer }) as Response);
    expect(await fetchAvatar(key, f)).toEqual(Buffer.from([137, 80, 78, 71]));
    expect(await fetchAvatar(key, f)).toEqual(Buffer.from([137, 80, 78, 71]));
    expect(f).toHaveBeenCalledTimes(1);
    expect((f.mock.calls[0] as unknown[])[0]).toBe(`https://cdn.discordapp.com/avatars/${key}.png?size=64`);
  });

  it('answers 404 for a malformed key without calling Discord', async () => {
    const app = Fastify();
    registerDiscord(app, env);
    expect((await app.inject({ url: '/api/avatar/12/abc.png' })).statusCode).toBe(404);
  });
});
