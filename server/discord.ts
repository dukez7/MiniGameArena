import type { FastifyInstance } from 'fastify';

/** Discord app credentials; the secret never leaves the server. */
export interface DiscordEnv {
  id?: string;
  secret?: string;
}

const validCode = (code: unknown): code is string => typeof code === 'string' && code.length > 0 && code.length <= 128;

/** Trades an Activity OAuth code for an access token; null on any failure. */
export async function exchangeCode(code: unknown, env: DiscordEnv, fetchFn: typeof fetch = fetch, timeoutMs = 5000): Promise<string | null> {
  if (!validCode(code) || !env.id || !env.secret) return null;
  try {
    const res = await fetchFn('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: env.id, client_secret: env.secret, grant_type: 'authorization_code', code }),
      // The player waits on this; a hung Discord must not hold the button for minutes.
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const { access_token } = (await res.json()) as { access_token?: unknown };
    return typeof access_token === 'string' ? access_token : null;
  } catch {
    return null;
  }
}

const validGuild = (id: unknown): id is string => typeof id === 'string' && /^\d{15,22}$/.test(id);

/** The player's nickname in the server the Activity runs in (guilds.members.read); null without one. */
export async function fetchNick(token: string, guildId: unknown, fetchFn: typeof fetch = fetch, timeoutMs = 5000): Promise<string | null> {
  if (!validGuild(guildId)) return null;
  try {
    const res = await fetchFn(`https://discord.com/api/users/@me/guilds/${guildId}/member`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const { nick } = (await res.json()) as { nick?: unknown };
    return typeof nick === 'string' && nick.trim() ? nick : null;
  } catch {
    return null;
  }
}

/** A Discord picture key, `userId/avatarHash`; anything else is dropped. */
export const cleanAvatar = (x: unknown): string | null => (typeof x === 'string' && /^\d{15,22}\/(a_)?[0-9a-f]{32}$/.test(x) ? x : null);

/** Discord pictures already fetched, by `userId/hash`; the oldest go first past the cap. */
const avatars = new Map<string, Buffer>();
const MAX_AVATARS = 500;

/** A player's Discord picture (64 px), fetched once from Discord's CDN: the Activity frame may not load other origins. */
export async function fetchAvatar(key: string, fetchFn: typeof fetch = fetch, timeoutMs = 5000): Promise<Buffer | null> {
  const hit = avatars.get(key);
  if (hit) return hit;
  try {
    const res = await fetchFn(`https://cdn.discordapp.com/avatars/${key}.png?size=64`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const png = Buffer.from(await res.arrayBuffer());
    if (png.length > 256 * 1024) return null;
    if (avatars.size >= MAX_AVATARS) avatars.delete(avatars.keys().next().value!);
    avatars.set(key, png);
    return png;
  } catch {
    return null;
  }
}

export function registerDiscord(
  app: FastifyInstance,
  env: DiscordEnv = { id: process.env.DISCORD_CLIENT_ID, secret: process.env.DISCORD_CLIENT_SECRET },
  perMinute = 30,
): void {
  // One cap for the whole server: players all arrive through Discord's proxy, so per-IP limits mean nothing,
  // and a flood must not get this host (which also runs a Discord bot) rate-limited by Discord.
  let windowStart = 0;
  let used = 0;
  const allow = () => {
    const now = Date.now();
    if (now - windowStart >= 60_000) {
      windowStart = now;
      used = 0;
    }
    return ++used <= perMinute;
  };
  app.get('/api/avatar/:id/:hash', async (req, reply) => {
    const { id, hash } = req.params as { id: string; hash: string };
    const key = `${id}/${hash.replace(/\.png$/, '')}`;
    if (!cleanAvatar(key)) return reply.code(404).send({ error: 'err.discord' });
    const png = await fetchAvatar(key);
    if (!png) {
      req.log.warn({ key }, 'discord avatar fetch failed');
      return reply.code(404).send({ error: 'err.discord' });
    }
    return reply.header('content-type', 'image/png').header('cache-control', 'public, max-age=86400').send(png);
  });
  app.get('/api/discord/config', async (_req, reply) =>
    env.id ? { clientId: env.id, oauth: Boolean(env.secret) } : reply.code(404).send({ error: 'err.discord' }),
  );
  app.post('/api/discord/token', async (req, reply) => {
    const { code, guildId } = (req.body as { code?: unknown; guildId?: unknown } | null) ?? {};
    if (!validCode(code)) return reply.code(400).send({ error: 'err.discord' });
    if (!allow()) return reply.code(429).send({ error: 'err.discord' }); // the player types a name instead
    const token = await exchangeCode(code, env);
    if (!token) return reply.code(502).send({ error: 'err.discord' });
    return { access_token: token, nick: await fetchNick(token, guildId) };
  });
}
