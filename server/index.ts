import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createArena } from './arena.ts';
import { registerDiscord } from './discord.ts';
import { LIMITS } from '../src/net/protocol.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function cleanName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // Strip control characters and collapse whitespace.
  const name = raw.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 16) return null;
  return name;
}

const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

const arena = createArena(cleanName);
await app.register(fastifyWebsocket, { options: { maxPayload: 256 * 1024 } });
app.get('/api/ws', { websocket: true }, (socket) => arena.handle(socket));
app.get('/api/health', async () => ({ ok: true, rooms: arena.roomCount() }));
app.get<{ Params: { code: string } }>('/api/room/:code', async (req) => ({ exists: arena.hasRoom(req.params.code) }));

// Xếp hình photos: the host's page posts a resized JPEG; the arena's checks (host, lobby, size, format) decide.
app.addContentTypeParser('image/jpeg', { parseAs: 'buffer', bodyLimit: LIMITS.maxImageBytes }, (_req, body, done) => done(null, body));
app.post<{ Params: { code: string }; Body: Buffer }>('/api/room/:code/images', async (req, reply) => {
  if (!Buffer.isBuffer(req.body)) return reply.code(400).send({ error: 'err.notJpeg' });
  const res = arena.addImage(req.params.code, String(req.headers['x-player-id'] ?? ''), String(req.headers['x-secret'] ?? ''), req.body);
  return 'id' in res ? reply.code(201).send(res) : reply.code(res.status).send({ error: res.error, params: res.params });
});
app.get<{ Params: { code: string; id: string } }>('/api/room/:code/images/:id', async (req, reply) => {
  const img = arena.getImage(req.params.code, req.params.id);
  if (!img) return reply.code(404).send({ error: 'err.noImage' });
  return reply.header('Cache-Control', 'private, max-age=3600').type('image/jpeg').send(img);
});

registerDiscord(app);

const dist = path.join(root, 'dist');
if (existsSync(dist)) {
  await app.register(fastifyStatic, {
    root: dist,
    cacheControl: false,
    setHeaders(res, filePath) {
      // Hashed build assets never change; HTML entries must always be revalidated,
      // otherwise browsers keep running an old build after a deploy.
      const hashed = /[\\/]assets[\\/]/.test(filePath);
      res.header('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
}

const port = Number(process.env.PORT) || 3000;
await app.listen({ port, host: process.env.HOST ?? '0.0.0.0' });
