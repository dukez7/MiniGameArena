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
  | { type: 'arena:feed'; from: number; moves: Move[]; tick: number }
  /** Somebody is (on) or nobody is watching this player; handled inside `onHostMessage`. */
  | { type: 'arena:watched'; on: boolean }
  /** Spectating: what the watched player's pointer is doing, as that game sent it with `sendPointer`. */
  | { type: 'arena:pointer'; p: number[] }
  /** Shared-world races: racer `slot`'s inputs from index `from`, complete up to `tick`. */
  | { type: 'arena:ghost'; slot: number; from: number; moves: Move[]; tick: number }
  /** Shared-world races: the room's whole event log, sorted by tick (6 integers each). */
  | { type: 'arena:events'; events: number[][] };
/** Where, in the game page, the arena wants Jigsaw's tray (CSS px); w = 0: the game lays itself out. */
export type Rect = { x: number; y: number; w: number; h: number };
/** `tick` (timed games): the page's sim tick; every input before it is in `moves`. */
export type GameMsg =
  | { type: 'arena:ready' }
  | { type: 'arena:loaded' }
  | { type: 'arena:progress'; moves: Move[]; tick?: number }
  | { type: 'arena:finish'; moves: Move[] }
  | { type: 'arena:input'; dir: number; dash: 0 | 1 }
  | { type: 'arena:pointer'; p: number[] };
const MAX_BLOBS = 16;
const MAX_BOMBS = 32;
const MAX_EVENTS = 512;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;
/** Xếp hình photo URL: a same-origin path only ("//host" is another origin). */
const isPath = (x: unknown): x is string => typeof x === 'string' && x.startsWith('/') && !x.startsWith('//') && x.length <= 200;
const isSeed = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
/** A pointer sample: up to 4 plain numbers, meaning per game. */
export const isPointer = (x: unknown): x is number[] => Array.isArray(x) && x.length >= 1 && x.length <= 4 && x.every((v) => Number.isFinite(v) && Math.abs(v) <= 1e6);
const isMoves = (x: unknown): x is Move[] => Array.isArray(x) && x.length <= MAX_MOVES && x.every(isMove);

export function parseHostMsg(data: unknown): HostMsg | null {
  if (!isRecord(data)) return null;
  // elapsed: ms since the round started (a page loaded late, or reloaded, joins the round's clock).
  if (data.type === 'arena:start') return { type: 'arena:start', elapsed: typeof data.elapsed === 'number' && data.elapsed > 0 ? data.elapsed : 0 };
  if (data.type === 'arena:stop') return { type: data.type };
  if (data.type === 'arena:watched') return { type: data.type, on: data.on === true };
  if (data.type === 'arena:pointer') return isPointer(data.p) ? { type: data.type, p: data.p } : null;
  if (data.type === 'arena:state' && isRecord(data.s)) {
    const { tick, r, b, k = [] } = data.s;
    const nums = (a: unknown, w: number, max: number): a is number[] => Array.isArray(a) && a.length % w === 0 && a.length <= max * w && a.every((n) => typeof n === 'number');
    const ok = typeof tick === 'number' && typeof r === 'number' && nums(b, 4, MAX_BLOBS) && nums(k, 6, MAX_BOMBS);
    return ok ? { type: 'arena:state', s: { tick, r, b, k } } : null;
  }
  if (data.type === 'arena:feed') return isSeed(data.from) && isSeed(data.tick) && isMoves(data.moves) ? { type: 'arena:feed', from: data.from, moves: data.moves, tick: data.tick } : null;
  if (data.type === 'arena:ghost') {
    const { slot, from, tick, moves } = data;
    return Number.isInteger(slot) && (slot as number) >= 0 && (slot as number) < MAX_BLOBS && isSeed(from) && isSeed(tick) && isMoves(moves) ? { type: 'arena:ghost', slot: slot as number, from, moves, tick } : null;
  }
  if (data.type === 'arena:events') {
    const ev = data.events;
    const ok = Array.isArray(ev) && ev.length <= MAX_EVENTS && ev.every((e) => Array.isArray(e) && e.length === 6 && e.every((n) => Number.isInteger(n) && Math.abs(n) <= 1e9));
    return ok ? { type: 'arena:events', events: ev as number[][] } : null;
  }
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
  if (data.type === 'arena:ready' || data.type === 'arena:loaded') return { type: data.type };
  if (data.type === 'arena:input') {
    const { dir, dash } = data;
    return Number.isInteger(dir) && (dir as number) >= -1 && (dir as number) < 16 && (dash === 0 || dash === 1) ? { type: 'arena:input', dir: dir as number, dash } : null;
  }
  if (data.type === 'arena:progress' && isMoves(data.moves)) return { type: data.type, moves: data.moves, ...(isSeed(data.tick) ? { tick: data.tick } : {}) };
  if (data.type === 'arena:finish' && isMoves(data.moves)) return { type: data.type, moves: data.moves };
  if (data.type === 'arena:pointer') return isPointer(data.p) ? { type: data.type, p: data.p } : null;
  return null;
}

/** Spectating: the page replays another player's round (the arena loads it with `#watch`) and takes no input. */
// A hash, not a query: Discord's proxy drops the connection on `?watch`, and a hash never reaches it.
export const watchMode = () => location.hash === '#watch';
/** Ticks a watched timed game stays behind the clock: room for the watched page's reports (every 100 ms) to arrive. */
export const WATCH_LAG_TICKS = 24;
/**
 * Spectating: the tick a replay shows at clock tick `clock`, given the newest tick the feed covers. It stays at least
 * WATCH_LAG_TICKS behind; a feed that arrives later than that (a slow network) widens the lag to fit, then it shrinks
 * back slowly, so the replay keeps a steady pace instead of stopping until each report and jumping.
 */
export function watchPace(): (clock: number, feed: number) => number {
  let lag = WATCH_LAG_TICKS;
  let last = -1;
  return (clock, feed) => {
    if (last >= 0 && clock > last) lag = Math.max(WATCH_LAG_TICKS, lag - (clock - last) / 120);
    last = clock;
    if (feed > 0) lag = Math.min(WATCH_MAX_LAG_TICKS, Math.max(lag, clock - feed + 6));
    return Math.min(feed, clock - lag);
  };
}
const WATCH_MAX_LAG_TICKS = 150;
/** A watched replay this far behind (a frame opened mid-round) skips ahead without effects or sounds. */
export const WATCH_SKIP_TICKS = 90;
/** How often a watched page reports its tick, and the most pointer samples it sends. */
export const WATCHED_SEND_MS = 100;
const POINTER_MS = 66;

let watched = false;
/** Somebody is spectating this page's player right now (the arena says so). */
export const isWatched = () => watched;

let pointerAt = 0;
let pointerNext: number[] | null = null;
let pointerTimer = 0;
const pointerFlush = () => {
  pointerTimer = 0;
  if (!pointerNext) return;
  pointerAt = performance.now();
  sendToHost({ type: 'arena:pointer', p: pointerNext });
  pointerNext = null;
};
/** Shares the pointer with spectators, at most ~15 times a second (the latest sample wins); nothing while unwatched. */
export function sendPointer(p: number[]): void {
  if (!watched) return;
  pointerNext = p;
  const wait = pointerAt + POINTER_MS - performance.now();
  if (wait <= 0) pointerFlush();
  else if (!pointerTimer) pointerTimer = window.setTimeout(pointerFlush, wait);
}

/** Posts to the arena page; a no-op when the game is not framed, and only `ready` / `loaded` while spectating. */
export function sendToHost(msg: GameMsg): void {
  if (window.parent === window || (msg.type !== 'arena:ready' && msg.type !== 'arena:loaded' && watchMode())) return;
  window.parent.postMessage(msg, location.origin);
}

/** Two frames from now the scene has been built and drawn once (shaders compiled), so the countdown can start. */
export function sendLoaded(): void {
  requestAnimationFrame(() => requestAnimationFrame(() => sendToHost({ type: 'arena:loaded' })));
}

/** `manualLoaded`: the game calls `sendLoaded()` itself once its scene is ready, instead of right after `arena:load`. */
export function onHostMessage(cb: (m: HostMsg) => void, o: { manualLoaded?: boolean } = {}): () => void {
  const listener = (e: MessageEvent) => {
    if (e.source !== window.parent || e.origin !== location.origin) return;
    const m = parseHostMsg(e.data);
    if (m?.type === 'arena:watched') watched = m.on;
    else if (m) cb(m);
    if (m?.type === 'arena:load' && !o.manualLoaded) sendLoaded();
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}
