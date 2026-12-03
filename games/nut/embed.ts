import { isDiffKey, type DiffKey, type Move } from './core/types.ts';

const MAX_SEED = 2147483647;

export interface LaunchParams {
  diff: DiffKey;
  seed: number | null;
  embed: boolean;
  debug: boolean;
}

export type OutMsg =
  | { type: 'nutsort:ready'; diff: DiffKey; seed: number }
  | { type: 'nutsort:start'; diff: DiffKey; seed: number }
  | { type: 'nutsort:finish'; diff: DiffKey; seed: number; moves: Move[]; elapsedMs: number };

export type InMsg = { type: 'nutsort:load'; diff: DiffKey; seed: number } | { type: 'nutsort:start' };

function isSeed(x: unknown): x is number {
  return typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= MAX_SEED;
}

function parseSeed(raw: string | null): number | null {
  if (raw === null || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return isSeed(n) ? n : null;
}

export function parseParams(search: string): LaunchParams {
  const q = new URLSearchParams(search);
  const diff = q.get('diff');
  return {
    diff: isDiffKey(diff) ? diff : 'easy',
    seed: parseSeed(q.get('seed')),
    embed: q.get('embed') === '1',
    debug: q.has('debug'),
  };
}

export function randomSeed(): number {
  return Math.floor(Math.random() * (MAX_SEED + 1));
}

/** Validates a message from the host; anything malformed yields null. */
export function parseInMessage(data: unknown): InMsg | null {
  if (typeof data !== 'object' || data === null) return null;
  const m = data as Record<string, unknown>;
  if (m.type === 'nutsort:start') return { type: 'nutsort:start' };
  if (m.type === 'nutsort:load' && isDiffKey(m.diff) && isSeed(m.seed)) {
    return { type: 'nutsort:load', diff: m.diff, seed: m.seed };
  }
  return null;
}

/** Posts to the embedding page; a no-op when the game is not inside a frame. */
export function sendToHost(msg: OutMsg): void {
  if (window.parent === window) return;
  window.parent.postMessage(msg, '*');
}

export function onHostMessage(cb: (m: InMsg) => void): () => void {
  const listener = (e: MessageEvent) => {
    const m = parseInMessage(e.data);
    if (m) cb(m);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
