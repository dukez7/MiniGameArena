// Piece shapes and drawing: each loose piece or glued group is one canvas, its outline a Path2D used for hit tests too.
import { COLS, ROWS } from '../core/puzzle.ts';

export type Edges = { h: number[][]; v: number[][] };
/** `piece`: any piece it shows (all of a glued group share it); `col`/`row`: its top-left cell. */
export type PieceCanvas = HTMLCanvasElement & { piece: number; path: Path2D; pad: number; col: number; row: number };

/** Room around the cell for tabs, as a share of the side. */
export const PAD = 0.26;

/** One side from (x0,y0) to (x1,y1) of a clockwise outline; `sign` 1 = tab out, -1 = tab in, 0 = flat border. */
function side(p: Path2D, x0: number, y0: number, x1: number, y1: number, sign: number): void {
  if (!sign) return p.lineTo(x1, y1);
  const dx = x1 - x0, dy = y1 - y0;
  const at = (t: number, h: number): [number, number] => [x0 + dx * t + dy * h * sign, y0 + dy * t - dx * h * sign];
  p.lineTo(...at(0.36, 0));
  p.bezierCurveTo(...at(0.4, 0.02), ...at(0.3, 0.22), ...at(0.5, 0.24));
  p.bezierCurveTo(...at(0.7, 0.22), ...at(0.6, 0.02), ...at(0.64, 0));
  p.lineTo(x1, y1);
}

/** Outline of piece `i` with side `s`, its cell's top-left at (pad, pad). */
export function piecePath(i: number, s: number, pad: number, e: Edges): Path2D {
  const r = Math.floor(i / COLS), c = i % COLS;
  const top = r > 0 ? -e.h[r - 1][c] : 0;
  const bottom = r < ROWS - 1 ? e.h[r][c] : 0;
  const left = c > 0 ? -e.v[r][c - 1] : 0;
  const right = c < COLS - 1 ? e.v[r][c] : 0;
  const p = new Path2D();
  p.moveTo(pad, pad);
  side(p, pad, pad, pad + s, pad, top);
  side(p, pad + s, pad, pad + s, pad + s, right);
  side(p, pad + s, pad + s, pad, pad + s, bottom);
  side(p, pad, pad + s, pad, pad, left);
  p.closePath();
  return p;
}

/**
 * Pieces cut from `img` (centre-cropped to the grid's shape) with side `s` CSS px, on one canvas: a glued group is
 * clipped to the union of its outlines, so no seams show between its pieces.
 */
export function drawPieces(img: CanvasImageSource & { width: number; height: number }, pieces: number[], s: number, e: Edges): PieceCanvas {
  const cs = pieces.map((i) => i % COLS), rs = pieces.map((i) => Math.floor(i / COLS));
  const col = Math.min(...cs), row = Math.min(...rs);
  const pad = Math.ceil(s * PAD), dpr = Math.min(2, devicePixelRatio || 1);
  const w = (Math.max(...cs) - col + 1) * s + pad * 2, h = (Math.max(...rs) - row + 1) * s + pad * 2;
  const cv = document.createElement('canvas') as PieceCanvas;
  cv.width = Math.round(w * dpr);
  cv.height = Math.round(h * dpr);
  cv.style.width = `${w}px`;
  cv.style.height = `${h}px`;
  cv.className = 'piece';
  const path = new Path2D();
  for (const i of pieces) path.addPath(piecePath(i, s, pad, e), new DOMMatrix().translate(((i % COLS) - col) * s, (Math.floor(i / COLS) - row) * s));
  const ctx = cv.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.clip(path);
  const cw = Math.min(img.width, (img.height * COLS) / ROWS), ch = (cw * ROWS) / COLS, k = cw / (COLS * s);
  ctx.drawImage(img, (img.width - cw) / 2 + (col * s - pad) * k, (img.height - ch) / 2 + (row * s - pad) * k, w * k, h * k, 0, 0, w, h);
  return Object.assign(cv, { piece: pieces[0], path, pad, col, row });
}

const probe = document.createElement('canvas').getContext('2d')!;
/** True when CSS-px point (x, y) inside the canvas box lies on the piece, not in its transparent corners. */
export const hits = (cv: PieceCanvas, x: number, y: number) => probe.isPointInPath(cv.path, x, y);
