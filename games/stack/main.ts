// Block Drop page: embed-only controller and Canvas 2D renderer around the shared simulation.
import type { DiffKey } from '../liquid/core/types.ts';
import { isWatched, onHostMessage, sendToHost, WATCH_SKIP_TICKS, WATCHED_SEND_MS, watchMode, watchPace } from '../shared/embed.ts';
import { followLang, t } from '../shared/i18n.ts';
import {
  advance, applyInput, autopilot, dropped, H, HARD, LEFT, pieceCells, RIGHT, ROTATE, SHAPES, SOFT, SPEED, step, TICK_MS, W,
  createRun, runOver, type Input, type Run,
} from './core/sim.ts';
import { sfx } from './sfx.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const debug = new URLSearchParams(location.search).has('debug');
const watching = watchMode();
const ui = {
  canvas: $<HTMLCanvasElement>('stage'),
  gate: $('gate'),
  timer: $('timer'),
};
const ctx = ui.canvas.getContext('2d')!;
const COLORS = ['#3ef0ff', '#ffe23d', '#9a7bff', '#7cff6b', '#ff5470', '#4f7bff', '#ff8a3d'];

let run: Run | null = null;
let inputs: Input[] = [];
let startedAt = 0;
let started = false;
let stopped = false;
let sent = 0;
let lastSendAt = 0;
/** Spectating: the tick the server has judged the watched player up to, and how many of their inputs are applied. */
let feedTick = 0;
let pace = watchPace();
let applied = 0;
/** Debug only: the autopilot plays until this tick (e2e). */
let autoUntil = -1;
let autoQueue: number[] = [];
let autoPiece = -1;
let autoNext = 0;
/** Rows just cleared (y, ms) and a short shake after a slam. */
let flashes: { y: number; at: number }[] = [];
let shakeAt = -1e9;

function formatTime(ms: number): string {
  const tenths = Math.floor(ms / 100);
  const m = Math.floor(tenths / 600);
  const s = Math.floor(tenths / 10) % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}

function load(diff: DiffKey, seed: number, goal: number): void {
  run = createRun(diff, seed, goal);
  inputs = [];
  sent = 0;
  feedTick = 0;
  pace = watchPace();
  applied = 0;
  started = false;
  stopped = false;
  autoUntil = -1;
  flashes = [];
  held.clear();
  ui.gate.hidden = false;
}

function start(elapsed = 0): void {
  if (!run || started) return;
  started = true;
  startedAt = performance.now() - elapsed;
  ui.gate.hidden = true;
}

function stop(): void {
  stopped = true;
  flush(true);
}

/** Effects for a lock (by gravity or a slam): thud, and a flash per cleared row. */
function locked(): void {
  const r = run!;
  if (r.cleared.length) {
    sfx.clear(r.cleared.length);
    const now = performance.now();
    flashes.push(...r.cleared.map((y) => ({ y, at: now })));
  } else sfx.land();
}

/** Records and applies one input at the current tick. */
function press(action: number): void {
  const r = run;
  if (!r || !started || stopped || watching || runOver(r)) return;
  const before = JSON.stringify(r.cur);
  const placed = r.placed;
  inputs.push([r.tick, action]);
  applyInput(r, action);
  if (r.placed !== placed) {
    shakeAt = performance.now();
    sfx.slam();
    locked();
    // A slam can top out or reach the goal at once; update() skips a run that is over, so report it here.
    if (runOver(r)) over();
  } else if (JSON.stringify(r.cur) !== before) {
    if (action === ROTATE) sfx.rotate();
    else if (action !== SOFT) sfx.move();
  }
}

function flush(force = false): void {
  const now = performance.now();
  // Watched: report the tick ~10 times a second even without new inputs, so spectators can follow closely.
  const seen = isWatched();
  if (!force && ((inputs.length === sent && !seen) || now - lastSendAt < (seen ? WATCHED_SEND_MS : 500))) return;
  sent = inputs.length;
  lastSendAt = now;
  sendToHost({ type: 'arena:progress', moves: inputs, tick: run!.tick });
}

function over(): void {
  if (run!.dead) sfx.over();
  else sfx.clear(4);
  sendToHost({ type: 'arena:finish', moves: inputs });
  sent = inputs.length;
}

function update(now: number): void {
  const r = run;
  if (!r || !started || stopped || runOver(r)) return;
  if (watching) return replay(now);
  const target = Math.floor((now - startedAt) / TICK_MS);
  while (r.tick < target && !runOver(r)) {
    if (r.tick < autoUntil) {
      if (autoPiece !== r.placed) [autoQueue, autoPiece, autoNext] = [autopilot(r), r.placed, r.tick + 6];
      if (autoQueue.length && r.tick >= autoNext) {
        press(autoQueue.shift()!);
        autoNext = r.tick + 4;
      }
    }
    const placed = r.placed;
    step(r);
    if (r.placed !== placed) locked();
  }
  if (runOver(r)) over();
  else flush();
}

/** Spectating: steps the watched run up to the judged tick, a fixed lag behind the clock so it moves smoothly. */
function replay(now: number): void {
  const r = run!;
  const target = Math.floor(pace((now - startedAt) / TICK_MS, feedTick));
  if (target - r.tick > WATCH_SKIP_TICKS) applied = advance(r, inputs, applied, target - 1);
  while (r.tick < target && !runOver(r)) {
    const placed = r.placed;
    applied = advance(r, inputs, applied, r.tick + 1);
    if (r.placed !== placed) locked();
  }
  if (runOver(r)) over();
}

// ---------------------------------------------------------------- input
/** Held keys and buttons repeat: sideways after a short delay, soft drop at once. */
const held = new Map<number, number>();
const REPEAT_DELAY = 170;
const REPEAT_MS = { [LEFT]: 50, [RIGHT]: 50, [SOFT]: 40 } as Record<number, number>;

function hold(action: number): void {
  if (held.has(action)) return;
  press(action);
  if (action in REPEAT_MS) held.set(action, performance.now() + (action === SOFT ? REPEAT_MS[SOFT] : REPEAT_DELAY));
}
const release = (action: number) => held.delete(action);

function repeat(now: number): void {
  for (const [a, at] of held) {
    if (now < at) continue;
    press(a);
    held.set(a, now + REPEAT_MS[a]);
  }
}

const KEYS: Record<string, number> = {
  ArrowLeft: LEFT, KeyA: LEFT, ArrowRight: RIGHT, KeyD: RIGHT, ArrowUp: ROTATE, KeyW: ROTATE, KeyX: ROTATE,
  ArrowDown: SOFT, KeyS: SOFT, Space: HARD,
};
window.addEventListener('keydown', (e) => {
  const a = KEYS[e.code];
  if (a === undefined) return;
  e.preventDefault();
  if (!e.repeat) hold(a);
});
window.addEventListener('keyup', (e) => {
  const a = KEYS[e.code];
  if (a !== undefined) release(a);
});
window.addEventListener('blur', () => held.clear());

for (const [id, a] of [['btnLeft', LEFT], ['btnRight', RIGHT], ['btnRotate', ROTATE], ['btnSoft', SOFT], ['btnDrop', HARD]] as const) {
  const btn = $<HTMLButtonElement>(id);
  btn.addEventListener('pointerdown', (e) => {
    btn.setPointerCapture(e.pointerId);
    btn.classList.add('on');
    hold(a);
  });
  const up = () => {
    btn.classList.remove('on');
    release(a);
  };
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointercancel', up);
}

// ---------------------------------------------------------------- rendering
const mix = (c: string, to: number, k: number) => {
  const n = parseInt(c.slice(1), 16);
  const m = (v: number) => Math.round(v + (to - v) * k);
  return `rgb(${m(n >> 16)},${m((n >> 8) & 255)},${m(n & 255)})`;
};

/** One piece drawn whole: solid glossy cells, bevel on the outer edges only, a thin seam inside. */
function drawPiece(cells: [number, number][], color: string, s: number, x0: number, y0: number, ghost = false): void {
  const has = (x: number, y: number) => cells.some(([a, b]) => a === x && b === y);
  const edges: [number, number, number, number, string][] = [];
  for (const [x, y] of cells) {
    const px = x0 + x * s;
    const py = y0 + y * s;
    if (!has(x, y - 1)) edges.push([px, py, px + s, py, 't']);
    if (!has(x, y + 1)) edges.push([px, py + s, px + s, py + s, 'b']);
    if (!has(x - 1, y)) edges.push([px, py, px, py + s, 'l']);
    if (!has(x + 1, y)) edges.push([px + s, py, px + s, py + s, 'r']);
  }
  const outline = (w: number, col: string) => {
    const i = w / 2;
    ctx.lineWidth = w;
    ctx.strokeStyle = col;
    ctx.lineCap = 'square';
    ctx.beginPath();
    for (const [a, b, c, d, k] of edges) {
      const dx = k === 'l' ? i : k === 'r' ? -i : 0;
      const dy = k === 't' ? i : k === 'b' ? -i : 0;
      ctx.moveTo(a + dx, b + dy);
      ctx.lineTo(c + dx, d + dy);
    }
    ctx.stroke();
  };
  if (ghost) {
    ctx.globalAlpha = 0.55;
    ctx.setLineDash([s * 0.18, s * 0.12]);
    outline(2, color);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    return;
  }
  ctx.shadowColor = color;
  ctx.shadowBlur = s * 0.45;
  ctx.fillStyle = color;
  for (const [x, y] of cells) ctx.fillRect(x0 + x * s, y0 + y * s, s, s);
  ctx.shadowBlur = 0;
  const b = Math.max(2, s * 0.09);
  for (const [x, y] of cells) {
    const px = x0 + x * s;
    const py = y0 + y * s;
    const g = ctx.createLinearGradient(px, py, px, py + s);
    g.addColorStop(0, mix(color, 255, 0.35));
    g.addColorStop(0.5, color);
    g.addColorStop(1, mix(color, 0, 0.3));
    ctx.fillStyle = g;
    ctx.fillRect(px, py, s, s);
    ctx.fillStyle = 'rgba(255,255,255,.35)';
    if (!has(x, y - 1)) ctx.fillRect(px, py, s, b);
    if (!has(x - 1, y)) ctx.fillRect(px, py, b, s);
    ctx.fillStyle = 'rgba(0,0,0,.28)';
    if (!has(x, y + 1)) ctx.fillRect(px, py + s - b, s, b);
    if (!has(x + 1, y)) ctx.fillRect(px + s - b, py, b, s);
    ctx.fillStyle = 'rgba(0,0,0,.18)';
    if (has(x + 1, y)) ctx.fillRect(px + s - 1, py + b, 1, s - 2 * b);
    if (has(x, y + 1)) ctx.fillRect(px + b, py + s - 1, s - 2 * b, 1);
    ctx.fillStyle = 'rgba(255,255,255,.22)';
    ctx.beginPath();
    ctx.ellipse(px + s * 0.32, py + s * 0.28, s * 0.14, s * 0.07, -0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  outline(1.5, mix(color, 0, 0.45));
}

function render(now: number): void {
  const dpr = devicePixelRatio || 1;
  const cw = ui.canvas.clientWidth;
  const ch = ui.canvas.clientHeight;
  if (ui.canvas.width !== Math.round(cw * dpr) || ui.canvas.height !== Math.round(ch * dpr)) {
    ui.canvas.width = Math.round(cw * dpr);
    ui.canvas.height = Math.round(ch * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const bg = ctx.createLinearGradient(0, 0, 0, ch);
  bg.addColorStop(0, '#0d0a24');
  bg.addColorStop(1, '#070517');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cw, ch);

  // The board takes the full height; a column of cards (next piece, rows, speed) sits to its right.
  const pad = 10;
  const gap = 10;
  const s = Math.max(6, Math.floor(Math.min((ch - pad * 2) / H, (cw - pad * 2 - gap) / (W + 3.2))));
  const side = Math.round(s * 3.2);
  const bw = s * W;
  const bh = s * H;
  const shake = Math.max(0, 1 - (now - shakeAt) / 140) * 3;
  const ox = Math.round((cw - bw - gap - side) / 2);
  const oy = Math.round((ch - bh) / 2 + shake);

  ctx.strokeStyle = 'rgba(62,240,255,.07)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= W; x++) {
    ctx.moveTo(ox + x * s + 0.5, oy);
    ctx.lineTo(ox + x * s + 0.5, oy + bh);
  }
  for (let y = 0; y <= H; y++) {
    ctx.moveTo(ox, oy + y * s + 0.5);
    ctx.lineTo(ox + bw, oy + y * s + 0.5);
  }
  ctx.stroke();
  ctx.shadowColor = '#3ef0ff';
  ctx.shadowBlur = 18;
  ctx.strokeStyle = '#3ef0ff';
  ctx.lineWidth = 2;
  ctx.strokeRect(ox - 2, oy - 2, bw + 4, bh + 4);
  ctx.shadowBlur = 0;

  const r = run;
  if (!r) return;
  const pieces = new Map<number, { k: number; cells: [number, number][] }>();
  for (let i = 0; i < W * H; i++) {
    if (!r.cells[i]) continue;
    const id = r.ids[i];
    if (!pieces.has(id)) pieces.set(id, { k: r.cells[i] - 1, cells: [] });
    pieces.get(id)!.cells.push([i % W, Math.floor(i / W)]);
  }
  for (const p of pieces.values()) drawPiece(p.cells, r.dead ? mix(COLORS[p.k], 30, 0.55) : COLORS[p.k], s, ox, oy);

  flashes = flashes.filter((f) => now - f.at < 260);
  for (const f of flashes) {
    ctx.fillStyle = `rgba(255,255,255,${0.7 * (1 - (now - f.at) / 260)})`;
    ctx.fillRect(ox, oy + f.y * s, bw, s);
  }

  if (!r.dead) {
    const visible = (cells: [number, number][]) => cells.filter(([, y]) => y >= 0);
    if (r.diff !== 'hard') drawPiece(visible(pieceCells(dropped(r))), COLORS[r.cur.k], s, ox, oy, true);
    drawPiece(visible(pieceCells(r.cur)), COLORS[r.cur.k], s, ox, oy);
  }

  const sx = ox + bw + gap;
  const fs = Math.max(10, Math.round(s * 0.42));
  const big = Math.round(s * 1.05);
  const font = (w: number, px: number) => `${w} ${px}px 'Be Vietnam Pro', 'Segoe UI', sans-serif`;
  const card = (y: number, h: number, label: string) => {
    ctx.fillStyle = 'rgba(22,18,54,.85)';
    ctx.strokeStyle = '#2d2767';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(sx, y, side, h, 10);
    ctx.fill();
    ctx.stroke();
    ctx.font = font(700, fs);
    ctx.fillStyle = '#8d86c4';
    ctx.textAlign = 'center';
    ctx.fillText(label.toUpperCase(), sx + side / 2, y + fs + 6);
  };
  const value = (y: number, text: string, color: string) => {
    ctx.font = font(800, Math.min(big, Math.floor((side - 12) / (text.length * 0.62))));
    ctx.fillStyle = color;
    ctx.fillText(text, sx + side / 2, y + fs + 8 + big);
  };
  card(oy, s * 3.4, t('stack.next'));
  const ns = Math.floor(side / 4.2);
  const [nw, nh] = SHAPES[r.next][0].reduce(([w, h], [x, y]) => [Math.max(w, x + 1), Math.max(h, y + 1)], [0, 0]);
  drawPiece(SHAPES[r.next][0], COLORS[r.next], ns, sx + (side - ns * nw) / 2, oy + fs + 14 + (ns * 2 - ns * nh) / 2);
  const y2 = oy + s * 3.4 + gap;
  card(y2, s * 2.6, t('stack.points'));
  value(y2, `${r.points}/${r.goal}`, '#ffe23d');
  const y3 = y2 + s * 2.6 + gap;
  card(y3, s * 2.6, t('stack.speed'));
  value(y3, String(SPEED[r.diff]), '#3ef0ff');
  ctx.textAlign = 'left';
}

function frame(now: number): void {
  repeat(now);
  update(now);
  if (run) {
    ui.timer.textContent = formatTime(started ? (run.dead ? run.deadTick : run.doneAt >= 0 ? run.doneAt : run.tick) * TICK_MS : 0);
  }
  render(now);
  requestAnimationFrame(frame);
}

followLang();
if (watching) document.querySelector('footer.dock')?.setAttribute('hidden', '');
onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.diff, m.seed, m.goal);
  else if (m.type === 'arena:start') start(m.elapsed);
  else if (m.type === 'arena:stop') stop();
  else if (m.type === 'arena:feed' && watching && m.from <= inputs.length) {
    inputs.splice(Math.max(m.from, applied), Infinity, ...m.moves.slice(Math.max(0, applied - m.from)));
    feedTick = m.tick;
  }
});
requestAnimationFrame(frame);
// The listener is registered above, so the arena may now send the seed.
sendToHost({ type: 'arena:ready' });

if (debug) {
  Object.assign(window, {
    __stack: {
      get run() {
        return run;
      },
      get started() {
        return started;
      },
      /** Let the autopilot play for `ms` from now (Infinity: for good). */
      auto(ms = Infinity) {
        autoUntil = run ? run.tick + Math.floor(ms / TICK_MS) : 0;
      },
      press,
    },
  });
}
