// Gold Claw drawing: one Canvas 2D frame from a Run, in the sim's 640×640 units scaled to fit.
import { Fx, type Mood } from './fx.ts';
import {
  BIG, BLAST_R, CHEST, clawTip, CUT_EVENT, DIAMOND, IDLE, itemPos, MOUSE, PIVOT_X, PIVOT_Y, RADIUS, ROCK, SMALL, swingAngle, swingRate, TNT, VIEW_H,
  VIEW_W, visible, type Item, type Run,
} from './core/sim.ts';

const C = { cyan: '#3ef0ff', magenta: '#ff4fd8', yellow: '#ffe23d', red: '#ff2d55', violet: '#8d86c4', ink: '#070517' };
const GROUND_Y = 130;
const TAU = Math.PI * 2;
const FONT = "'Be Vietnam Pro', 'Segoe UI', system-ui, sans-serif";

export interface Labels { points: string; slow: string; faster: string }

/** Stable pseudo-random numbers per (seed, k) for shapes that must not flicker. */
function hash(seed: number, k: number): number {
  let h = (seed * 374761393 + k * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function blob(seed: number, r: number, n: number, rough: number, squash = 0.82): [number, number][] {
  return Array.from({ length: n }, (_, k) => {
    const a = (k / n) * TAU;
    const rr = r * (1 - rough + hash(seed, k) * rough);
    return [Math.cos(a) * rr, Math.sin(a) * rr * squash] as [number, number];
  });
}

/** A smooth closed curve through the points (midpoint quadratic). */
function smooth(ctx: CanvasRenderingContext2D, pts: [number, number][]): void {
  const n = pts.length;
  const mid = (i: number) => [(pts[i % n][0] + pts[(i + 1) % n][0]) / 2, (pts[i % n][1] + pts[(i + 1) % n][1]) / 2];
  ctx.beginPath();
  const m0 = mid(0);
  ctx.moveTo(m0[0], m0[1]);
  for (let i = 1; i <= n; i++) {
    const m = mid(i);
    ctx.quadraticCurveTo(pts[i % n][0], pts[i % n][1], m[0], m[1]);
  }
  ctx.closePath();
}

function glow(ctx: CanvasRenderingContext2D, color: string, blur: number): void {
  ctx.shadowColor = color;
  ctx.shadowBlur = blur;
}

function star4(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number): void {
  if (alpha <= 0.02) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = '#fff';
  glow(ctx, '#fff', 8);
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------- items

function drawGold(ctx: CanvasRenderingContext2D, id: number, r: number, t: number): void {
  const big = r > 30;
  const lobes: [number, number, number][] = big ? [[0, 0, r * 0.78], [-r * 0.42, r * 0.12, r * 0.55], [r * 0.4, -r * 0.08, r * 0.6]] : [[0, 0, r]];
  glow(ctx, 'rgba(255,214,61,0.7)', big ? 22 : 14);
  for (const [lx, ly, lr] of lobes) {
    ctx.save();
    ctx.translate(lx, ly);
    smooth(ctx, blob(id * 7 + lx, lr, 9, 0.32));
    const g = ctx.createRadialGradient(-lr * 0.35, -lr * 0.4, lr * 0.05, 0, 0, lr * 1.05);
    g.addColorStop(0, '#fffbd0');
    g.addColorStop(0.3, '#ffe55c');
    g.addColorStop(0.75, '#e0a215');
    g.addColorStop(1, '#8a5a06');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
  }
  ctx.shadowBlur = 0;
  // Small dents low on each lobe, and a soft highlight high on it.
  for (const [lx, ly, lr] of lobes) {
    ctx.fillStyle = 'rgba(140,80,0,0.3)';
    for (let k = 0; k < 2; k++) {
      ctx.beginPath();
      ctx.arc(lx + (hash(id + lx, k) - 0.3) * lr * 0.7, ly + lr * (0.2 + hash(id + lx, k + 5) * 0.3), lr * 0.07 + 1, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,235,0.55)';
    ctx.beginPath();
    ctx.ellipse(lx - lr * 0.3, ly - lr * 0.38, lr * 0.32, lr * 0.14, -0.5, 0, TAU);
    ctx.fill();
  }
  const ph = (t / 1400 + hash(id, 9)) % 1;
  star4(ctx, -r * 0.3 + ph * r * 0.5, -r * 0.45, r * (big ? 0.22 : 0.35), Math.sin(ph * Math.PI));
}

function drawDiamond(ctx: CanvasRenderingContext2D, r: number, t: number, id = 0): void {
  const w = r * 1.2;
  const top = -r * 0.75;
  const girdle = -r * 0.2;
  const table = w * 0.5;
  glow(ctx, C.cyan, 20);
  ctx.beginPath();
  ctx.moveTo(-table, top);
  ctx.lineTo(table, top);
  ctx.lineTo(w, girdle);
  ctx.lineTo(0, r);
  ctx.lineTo(-w, girdle);
  ctx.closePath();
  ctx.fillStyle = '#7fe9ff';
  ctx.fill();
  ctx.shadowBlur = 0;
  // Facets: crown triangles then pavilion wedges, alternating light and dark.
  const facet = (pts: number[], color: string) => {
    ctx.beginPath();
    ctx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  };
  facet([-table, top, table, top, 0, girdle], '#e9fdff');
  facet([-table, top, -w, girdle, 0, girdle], '#a6f3ff');
  facet([table, top, w, girdle, 0, girdle], '#57d3f2');
  facet([-w, girdle, -w * 0.35, girdle, 0, r], '#3cc0e6');
  facet([-w * 0.35, girdle, w * 0.35, girdle, 0, r], '#b9f7ff');
  facet([w * 0.35, girdle, w, girdle, 0, r], '#1d8fc0');
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-table, top);
  ctx.lineTo(table, top);
  ctx.lineTo(w, girdle);
  ctx.lineTo(0, r);
  ctx.lineTo(-w, girdle);
  ctx.closePath();
  ctx.moveTo(-w, girdle);
  ctx.lineTo(w, girdle);
  ctx.stroke();
  // A thin rainbow glint along the girdle.
  const hue = (t / 12 + id * 40) % 360;
  ctx.strokeStyle = `hsla(${hue},100%,75%,0.8)`;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-w * 0.6, girdle + 1);
  ctx.lineTo(-w * 0.1, girdle + 1);
  ctx.stroke();
  const tw = (Math.sin(t / 260 + id) + 1) / 2;
  star4(ctx, table * 0.7, top - 2, r * 0.55, tw);
}

function drawRock(ctx: CanvasRenderingContext2D, id: number, r: number): void {
  const pts = blob(id + 99, r, 10, 0.25, 0.78);
  ctx.save();
  ctx.translate(2, 4);
  smooth(ctx, pts);
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fill();
  ctx.restore();
  smooth(ctx, pts);
  const g = ctx.createLinearGradient(-r * 0.5, -r, r * 0.4, r);
  g.addColorStop(0, '#7c76b0');
  g.addColorStop(0.5, '#4a4480');
  g.addColorStop(1, '#221d47');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = '#9a94d0';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(20,14,50,0.8)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  const a = hash(id, 1) * TAU;
  ctx.moveTo(Math.cos(a) * r * 0.1, Math.sin(a) * r * 0.1);
  ctx.lineTo(Math.cos(a) * r * 0.45 + 4, Math.sin(a) * r * 0.35);
  ctx.lineTo(Math.cos(a) * r * 0.7, Math.sin(a) * r * 0.55 + 3);
  ctx.stroke();
  ctx.fillStyle = 'rgba(200,195,240,0.35)';
  for (let k = 0; k < 4; k++) {
    ctx.beginPath();
    ctx.arc((hash(id, k + 5) - 0.5) * r, (hash(id, k + 9) - 0.6) * r * 0.8, 1.3, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.3, -r * 0.4, r * 0.3, r * 0.12, -0.4, 0, TAU);
  ctx.fill();
}

function drawTnt(ctx: CanvasRenderingContext2D, r: number, t: number, id = 0): void {
  const sw = r * 0.62;
  const sh = r * 1.7;
  glow(ctx, 'rgba(255,45,85,0.8)', 14);
  for (const dx of [-sw, 0, sw]) {
    const x = dx - sw / 2;
    const g = ctx.createLinearGradient(x, 0, x + sw, 0);
    g.addColorStop(0, '#8e0f2a');
    g.addColorStop(0.35, '#ff4d6d');
    g.addColorStop(1, '#7a0a22');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(x + 0.5, -sh / 2, sw - 1, sh, 4);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#3a0612';
    ctx.beginPath();
    ctx.ellipse(dx, -sh / 2 + 2, sw / 2 - 1, 2.5, 0, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = '#1a1033';
  ctx.fillRect(-sw * 1.55, -r * 0.28, sw * 3.1, r * 0.56);
  ctx.strokeStyle = C.yellow;
  ctx.lineWidth = 1;
  ctx.strokeRect(-sw * 1.55, -r * 0.28, sw * 3.1, r * 0.56);
  ctx.fillStyle = C.yellow;
  ctx.font = `900 ${Math.round(r * 0.44)}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TNT', 0, 1);
  // Fuse and its spark.
  ctx.strokeStyle = '#d8d2f5';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(0, -sh / 2);
  ctx.bezierCurveTo(r * 0.1, -sh / 2 - r * 0.6, r * 0.7, -sh / 2 - r * 0.3, r * 0.6, -sh / 2 - r * 0.8);
  ctx.stroke();
  const sx = r * 0.6;
  const sy = -sh / 2 - r * 0.8;
  const f = (Math.sin(t / 55 + id) + 1) / 2;
  glow(ctx, '#ffb13d', 14);
  ctx.fillStyle = f > 0.5 ? '#fff3b0' : '#ffb13d';
  ctx.beginPath();
  ctx.arc(sx, sy, 2.5 + f * 1.5, 0, TAU);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#ffd36b';
  ctx.lineWidth = 1;
  for (let k = 0; k < 4; k++) {
    const a = hash(Math.floor(t / 70), k) * TAU;
    const d = 4 + hash(Math.floor(t / 70), k + 4) * 5;
    ctx.beginPath();
    ctx.moveTo(sx + Math.cos(a) * 3, sy + Math.sin(a) * 3);
    ctx.lineTo(sx + Math.cos(a) * d, sy + Math.sin(a) * d);
    ctx.stroke();
  }
}

/** A round neon mouse with a diamond strapped on its back; `dir` = which way it walks. */
function drawMouse(ctx: CanvasRenderingContext2D, r: number, dir: number, t: number, walking: boolean): void {
  ctx.save();
  ctx.scale(dir, 1);
  const step = walking ? Math.sin(t / 55) : 0;
  // Tail.
  ctx.strokeStyle = '#ff8fe6';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-r * 0.95, r * 0.35);
  ctx.bezierCurveTo(-r * 1.6, r * 0.5, -r * 1.4, -r * 0.4 + step * 3, -r * 1.85, -r * 0.3);
  ctx.stroke();
  // Feet.
  ctx.fillStyle = '#ff8fe6';
  for (const [fx, ph] of [[-r * 0.45, 1], [r * 0.35, -1]] as const) {
    ctx.beginPath();
    ctx.ellipse(fx + step * 3 * ph, r * 0.78, r * 0.2, r * 0.1, 0, 0, TAU);
    ctx.fill();
  }
  // Body.
  glow(ctx, C.magenta, 12);
  const g = ctx.createRadialGradient(-r * 0.2, -r * 0.1, r * 0.1, 0, r * 0.2, r);
  g.addColorStop(0, '#b6a8f0');
  g.addColorStop(1, '#5b4c9e');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(-r * 0.1, r * 0.3, r * 0.95, r * 0.58, 0, 0, TAU);
  ctx.fill();
  ctx.shadowBlur = 0;
  // Head, ear, face.
  ctx.fillStyle = '#9d8fe0';
  ctx.beginPath();
  ctx.ellipse(r * 0.78, r * 0.12, r * 0.48, r * 0.42, 0.2, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(r * 0.6, -r * 0.35, r * 0.3, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ff9ee8';
  ctx.beginPath();
  ctx.arc(r * 0.6, -r * 0.35, r * 0.18, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(r * 0.92, r * 0.02, r * 0.13, 0, TAU);
  ctx.fill();
  ctx.fillStyle = C.ink;
  ctx.beginPath();
  ctx.arc(r * 0.96, r * 0.03, r * 0.07, 0, TAU);
  ctx.fill();
  ctx.fillStyle = C.magenta;
  ctx.beginPath();
  ctx.arc(r * 1.24, r * 0.2, r * 0.09, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.6)';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  for (const dy of [-0.06, 0.08]) {
    ctx.moveTo(r * 1.15, r * (0.22 + dy));
    ctx.lineTo(r * 1.55, r * (0.18 + dy * 2));
  }
  ctx.stroke();
  // Strap and the diamond on the back.
  ctx.strokeStyle = '#3a2d6e';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-r * 0.6, r * 0.05);
  ctx.lineTo(r * 0.25, r * 0.05);
  ctx.stroke();
  ctx.translate(-r * 0.15, -r * 0.3 + Math.abs(step) * 1.5);
  drawDiamond(ctx, r * 0.5, t, 3);
  ctx.restore();
  ctx.lineCap = 'butt';
}

/** A mystery chest: dark wood, gold bands, a glowing "?" lock. `open` 0..1 lifts the lid. */
function drawChest(ctx: CanvasRenderingContext2D, r: number, t: number, open = 0): void {
  const w = r * 1.9;
  const h = r * 1.25;
  const lidH = h * 0.42;
  glow(ctx, 'rgba(255,226,61,0.55)', 12 + Math.sin(t / 240) * 4);
  const wood = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
  wood.addColorStop(0, '#7a3fb8');
  wood.addColorStop(1, '#2c1257');
  ctx.fillStyle = wood;
  ctx.beginPath();
  ctx.roundRect(-w / 2, -h / 2 + lidH, w, h - lidH, 4);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = C.yellow;
  for (const bx of [-w * 0.32, w * 0.32]) ctx.fillRect(bx - 2.5, -h / 2 + lidH, 5, h - lidH);
  ctx.save();
  ctx.translate(-w / 2, -h / 2 + lidH);
  ctx.rotate(-open * 1.9);
  ctx.translate(w / 2, 0);
  const lid = ctx.createLinearGradient(0, -lidH, 0, 0);
  lid.addColorStop(0, '#a35ee8');
  lid.addColorStop(1, '#4b2290');
  ctx.fillStyle = lid;
  ctx.beginPath();
  ctx.moveTo(-w / 2, 0);
  ctx.lineTo(-w / 2, -lidH * 0.5);
  ctx.quadraticCurveTo(0, -lidH * 1.5, w / 2, -lidH * 0.5);
  ctx.lineTo(w / 2, 0);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = C.yellow;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();
  if (open > 0) return;
  // Lock plate with a pulsing question mark.
  ctx.fillStyle = '#1a1033';
  ctx.strokeStyle = C.yellow;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(-r * 0.32, -h / 2 + lidH - r * 0.3, r * 0.64, r * 0.62, 3);
  ctx.fill();
  ctx.stroke();
  glow(ctx, C.yellow, 10);
  ctx.fillStyle = C.yellow;
  ctx.font = `900 ${Math.round(r * 0.55)}px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, -h / 2 + lidH + 1);
  ctx.shadowBlur = 0;
}

/** A grinning skull for a cursed chest. */
function drawSkull(ctx: CanvasRenderingContext2D, r: number): void {
  glow(ctx, 'rgba(141,134,196,0.9)', 14);
  ctx.fillStyle = '#e6e0ff';
  ctx.beginPath();
  ctx.arc(0, -r * 0.15, r * 0.7, Math.PI * 0.85, Math.PI * 2.15);
  ctx.lineTo(r * 0.38, r * 0.6);
  ctx.lineTo(-r * 0.38, r * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#2a1d55';
  for (const ex of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(ex * r * 0.27, -r * 0.1, r * 0.19, r * 0.22, 0, 0, TAU);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(0, r * 0.15);
  ctx.lineTo(-r * 0.08, r * 0.3);
  ctx.lineTo(r * 0.08, r * 0.3);
  ctx.fill();
  ctx.strokeStyle = '#2a1d55';
  ctx.lineWidth = 1.5;
  for (const tx of [-0.2, 0, 0.2]) {
    ctx.beginPath();
    ctx.moveTo(tx * r, r * 0.42);
    ctx.lineTo(tx * r, r * 0.6);
    ctx.stroke();
  }
}

export function drawItem(ctx: CanvasRenderingContext2D, it: Item, t: number, dir = 1, walking = true): void {
  const r = RADIUS[it.kind];
  if (it.kind === SMALL || it.kind === BIG) drawGold(ctx, it.id, r, t);
  else if (it.kind === DIAMOND) drawDiamond(ctx, r, t, it.id);
  else if (it.kind === MOUSE) drawMouse(ctx, r, dir, t, walking);
  else if (it.kind === ROCK) drawRock(ctx, it.id, r);
  else if (it.kind === TNT) drawTnt(ctx, r, t, it.id);
  else if (it.kind === CHEST) drawChest(ctx, r, t);
}

// ---------------------------------------------------------------- scenery (cached: it never changes)

function hills(ctx: CanvasRenderingContext2D, x0: number, x1: number, base: number, amp: number, seed: number, fill: string, rim: string): void {
  ctx.beginPath();
  ctx.moveTo(x0, GROUND_Y);
  for (let x = x0; x <= x1 + 20; x += 20) {
    const y = base - amp * (0.5 + 0.5 * Math.sin(x / 90 + seed) * Math.cos(x / 47 + seed * 2));
    ctx.lineTo(x, y);
  }
  ctx.lineTo(x1, GROUND_Y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = rim;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawScenery(ctx: CanvasRenderingContext2D, x0: number, x1: number, y0: number, y1: number): void {
  const sky = ctx.createLinearGradient(0, y0, 0, GROUND_Y);
  sky.addColorStop(0, '#07041a');
  sky.addColorStop(1, '#2a1760');
  ctx.fillStyle = sky;
  ctx.fillRect(x0, y0, x1 - x0, GROUND_Y - y0);
  for (let k = 0; k < 70; k++) {
    const x = x0 + hash(k, 1) * (x1 - x0);
    const y = y0 + hash(k, 2) * (GROUND_Y - 30 - y0);
    ctx.fillStyle = `rgba(233,230,255,${0.25 + hash(k, 3) * 0.6})`;
    ctx.fillRect(x, y, 1.4, 1.4);
  }
  // A ringed planet low on the horizon.
  ctx.save();
  glow(ctx, C.magenta, 30);
  const pg = ctx.createRadialGradient(512, 38, 2, 520, 46, 26);
  pg.addColorStop(0, '#ffb3f0');
  pg.addColorStop(1, '#7a2d8f');
  ctx.fillStyle = pg;
  ctx.beginPath();
  ctx.arc(520, 46, 22, 0, TAU);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,190,245,0.7)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(520, 46, 38, 8, -0.3, 0, TAU);
  ctx.stroke();
  ctx.restore();
  hills(ctx, x0, x1, GROUND_Y - 22, 40, 1.3, '#1c1248', 'rgba(141,134,196,0.35)');
  hills(ctx, x0, x1, GROUND_Y - 4, 26, 4.1, '#24175a', 'rgba(255,79,216,0.35)');

  // Earth: bands of slightly different dirt, pebbles and crystal veins.
  const earth = ctx.createLinearGradient(0, GROUND_Y, 0, VIEW_H);
  earth.addColorStop(0, '#2a1a55');
  earth.addColorStop(0.5, '#160d36');
  earth.addColorStop(1, '#0a0620');
  ctx.fillStyle = earth;
  ctx.fillRect(x0, GROUND_Y, x1 - x0, y1 - GROUND_Y);
  for (let k = 0; k < 7; k++) {
    const y = GROUND_Y + 55 + k * 75;
    ctx.fillStyle = k % 2 ? 'rgba(0,0,0,0.12)' : 'rgba(141,134,196,0.05)';
    ctx.beginPath();
    ctx.moveTo(x0, y1);
    for (let x = x0; x <= x1 + 24; x += 24) ctx.lineTo(x, y + Math.sin(x / 80 + k * 1.9) * 10 + Math.sin(x / 23 + k) * 3);
    ctx.lineTo(x1, y1);
    ctx.closePath();
    ctx.fill();
  }
  for (let k = 0; k < 90; k++) {
    const x = x0 + hash(k, 11) * (x1 - x0);
    const y = GROUND_Y + 14 + hash(k, 12) * (y1 - GROUND_Y);
    const s = 1 + hash(k, 13) * 3;
    ctx.fillStyle = `rgba(141,134,196,${0.08 + hash(k, 14) * 0.15})`;
    ctx.beginPath();
    ctx.ellipse(x, y, s * 1.4, s, hash(k, 15) * 3, 0, TAU);
    ctx.fill();
  }
  for (let k = 0; k < 9; k++) {
    const x = x0 + hash(k, 21) * (x1 - x0);
    const y = GROUND_Y + 40 + hash(k, 22) * (y1 - GROUND_Y - 40);
    const color = k % 3 ? 'rgba(62,240,255,0.35)' : 'rgba(255,79,216,0.35)';
    glow(ctx, color, 8);
    ctx.fillStyle = color;
    for (let j = 0; j < 3; j++) {
      const a = -Math.PI / 2 + (j - 1) * 0.5 + hash(k, j + 30) * 0.3;
      const len = 6 + hash(k, j + 40) * 8;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a + 1.4) * 2, y + Math.sin(a + 1.4) * 2);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.lineTo(x + Math.cos(a - 1.4) * 2, y + Math.sin(a - 1.4) * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
  }
  // Turf and the glowing surface line.
  ctx.fillStyle = '#331f6b';
  ctx.fillRect(x0, GROUND_Y, x1 - x0, 7);
  glow(ctx, C.cyan, 14);
  ctx.strokeStyle = C.cyan;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x0, GROUND_Y);
  ctx.lineTo(x1, GROUND_Y);
  ctx.stroke();
  ctx.shadowBlur = 0;
  // The shaft mouth under the rig.
  const sg = ctx.createLinearGradient(0, GROUND_Y, 0, GROUND_Y + 40);
  sg.addColorStop(0, 'rgba(5,3,15,0.9)');
  sg.addColorStop(1, 'rgba(5,3,15,0)');
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.ellipse(PIVOT_X, GROUND_Y + 2, 34, 9, 0, 0, TAU);
  ctx.fill();
  drawFrame(ctx);
}

/** The rig's static frame: an A-frame over the shaft with cross braces and a deck. */
function drawFrame(ctx: CanvasRenderingContext2D): void {
  const x = PIVOT_X;
  const metal = ctx.createLinearGradient(0, PIVOT_Y - 30, 0, GROUND_Y);
  metal.addColorStop(0, '#8d86c4');
  metal.addColorStop(1, '#3d3575');
  ctx.strokeStyle = metal;
  ctx.lineCap = 'round';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(x - 64, GROUND_Y);
  ctx.lineTo(x - 14, PIVOT_Y - 14);
  ctx.moveTo(x + 64, GROUND_Y);
  ctx.lineTo(x + 14, PIVOT_Y - 14);
  ctx.stroke();
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x - 48, GROUND_Y - 22);
  ctx.lineTo(x + 32, GROUND_Y - 62);
  ctx.moveTo(x + 48, GROUND_Y - 22);
  ctx.lineTo(x - 32, GROUND_Y - 62);
  ctx.moveTo(x - 50, GROUND_Y - 22);
  ctx.lineTo(x + 50, GROUND_Y - 22);
  ctx.stroke();
  ctx.lineCap = 'butt';
  // Deck to the right, where the operator stands.
  ctx.fillStyle = '#3d3575';
  ctx.fillRect(x + 56, GROUND_Y - 6, 110, 6);
  ctx.fillStyle = '#5a5490';
  ctx.fillRect(x + 56, GROUND_Y - 8, 110, 2);
}

let sceneCache: { key: string; canvas: HTMLCanvasElement } | null = null;

function scenery(cssW: number, cssH: number, dpr: number, s: number, ox: number, oy: number): HTMLCanvasElement {
  const key = `${cssW}x${cssH}@${dpr}`;
  if (sceneCache?.key === key) return sceneCache.canvas;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy);
  drawScenery(ctx, -ox / s, VIEW_W + ox / s, -oy / s, VIEW_H + oy / s);
  sceneCache = { key, canvas };
  return canvas;
}

// ---------------------------------------------------------------- rig, operator, rope, claw

/** The operator: a little round robot with a headlamp, cranking the winch. */
function drawOperator(ctx: CanvasRenderingContext2D, crank: number, slow: boolean, t: number, mood: Mood): void {
  const bx = PIVOT_X + 128;
  const by = GROUND_Y - 8;
  // Cheer: a little hop; shock: a jolt sideways.
  const hop = mood === 'cheer' ? -Math.abs(Math.sin(t / 90)) * 7 : 0;
  const jolt = mood === 'shock' ? Math.sin(t / 25) * 2.5 : 0;
  const bob = Math.sin(crank * 2) * 1.5 + hop;
  ctx.save();
  ctx.translate(bx + jolt, by);
  // Legs.
  ctx.fillStyle = '#2a2160';
  ctx.fillRect(-10, -14, 7, 14);
  ctx.fillRect(4, -14, 7, 14);
  // Body.
  glow(ctx, C.cyan, 10);
  const g = ctx.createLinearGradient(-18, -50, 18, -12);
  g.addColorStop(0, '#6f66c2');
  g.addColorStop(1, '#2d2470');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(-17, -46 + bob, 34, 34, 12);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = slow ? C.red : C.cyan;
  ctx.fillRect(-6, -30 + bob, 12, 3);
  // Head with visor and helmet lamp.
  ctx.fillStyle = '#4b4296';
  ctx.beginPath();
  ctx.arc(0, -56 + bob, 13, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#e8b623';
  ctx.beginPath();
  ctx.arc(0, -58 + bob, 14, Math.PI, 0);
  ctx.fill();
  ctx.fillRect(-16, -59 + bob, 32, 3);
  ctx.fillStyle = '#0b0726';
  ctx.beginPath();
  ctx.roundRect(-12, -55 + bob, 20, 9, 4);
  ctx.fill();
  ctx.fillStyle = slow ? C.red : C.cyan;
  glow(ctx, ctx.fillStyle, 8);
  if (mood === 'cheer') {
    // Happy ^ ^ eyes.
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (const ex of [-7, 0]) {
      ctx.moveTo(ex - 2, -49 + bob);
      ctx.lineTo(ex, -52 + bob);
      ctx.lineTo(ex + 2, -49 + bob);
    }
    ctx.stroke();
  } else if (mood === 'shock') {
    ctx.fillRect(-10, -54 + bob, 5, 5);
    ctx.fillRect(-3, -54 + bob, 5, 5);
  } else {
    const blink = (t % 3200) < 120 ? 0.2 : 1;
    ctx.fillRect(-9, -52 + bob, 4, 3 * blink);
    ctx.fillRect(-2, -52 + bob, 4, 3 * blink);
  }
  ctx.shadowBlur = 0;
  if (slow) {
    // Sweat drops while the winch is slowed.
    ctx.fillStyle = 'rgba(150,230,255,0.85)';
    for (let k = 0; k < 2; k++) {
      const ph = ((t / 700 + k * 0.5) % 1);
      const dx = 14 + k * 4;
      const dy = -62 + bob + ph * 14;
      ctx.globalAlpha = 1 - ph;
      ctx.beginPath();
      ctx.moveTo(dx, dy - 4);
      ctx.quadraticCurveTo(dx + 3, dy + 1, dx, dy + 2);
      ctx.quadraticCurveTo(dx - 3, dy + 1, dx, dy - 4);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  // Headlamp beam towards the shaft.
  const beam = ctx.createLinearGradient(-8, -64, -60, -30);
  beam.addColorStop(0, 'rgba(255,240,170,0.35)');
  beam.addColorStop(1, 'rgba(255,240,170,0)');
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(-8, -66 + bob);
  ctx.lineTo(-70, -78);
  ctx.lineTo(-70, -30);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#fff4b0';
  glow(ctx, '#fff4b0', 10);
  ctx.beginPath();
  ctx.arc(-8, -66 + bob, 3.5, 0, TAU);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.restore();
  // Arm to the crank handle.
  const hx = PIVOT_X + 82 + Math.cos(crank) * 11;
  const hy = GROUND_Y - 34 + Math.sin(crank) * 11;
  ctx.strokeStyle = '#6f66c2';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(bx - 14, by - 36 + bob);
  ctx.quadraticCurveTo(bx - 34, by - 20, hx, hy);
  ctx.stroke();
  ctx.lineCap = 'butt';
}

function drawWinch(ctx: CanvasRenderingContext2D, run: Run, slow: boolean, t: number, mood: Mood): void {
  const spin = run.len / 10;
  const accent = slow ? C.red : C.magenta;
  // Drum on the deck, wound with cable, and its crank.
  const dx = PIVOT_X + 82;
  const dy = GROUND_Y - 34;
  ctx.fillStyle = '#2a2160';
  ctx.fillRect(dx - 12, dy, 5, GROUND_Y - 8 - dy);
  ctx.fillRect(dx + 7, dy, 5, GROUND_Y - 8 - dy);
  const dg = ctx.createLinearGradient(0, dy - 12, 0, dy + 12);
  dg.addColorStop(0, '#5f57a8');
  dg.addColorStop(1, '#241c5a');
  ctx.fillStyle = dg;
  ctx.beginPath();
  ctx.roundRect(dx - 16, dy - 12, 32, 24, 5);
  ctx.fill();
  ctx.strokeStyle = 'rgba(62,240,255,0.55)';
  ctx.lineWidth = 1;
  for (let k = -9; k <= 9; k += 3) {
    ctx.beginPath();
    ctx.moveTo(dx - 12, dy + k + ((spin * 3) % 3));
    ctx.lineTo(dx + 12, dy + k + ((spin * 3) % 3));
    ctx.stroke();
  }
  ctx.strokeStyle = '#8d86c4';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(dx, dy);
  ctx.lineTo(dx + Math.cos(spin) * 11, dy + Math.sin(spin) * 11);
  ctx.stroke();
  drawOperator(ctx, spin, slow, t, mood);
  // Cable from drum over the pulley.
  ctx.strokeStyle = 'rgba(62,240,255,0.7)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(dx - 14, dy - 10);
  ctx.lineTo(PIVOT_X + 6, PIVOT_Y - 12);
  ctx.stroke();
  // Pulley at the pivot.
  ctx.save();
  ctx.translate(PIVOT_X, PIVOT_Y - 6);
  ctx.rotate(-spin);
  glow(ctx, accent, 16);
  ctx.strokeStyle = accent;
  ctx.fillStyle = '#1d1446';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 11, 0, TAU);
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * TAU;
    ctx.moveTo(Math.cos(a) * 3, Math.sin(a) * 3);
    ctx.lineTo(Math.cos(a) * 9, Math.sin(a) * 9);
  }
  ctx.stroke();
  ctx.restore();
}

function drawClaw(ctx: CanvasRenderingContext2D, run: Run, t: number, fx: Fx | null): void {
  const [tx, ty] = clawTip(run);
  const a = run.state === IDLE ? swingAngle(run.swing) : run.angle;
  // A heavy load makes the taut cable hum: its middle trembles.
  const heavy = run.held && (run.held.kind === BIG || run.held.kind === ROCK || run.tick < run.slowUntil);
  const hum = heavy ? Math.sin(t / 18) * 2.2 : 0;
  const mx = (PIVOT_X + tx) / 2 + Math.cos(a) * hum;
  const my = (PIVOT_Y + ty) / 2 - Math.sin(a) * hum;
  const slow = run.tick < run.slowUntil;
  const fast = swingRate(run) > 1;
  if (fast && run.state === IDLE) {
    // Afterimages trail the sped-up swing.
    for (let k = 1; k <= 3; k++) {
      const pa = swingAngle(run.swing - k * 3 * swingRate(run));
      const len = run.len;
      ctx.strokeStyle = `rgba(255,150,60,${0.28 - k * 0.07})`;
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(PIVOT_X, PIVOT_Y);
      ctx.lineTo(PIVOT_X + Math.sin(pa) * len, PIVOT_Y + Math.cos(pa) * len);
      ctx.stroke();
    }
  }
  const [core, sheath, tint] = slow ? ['#ffc2cc', 'rgba(255,45,85,0.35)', C.red] : fast ? ['#ffe2b8', 'rgba(255,150,60,0.3)', '#ff963c'] : ['#bff9ff', 'rgba(62,240,255,0.25)', C.cyan];
  // Cable: a glowing core inside a darker sheath.
  ctx.lineCap = 'round';
  ctx.strokeStyle = sheath;
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(PIVOT_X, PIVOT_Y);
  ctx.quadraticCurveTo(mx, my, tx, ty);
  ctx.stroke();
  glow(ctx, tint, 8);
  ctx.strokeStyle = core;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.shadowBlur = 0;
  if (run.held) {
    const r = RADIUS[run.held.kind];
    ctx.save();
    ctx.translate(tx + Math.sin(a) * r * 0.75, ty + Math.cos(a) * r * 0.75);
    drawItem(ctx, run.held, t, 1, false);
    ctx.restore();
  }
  ctx.save();
  ctx.translate(tx, ty);
  ctx.rotate(-a);
  ctx.scale(1.3, 1.3);
  const target = run.held ? 0.05 : run.state === IDLE ? 0.6 : 0.85;
  if (fx) fx.open += (target - fx.open) * 0.3;
  const open = fx ? fx.open : target;
  const metal = ctx.createLinearGradient(-14, 0, 14, 0);
  metal.addColorStop(0, '#6b63b0');
  metal.addColorStop(0.5, '#e9e6ff');
  metal.addColorStop(1, '#5a5298');
  // Three prongs: middle one behind, two sides in front.
  ctx.strokeStyle = '#3d3575';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(0, 4);
  ctx.lineTo(0, 22);
  ctx.stroke();
  ctx.strokeStyle = metal;
  ctx.lineWidth = 4.5;
  for (const side of [-1, 1]) {
    const kx = side * (9 + open * 6);
    ctx.beginPath();
    ctx.moveTo(side * 4, 4);
    ctx.lineTo(kx, 13);
    ctx.lineTo(side * (4 + open * 5), 26);
    ctx.stroke();
    ctx.fillStyle = '#e9e6ff';
    ctx.beginPath();
    ctx.arc(kx, 13, 2.2, 0, TAU);
    ctx.fill();
  }
  // Hub with a status light.
  ctx.fillStyle = '#2d2470';
  ctx.strokeStyle = '#a49de0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(-8, -6, 16, 12, 4);
  ctx.fill();
  ctx.stroke();
  const lamp = run.held ? C.yellow : C.magenta;
  glow(ctx, lamp, 12);
  ctx.fillStyle = lamp;
  ctx.beginPath();
  ctx.arc(0, 0, 2.8 + (run.state === IDLE ? Math.sin(t / 200) * 0.6 : 0), 0, TAU);
  ctx.fill();
  ctx.restore();
  ctx.shadowBlur = 0;
  ctx.lineCap = 'butt';
}

/** Dotted aim line while the claw hangs idle. */
function drawAim(ctx: CanvasRenderingContext2D, run: Run): void {
  if (run.state !== IDLE) return;
  const a = swingAngle(run.swing);
  const [s, c] = [Math.sin(a), Math.cos(a)];
  ctx.fillStyle = 'rgba(62,240,255,0.22)';
  for (let d = 60; d < 760; d += 18) {
    const x = PIVOT_X + s * d;
    const y = PIVOT_Y + c * d;
    if (x < 0 || x > VIEW_W || y > VIEW_H) break;
    ctx.beginPath();
    ctx.arc(x, y, 1.6, 0, TAU);
    ctx.fill();
  }
}

// ---------------------------------------------------------------- HUD and effects

function coin(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  glow(ctx, C.yellow, 10);
  const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, 1, x, y, r);
  g.addColorStop(0, '#fff7c0');
  g.addColorStop(1, '#d9a011');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#8a5a06';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.62, 0, TAU);
  ctx.stroke();
}

function drawHud(ctx: CanvasRenderingContext2D, run: Run, labels: Labels, t: number, fx: Fx | null): void {
  const shown = run.points - (fx?.pending ?? 0);
  const bump = fx ? Math.max(0, 1 - (t - fx.bumpAt) / 220) : 0;
  ctx.fillStyle = 'rgba(13,9,38,0.72)';
  ctx.strokeStyle = 'rgba(141,134,196,0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(12, 12, 176, run.goal ? 62 : 46, 14);
  ctx.fill();
  ctx.stroke();
  coin(ctx, 34, 36, 11 * (1 + bump * 0.35));
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#fff3a8';
  glow(ctx, C.yellow, 8);
  ctx.font = `800 28px ${FONT}`;
  const pts = String(shown);
  ctx.save();
  ctx.translate(52, 46);
  ctx.scale(1 + bump * 0.25, 1 + bump * 0.25);
  ctx.fillText(pts, 0, 0);
  ctx.restore();
  ctx.shadowBlur = 0;
  const w = ctx.measureText(pts).width;
  ctx.fillStyle = C.violet;
  ctx.font = `600 13px ${FONT}`;
  ctx.fillText(run.goal ? `/ ${run.goal} ${labels.points}` : labels.points, 58 + w, 45);
  if (run.goal) {
    const bw = 152;
    const p = Math.max(0, Math.min(shown, run.goal)) / run.goal;
    ctx.fillStyle = '#251d5c';
    ctx.beginPath();
    ctx.roundRect(24, 56, bw, 7, 4);
    ctx.fill();
    if (p > 0) {
      const g = ctx.createLinearGradient(24, 0, 24 + bw, 0);
      g.addColorStop(0, '#ffb13d');
      g.addColorStop(1, C.yellow);
      glow(ctx, C.yellow, 8);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(24, 56, Math.max(7, bw * p), 7, 4);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }
  if (run.tick < run.slowUntil) {
    const left = Math.ceil((run.slowUntil - run.tick) / 60);
    const text = `${labels.slow} ${left}s`;
    ctx.font = `700 13px ${FONT}`;
    const tw = ctx.measureText(text).width;
    const x = 12;
    const pulse = 0.6 + 0.4 * Math.sin(t / 120);
    ctx.fillStyle = `rgba(90,10,30,${0.75 + pulse * 0.15})`;
    glow(ctx, C.red, 12 * pulse);
    ctx.beginPath();
    ctx.roundRect(x, 84, tw + 44, 32, 16);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = C.red;
    ctx.stroke();
    // A tiny reel with a slash.
    ctx.strokeStyle = '#ffb3c2';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x + 18, 100, 7, 0, TAU);
    ctx.moveTo(x + 12, 106);
    ctx.lineTo(x + 24, 94);
    ctx.stroke();
    ctx.fillStyle = '#ffd6de';
    ctx.textAlign = 'left';
    ctx.fillText(text, x + 32, 105);
  }
}

const CHAIN_TICKS = 8;

function drawBlast(ctx: CanvasRenderingContext2D, tick: number, age: number, x: number, y: number): void {
  if (age < 0 || age > 70) return;
  const k = age / 70;
  {
    if (age < 6) {
      ctx.fillStyle = `rgba(255,240,200,${0.35 * (1 - age / 6)})`;
      ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    }
    const rr = BLAST_R * (0.25 + k * 0.95);
    const g = ctx.createRadialGradient(x, y, 0, x, y, rr);
    g.addColorStop(0, `rgba(255,250,210,${(1 - k) * 0.95})`);
    g.addColorStop(0.35, `rgba(255,150,60,${(1 - k) * 0.75})`);
    g.addColorStop(0.7, `rgba(255,45,85,${(1 - k) * 0.4})`);
    g.addColorStop(1, 'rgba(255,45,85,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, rr, 0, TAU);
    ctx.fill();
    glow(ctx, C.red, 14);
    ctx.strokeStyle = `rgba(255,120,140,${1 - k})`;
    ctx.lineWidth = 3 * (1 - k) + 1;
    ctx.beginPath();
    ctx.arc(x, y, BLAST_R * (0.4 + k * 0.7), 0, TAU);
    ctx.stroke();
    ctx.shadowBlur = 0;
    // Debris and smoke.
    for (let j = 0; j < 14; j++) {
      const a = hash(tick, j) * TAU;
      const sp = 60 + hash(tick, j + 20) * 90;
      const px = x + Math.cos(a) * sp * k;
      const py = y + Math.sin(a) * sp * k + 80 * k * k;
      ctx.fillStyle = j % 3 ? `rgba(255,190,90,${1 - k})` : `rgba(120,110,170,${1 - k})`;
      ctx.fillRect(px - 2, py - 2, 4, 4);
    }
    for (let j = 0; j < 5; j++) {
      const a = hash(tick, j + 50) * TAU;
      ctx.fillStyle = `rgba(90,80,130,${0.35 * (1 - k)})`;
      ctx.beginPath();
      ctx.arc(x + Math.cos(a) * 30 * k, y + Math.sin(a) * 20 * k - 30 * k, 14 + 20 * k, 0, TAU);
      ctx.fill();
    }
  }
}

function drawEvent(ctx: CanvasRenderingContext2D, run: Run, t: number): void {
  if (!run.event) return;
  const [tick, kind, pts, x, y] = run.event;
  const age = run.tick - tick;
  const depth = kind === TNT ? Math.max(...run.chain.map((c) => c[2])) : 0;
  if (age > 70 + depth * CHAIN_TICKS) return;
  const k = Math.min(1, age / 70);
  if (kind === TNT) {
    run.chain.forEach(([bx, by, d], i) => drawBlast(ctx, tick + i * 7, age - d * CHAIN_TICKS, bx, by));
  } else if (kind === CHEST) {
    // The chest pops open over the winch: jewels burst out, or a skull rises.
    const lift = Math.min(1, age / 14);
    ctx.save();
    ctx.translate(x, y + 10);
    ctx.globalAlpha = 1 - Math.max(0, k - 0.7) / 0.3;
    drawChest(ctx, RADIUS[CHEST] * 1.2, t, lift);
    if (pts > 0) {
      for (let j = 0; j < 7; j++) {
        const a = -Math.PI / 2 + (j - 3) * 0.32;
        const d = 12 + 36 * Math.min(1, age / 30);
        ctx.save();
        ctx.translate(Math.cos(a) * d, -12 + Math.sin(a) * d);
        ctx.scale(0.7, 0.7);
        if (j % 2) drawDiamond(ctx, 9, t, j);
        else drawGold(ctx, j, 8, t);
        ctx.restore();
      }
    } else {
      ctx.translate(0, -14 - 24 * lift);
      ctx.rotate(Math.sin(t / 90) * 0.15);
      drawSkull(ctx, 18 * (0.5 + lift * 0.5));
    }
    ctx.restore();
  } else if (kind === CUT_EVENT) {
    // A frayed cable end whips in the air where the rope snapped.
    ctx.strokeStyle = `rgba(255,150,60,${1 - k})`;
    ctx.lineWidth = 2;
    for (let j = 0; j < 4; j++) {
      const a = hash(tick, j) * TAU;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * (8 + 18 * k), y + Math.sin(a) * (8 + 18 * k));
      ctx.stroke();
    }
  } else if (pts > 0) {
    for (let j = 0; j < 10; j++) {
      const a = (j / 10) * TAU + hash(tick, j) * 0.4;
      const d = 10 + 40 * k;
      star4(ctx, x + Math.cos(a) * d, y + Math.sin(a) * d, 4 * (1 - k) + 1, 1 - k);
    }
  }
  if (age > 70) return;
  const lift = kind === CHEST ? 10 + k * 20 : 34 + k * 34;
  const pop = age < 8 ? 0.6 + (age / 8) * 0.6 : 1.2 - Math.min(0.2, (age - 8) / 30);
  ctx.save();
  // The chest's own reveal fills the space above it, so its points go to the side.
  ctx.translate(kind === CHEST ? x + 70 : x, y - lift);
  ctx.scale(pop, pop);
  ctx.globalAlpha = 1 - Math.max(0, k - 0.5) * 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 30px ${FONT}`;
  const color = pts < 0 ? C.red : pts ? C.yellow : C.violet;
  const text = pts > 0 ? `+${pts}` : String(pts);
  ctx.lineWidth = 5;
  ctx.strokeStyle = C.ink;
  ctx.strokeText(text, 0, 0);
  glow(ctx, color, 14);
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.restore();
  ctx.shadowBlur = 0;
}

/** A banner across the middle for the last-seconds speed-up. */
function drawFaster(ctx: CanvasRenderingContext2D, text: string, age: number): void {
  if (age < 0 || age > 1600) return;
  const k = age / 1600;
  const pop = age < 160 ? 0.5 + (age / 160) * 0.6 : 1.1 - Math.min(0.1, (age - 160) / 600);
  ctx.save();
  ctx.translate(VIEW_W / 2, VIEW_H * 0.42);
  ctx.globalAlpha = k > 0.75 ? 1 - (k - 0.75) / 0.25 : 1;
  ctx.fillStyle = 'rgba(40,10,20,0.72)';
  ctx.fillRect(-VIEW_W / 2, -34, VIEW_W, 68);
  ctx.fillStyle = '#ff963c';
  ctx.fillRect(-VIEW_W / 2, -34, VIEW_W, 3);
  ctx.fillRect(-VIEW_W / 2, 31, VIEW_W, 3);
  ctx.scale(pop, pop);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `900 38px ${FONT}`;
  ctx.lineWidth = 6;
  ctx.strokeStyle = C.ink;
  ctx.strokeText(text, 0, 2);
  glow(ctx, '#ff963c', 18);
  ctx.fillStyle = Math.floor(age / 120) % 2 ? '#fff3b0' : '#ff963c';
  ctx.fillText(text, 0, 2);
  ctx.restore();
  ctx.shadowBlur = 0;
}

/** Draws a whole frame; `t` is wall-clock ms for animation only. `labels` null: no HUD (the lobby thumbnail). */
export function draw(ctx: CanvasRenderingContext2D, run: Run, cssW: number, cssH: number, dpr: number, t: number, labels: Labels | null, fx: Fx | null = null): void {
  const s = Math.min(cssW / VIEW_W, cssH / VIEW_H);
  const [kx, ky] = fx ? fx.offset(t) : [0, 0];
  const ox = (cssW - VIEW_W * s) / 2;
  const oy = (cssH - VIEW_H * s) / 2;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = C.ink;
  ctx.fillRect(0, 0, cssW * dpr, cssH * dpr);
  ctx.drawImage(scenery(cssW, cssH, dpr, s, ox, oy), kx * s * dpr, ky * s * dpr);
  ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * (ox + kx * s), dpr * (oy + ky * s));
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, VIEW_W, VIEW_H);
  ctx.clip();
  drawAim(ctx, run);
  for (const it of visible(run)) {
    const [x, y] = itemPos(it, run.tick);
    const born = Math.min(1, (run.tick - it.from) / 18);
    const left = it.to - run.tick;
    // Fade in with a little pop; blink for the last second before vanishing.
    ctx.globalAlpha = left < 60 ? (Math.floor(left / 6) % 2 ? 0.35 : 0.9) : born;
    if (born < 1) {
      // A ring of light where it appears.
      ctx.strokeStyle = `rgba(62,240,255,${1 - born})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, RADIUS[it.kind] * (0.6 + born * 1.2), 0, TAU);
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(x, y);
    // Pop in, then shrink away over its last half second.
    const sc = (born < 1 ? 0.6 + born * 0.5 - Math.max(0, born - 0.8) * 0.5 : 1) * (left < 30 ? 0.4 + (left / 30) * 0.6 : 1);
    ctx.scale(sc, sc);
    drawItem(ctx, it, t, it.kind === MOUSE && itemPos(it, run.tick + 1)[0] < x ? -1 : 1);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
  const slow = run.tick < run.slowUntil;
  drawWinch(ctx, run, slow, t, fx ? fx.moodNow(t) : null);
  drawClaw(ctx, run, t, fx);
  drawEvent(ctx, run, t);
  if (fx) {
    for (const d of fx.dropping(t)) {
      ctx.save();
      ctx.globalAlpha = d.alpha;
      ctx.translate(d.x, d.y);
      ctx.rotate(d.rot);
      drawItem(ctx, d.item, t, 1, false);
      ctx.restore();
    }
  }
  if (labels) drawHud(ctx, run, labels, t, fx);
  if (labels && fx) drawFaster(ctx, labels.faster, t - fx.fasterAt);
  if (fx) {
    fx.drawParts(ctx, t);
    for (const f of fx.flying(t)) {
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.scale(f.scale, f.scale);
      drawItem(ctx, f.item, t, 1, false);
      ctx.restore();
    }
  }
  ctx.restore();
}
