// Jigsaw rules shared by the server and the page: a fixed 5×5 cut of a square photo, seeded tab shapes and tray order.
import { hashString, mulberry32 } from '../../nut/core/generator.ts';

export const COLS = 5;
export const ROWS = 5;
export const PIECES = COLS * ROWS;

/** True when pieces a and b touch in the original picture (no row wrap). */
export function adjacent(a: number, b: number): boolean {
  if (a < 0 || b < 0 || a >= PIECES || b >= PIECES) return false;
  const [ra, ca, rb, cb] = [Math.floor(a / COLS), a % COLS, Math.floor(b / COLS), b % COLS];
  return Math.abs(ra - rb) + Math.abs(ca - cb) === 1;
}

/** Tab direction (±1) of every inner edge: h[r][c] joins (r,c)-(r+1,c), v[r][c] joins (r,c)-(r,c+1). */
export function edges(seed: number): { h: number[][]; v: number[][] } {
  const rnd = mulberry32(hashString(`jigsaw-edges:${seed}`));
  const grid = (rows: number, cols: number) => Array.from({ length: rows }, () => Array.from({ length: cols }, () => (rnd() < 0.5 ? 1 : -1)));
  return { h: grid(ROWS - 1, COLS), v: grid(ROWS, COLS - 1) };
}

/** Order the pieces sit in the tray (Fisher-Yates). */
export function trayOrder(seed: number): number[] {
  const rnd = mulberry32(hashString(`jigsaw-tray:${seed}`));
  const out = Array.from({ length: PIECES }, (_, i) => i);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
