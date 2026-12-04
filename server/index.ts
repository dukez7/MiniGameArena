import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createArena } from './arena.ts';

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
