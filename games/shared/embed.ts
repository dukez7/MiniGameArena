// postMessage protocol between the arena page (parent) and a game iframe (same origin).
import { isDiffKey, isMove, type DiffKey, type Move } from '../registry.ts';
import type { Snap } from '../sumo/core/sim.ts';

/** Puzzle moves or runner inputs (a long survival round logs several thousand). */
export const MAX_MOVES = 8000;

export type HostMsg =
  | { type: 'arena:load'; diff: DiffKey; seed: number; goal: number; limit: number; image: string }
  | { type: 'arena:start'; elapsed: number }
  | { type: 'arena:stop' }
  | ({ type: 'arena:tray' } & Rect)
  /** Fight rounds: names in blob order; me = this player's blob, -1 when watching. */
  | { type: 'arena:roster'; names: string[]; me: number }
  | { type: 'arena:state'; s: Snap }
  /** Fight rounds: the round's winner (blob index), sent when it closes. */
  | { type: 'arena:winner'; i: number }
  /** Spectating: the watched player's inputs from index `from`, and the tick the server has judged up to. */
  | { type: 'arena:feed'; from: number; moves: Move[]; tick: number };
/** Where, in the game page, the arena wants Jigsaw's tray (CSS px); w = 0: the game lays itself out. */
export type Rect = { x: number; y: number; w: number; h: number };
export type GameMsg = { type: 'arena:ready' } | { type: 'arena:progress'; moves: Move[] } | { type: 'arena:finish'; moves: Move[] } | { type: 'arena:input'; dir: number; dash: 0 | 1 };
const MAX_BLOBS = 16;
const MAX_BOMBS = 32;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
/** Xếp hình photo URL: a same-origin path only ("//host" is another origin). */
const isPath = (x: unknown): x is string => typeof x === 'string' && x.startsWith('/') && !x.startsWith('//') && x.length <= 200;
const isSeed = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
const isMoves = (x: unknown): x is Move[] => Array.isArray(x) && x.length <= MAX_MOVES && x.every(isMove);

export function parseHostMsg(data: unknown): HostMsg | null {
  if (!isRecord(data)) return null;
  // elapsed: ms since the round started (a page loaded late, or reloaded, joins the round's clock).
  if (data.type === 'arena:start') return { type: 'arena:start', elapsed: typeof data.elapsed === 'number' && data.elapsed > 0 ? data.elapsed : 0 };
  if (data.type === 'arena:stop') return { type: data.type };
  if (data.type === 'arena:state' && isRecord(data.s)) {
    const { tick, r, b, k = [] } = data.s;
    const nums = (a: unknown, w: number, max: number): a is number[] => Array.isArray(a) && a.length % w === 0 && a.length <= max * w && a.every((n) => typeof n === 'number');
    const ok = typeof tick === 'number' && typeof r === 'number' && nums(b, 4, MAX_BLOBS) && nums(k, 6, MAX_BOMBS);
    return ok ? { type: 'arena:state', s: { tick, r, b, k } } : null;
  }
  if (data.type === 'arena:feed') return isSeed(data.from) && isSeed(data.tick) && isMoves(data.moves) ? { type: 'arena:feed', from: data.from, moves: data.moves, tick: data.tick } : null;
  if (data.type === 'arena:winner') return Number.isInteger(data.i) && (data.i as number) >= 0 && (data.i as number) < MAX_BLOBS ? { type: 'arena:winner', i: data.i as number } : null;
  if (data.type === 'arena:roster') {
    const { names, me } = data;
    const ok = Array.isArray(names) && names.length <= MAX_BLOBS && names.every((n) => typeof n === 'string' && n.length <= 40) && Number.isInteger(me) && (me as number) >= -1 && (me as number) < MAX_BLOBS;
    return ok ? { type: 'arena:roster', names, me: me as number } : null;
  }
  if (data.type === 'arena:tray') {
    const [x, y, w, h] = [data.x, data.y, data.w, data.h].map((v) => (typeof v === 'number' && v > 0 && v < 1e5 ? v : 0));
    return { type: 'arena:tray', x, y, w: h ? w : 0, h };
  }
  if (data.type === 'arena:load' && isDiffKey(data.diff) && isSeed(data.seed)) {
    // goal: runner ticks or whack / stack points to reach (0 = one life); limit: the round's seconds. The puzzles ignore both.
    return { type: 'arena:load', diff: data.diff, seed: data.seed, goal: isSeed(data.goal) ? data.goal : 0, limit: isSeed(data.limit) ? data.limit : 0, image: isPath(data.image) ? data.image : '' };
  }
  return null;
}

export function parseGameMsg(data: unknown): GameMsg | null {
  if (!isRecord(data)) return null;
  if (data.type === 'arena:ready') return { type: 'arena:ready' };
  if (data.type === 'arena:input') {
    const { dir, dash } = data;
    return Number.isInteger(dir) && (dir as number) >= -1 && (dir as number) < 16 && (dash === 0 || dash === 1) ? { type: 'arena:input', dir: dir as number, dash } : null;
  }
  if ((data.type === 'arena:progress' || data.type === 'arena:finish') && isMoves(data.moves)) {
    return { type: data.type, moves: data.moves };
  }
  return null;
}

/** Spectating: the page replays another player's round (the arena loads it with `#watch`) and takes no input. */
// A hash, not a query: Discord's proxy drops the connection on `?watch`, and a hash never reaches it.
export const watchMode = () => location.hash === '#watch';
/** Ticks a watched timed game stays behind the clock, so the relayed inputs are in before their tick (the server judges 1.5 s back). */
export const WATCH_LAG_TICKS = 110;
/** A watched replay this far behind (a frame opened mid-round) skips ahead without effects or sounds. */
export const WATCH_SKIP_TICKS = 30;

/** Posts to the arena page; a no-op when the game is not framed, and only `ready` while spectating. */
export function sendToHost(msg: GameMsg): void {
  if (window.parent === window || (msg.type !== 'arena:ready' && watchMode())) return;
  window.parent.postMessage(msg, location.origin);
}

export function onHostMessage(cb: (m: HostMsg) => void): () => void {
  const listener = (e: MessageEvent) => {
    if (e.source !== window.parent || e.origin !== location.origin) return;
    const m = parseHostMsg(e.data);
    if (m) cb(m);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
