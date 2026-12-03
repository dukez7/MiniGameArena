import { isBoltDone } from './rules.ts';
import { solve } from './solver.ts';
import { DIFFS, PALETTE_SIZE, type DiffKey, type State } from './types.ts';

export interface Level {
  diff: DiffKey;
  seed: number;
  cap: number;
  bolts: State;
}

/** FNV-1a 32-bit string hash. */
export function hashString(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Small, fast seeded PRNG returning floats in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rnd: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const cache = new Map<string, Level>();

function copyLevel(l: Level): Level {
  return { ...l, bolts: l.bolts.map((b) => b.slice()) };
}

/**
 * Builds the puzzle for (diff, seed). The result depends only on those two values, so every
 * player gets the same puzzle and finishing times stay comparable. Never change the hash input.
 */
export function generateLevel(diff: DiffKey, seed: number): Level {
  const key = `${diff}:${seed}`;
  const hit = cache.get(key);
  if (hit) return copyLevel(hit);

  const cfg = DIFFS[diff];
  const base = hashString(`nut-sort:${key}`);
  for (let attempt = 0; attempt < 1000; attempt++) {
    const rnd = mulberry32((base + Math.imul(attempt, 0x9e3779b1)) >>> 0);
    const palette = shuffle(Array.from({ length: PALETTE_SIZE }, (_, i) => i), rnd).slice(0, cfg.colors);
    const pool: number[] = [];
    for (const c of palette) for (let i = 0; i < cfg.cap; i++) pool.push(c);
    shuffle(pool, rnd);

    const bolts: State = [];
    for (let b = 0; b < cfg.colors; b++) bolts.push(pool.slice(b * cfg.cap, (b + 1) * cfg.cap));
    for (let e = 0; e < cfg.empty; e++) bolts.push([]);

    if (bolts.some((b) => isBoltDone(b, cfg.cap))) continue;
    if (!solve(bolts, cfg.cap)) continue;

    const level: Level = { diff, seed, cap: cfg.cap, bolts };
    cache.set(key, level);
    return copyLevel(level);
  }
  throw new Error(`Could not generate a solvable level for ${key}`);
}
