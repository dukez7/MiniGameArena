// Neon Runner page: embed-only controller and Canvas 2D renderer around the shared simulation.
import type { DiffKey } from '../liquid/core/types.ts';
import { onHostMessage, sendToHost } from '../shared/embed.ts';
import {
  applyInput, autopilot, createRun, DRONE, DUCK, JUMP, PLAYER_W, PLAYER_X, playerH, RELEASE, STAND, step, TICK_MS, VIEW_H, VIEW_W,
  type Input, type Run,
} from './core/sim.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const debug = new URLSearchParams(location.search).has('debug');
const ui = {
  canvas: $<HTMLCanvasElement>('stage'),
  gate: $('gate'),
  timer: $('timer'),
  score: $('score'),
  jump: $<HTMLButtonElement>('btnJump'),
  duck: $<HTMLButtonElement>('btnDuck'),
};
const ctx = ui.canvas.getContext('2d')!;

let run: Run | null = null;
let inputs: Input[] = [];
let startedAt = 0;
let started = false;
/** Time is up (the arena said stop): freeze, the runner survived. */
let stopped = false;
let sent = 0;
let lastSendAt = 0;
/** Debug only: the autopilot plays until this tick (bots and e2e). */
let autoUntil = -1;
let autoQueue: Input[] = [];

function formatTime(ms: number): string {
  const tenths = Math.floor(ms / 100);
  const m = Math.floor(tenths / 600);
  const s = Math.floor(tenths / 10) % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}

function load(diff: DiffKey, seed: number): void {
  run = createRun(diff, seed);
  inputs = [];
  sent = 0;
  started = false;
  stopped = false;
  autoQueue = [];
  fx.length = 0;
  ui.gate.hidden = false;
}

function start(): void {
  if (!run || started) return;
  started = true;
  startedAt = performance.now();
  ui.gate.hidden = true;
}

function stop(): void {
  stopped = true;
  flush(true);
}

/** Records and applies one input at the current tick; ignores repeats that change nothing. */
function press(action: number): void {
  if (!run || !started || stopped || run.dead) return;
  if (action === JUMP && run.jumpHeld) return;
  if (action === RELEASE && !run.jumpHeld) return;
  if (action === DUCK && run.ducking) return;
  if (action === STAND && !run.ducking) return;
  inputs.push([run.tick, action]);
  applyInput(run, action);
}

/** Sends the input log to the arena (every half second, and at once on a fall or stop). */
function flush(force = false): void {
  const now = performance.now();
  if (!force && (inputs.length === sent || now - lastSendAt < 500)) return;
  sent = inputs.length;
  lastSendAt = now;
  sendToHost({ type: 'arena:progress', moves: inputs });
}

/** The arena shows the "fell" card with the rank; here only the crash effect. */
function fell(): void {
  sendToHost({ type: 'arena:finish', moves: inputs });
  sent = inputs.length;
  shake = 14;
  flash = 1;
  burst(PLAYER_X, run!.y + playerH(run!) / 2, ['#3ef0ff', '#ff4fd8', '#ffe23d'], 46, 7);
}

function update(now: number): void {
  if (!run || !started || stopped || run.dead) return;
  const target = Math.floor((now - startedAt) / TICK_MS);
  while (run.tick < target && !run.dead) {
    if (run.tick < autoUntil) {
      if (!autoQueue.length) autoQueue = autopilot(run);
      while (autoQueue.length && autoQueue[0][0] <= run.tick) press(autoQueue.shift()![1]);
    } else if (autoUntil >= 0 && run.jumpHeld) press(RELEASE);
    const score = run.score;
    step(run);
    if (run.score > score) burst(PLAYER_X + 10, run.y + 30, ['#ffe23d', '#fff4a8'], 14, 3);
  }
  if (run.dead) fell();
  else flush();
}

// ---------------------------------------------------------------- input
const KEYS_JUMP = new Set(['Space', 'ArrowUp', 'KeyW']);
const KEYS_DUCK = new Set(['ControlLeft', 'ControlRight', 'ArrowDown', 'KeyS']);
window.addEventListener('keydown', (e) => {
  if (KEYS_JUMP.has(e.code)) press(JUMP);
  else if (KEYS_DUCK.has(e.code)) press(DUCK);
  else return;
  e.preventDefault();
});
window.addEventListener('keyup', (e) => {
  if (KEYS_JUMP.has(e.code)) press(RELEASE);
  else if (KEYS_DUCK.has(e.code)) press(STAND);
});

// Touch the board: tap/hold to jump, swipe down to duck while the finger stays down.
let touchY: number | null = null;
ui.canvas.addEventListener('pointerdown', (e) => {
  touchY = e.clientY;
  ui.canvas.setPointerCapture(e.pointerId);
  press(JUMP);
});
ui.canvas.addEventListener('pointermove', (e) => {
  if (touchY !== null && e.clientY - touchY > 30) {
    press(RELEASE);
    press(DUCK);
  }
});
const lift = () => {
  touchY = null;
  press(RELEASE);
  press(STAND);
};
ui.canvas.addEventListener('pointerup', lift);
ui.canvas.addEventListener('pointercancel', lift);

const hold = (btn: HTMLButtonElement, down: number, up: number) => {
  btn.addEventListener('pointerdown', (e) => {
    btn.setPointerCapture(e.pointerId);
    btn.classList.add('on');
    press(down);
  });
  const release = () => {
    btn.classList.remove('on');
    press(up);
  };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
};
hold(ui.jump, JUMP, RELEASE);
hold(ui.duck, DUCK, STAND);

// ---------------------------------------------------------------- rendering
interface Particle { x: number; y: number; vx: number; vy: number; life: number; color: string; }
const fx: Particle[] = [];
let shake = 0;
let flash = 0;

function burst(x: number, y: number, colors: string[], n: number, speed: number): void {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = speed * (0.4 + Math.random());
    fx.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v + speed * 0.5, life: 1, color: colors[i % colors.length] });
  }
}

const STARS = Array.from({ length: 70 }, (_, i) => ({ x: (i * 197.3) % 1, y: ((i * 73.7) % 1) * 0.75, r: 0.6 + ((i * 31) % 10) / 10 }));
const peak = (i: number, seed: number) => 0.35 + 0.65 * Math.abs(Math.sin(i * 12.9898 + seed * 78.233));

let cw = 0;
let ch = 0;
let dpr = 1;
function resize(): void {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  cw = ui.canvas.clientWidth;
  ch = ui.canvas.clientHeight;
  ui.canvas.width = Math.round(cw * dpr);
  ui.canvas.height = Math.round(ch * dpr);
}
new ResizeObserver(resize).observe(ui.canvas);
resize();

function render(now: number): void {
  const r = run;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // World units → pixels: the whole 900-unit view stays visible; the ground sits a bit below centre.
  const s = Math.min(cw / VIEW_W, ch / VIEW_H);
  const ox = (cw - VIEW_W * s) / 2;
  const groundY = Math.round(ch * 0.5 + VIEW_H * s * 0.28);
  const dist = r?.dist ?? 0;
  const sx = (wx: number) => ox + (wx - dist) * s;
  const sy = (wy: number) => groundY - wy * s;

  ctx.save();
  if (shake > 0.2) {
    ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    shake *= 0.88;
  }

  // Sky
  const sky = ctx.createLinearGradient(0, 0, 0, groundY);
  sky.addColorStop(0, '#0b0820');
  sky.addColorStop(0.6, '#2a0f4f');
  sky.addColorStop(1, '#6a1b6e');
  ctx.fillStyle = sky;
  ctx.fillRect(-20, -20, cw + 40, groundY + 20);
  for (const st of STARS) {
    const x = (((st.x * cw - dist * 0.03) % cw) + cw) % cw;
    ctx.globalAlpha = 0.35 + 0.35 * Math.abs(Math.sin(now / 900 + st.x * 40));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, st.y * groundY, st.r, st.r);
  }
  ctx.globalAlpha = 1;

  // Striped synthwave sun
  const sunR = Math.min(110 * s, groundY * 0.42);
  const sunX = cw * 0.7;
  const sunY = groundY - sunR * 0.35;
  ctx.save();
  ctx.beginPath();
  ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
  ctx.clip();
  const sun = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
  sun.addColorStop(0, '#ffe23d');
  sun.addColorStop(0.55, '#ff7a3d');
  sun.addColorStop(1, '#ff2d95');
  ctx.fillStyle = sun;
  ctx.fillRect(sunX - sunR, sunY - sunR, sunR * 2, sunR * 2);
  ctx.fillStyle = '#3a1260';
  for (let i = 0; i < 6; i++) {
    const y = sunY + sunR * (0.05 + i * 0.17);
    ctx.fillRect(sunX - sunR, y, sunR * 2, 2 + i * 1.6);
  }
  ctx.restore();

  // Two parallax mountain ridges
  for (const [k, par, fill, stroke] of [[0, 0.06, '#1d0b3d', '#a142ff'], [1, 0.14, '#140830', '#ff4fd8']] as const) {
    const step = 120 * s;
    const off = (dist * par * s) % step;
    const first = Math.floor((dist * par * s) / step);
    ctx.beginPath();
    ctx.moveTo(-step, groundY);
    for (let i = -1; i <= Math.ceil(cw / step) + 1; i++) {
      const h = peak(first + i, k + 1) * (k ? 70 : 110) * s;
      ctx.lineTo(i * step - off, groundY - h);
      ctx.lineTo(i * step - off + step / 2, groundY - h * 0.45);
    }
    ctx.lineTo(cw + step, groundY);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Floor with a moving perspective grid
  const floor = ctx.createLinearGradient(0, groundY, 0, ch);
  floor.addColorStop(0, '#1a0838');
  floor.addColorStop(1, '#070517');
  ctx.fillStyle = floor;
  ctx.fillRect(-20, groundY, cw + 40, ch - groundY + 20);
  ctx.strokeStyle = 'rgba(255, 79, 216, 0.35)';
  ctx.lineWidth = 1;
  const depth = ch - groundY;
  const phase = (dist / 90) % 1;
  for (let j = 0; j < 9; j++) {
    const t = (j + phase) / 9;
    const y = groundY + depth * t * t;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(cw, y);
    ctx.stroke();
  }
  const vx = cw / 2;
  const lane = 70 * s;
  const shift = (dist * s) % lane;
  for (let i = -14; i <= 14; i++) {
    const bx = vx + (i * lane - shift) * 5;
    ctx.beginPath();
    ctx.moveTo(vx + (i * lane - shift) * 0.6, groundY);
    ctx.lineTo(bx, ch);
    ctx.stroke();
  }
  ctx.shadowColor = '#3ef0ff';
  ctx.shadowBlur = 12;
  ctx.strokeStyle = '#3ef0ff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, groundY);
  ctx.lineTo(cw, groundY);
  ctx.stroke();

  if (r) {
    // Energy orbs
    for (const o of r.orbs) {
      if (o.taken) continue;
      const x = sx(o.x);
      if (x < -30 || x > cw + 30) continue;
      const pulse = 1 + 0.15 * Math.sin(now / 160 + o.x);
      ctx.shadowColor = '#ffe23d';
      ctx.shadowBlur = 18;
      ctx.fillStyle = '#ffe23d';
      ctx.beginPath();
      ctx.arc(x, sy(o.y), 8 * s * pulse, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#fff8d0';
      ctx.beginPath();
      ctx.arc(x - 2 * s, sy(o.y) - 2 * s, 3 * s, 0, Math.PI * 2);
      ctx.fill();
    }

    // Obstacles: magenta energy pylons and cyan drones
    for (const o of r.obstacles) {
      const x = sx(o.x);
      if (x > cw + 50 || x + o.w * s < -50) continue;
      const top = sy(o.y + o.h);
      const w = o.w * s;
      const h = o.h * s;
      if (o.kind === DRONE) {
        ctx.shadowColor = '#3ef0ff';
        ctx.shadowBlur = 16;
        ctx.fillStyle = '#123a5c';
        ctx.strokeStyle = '#3ef0ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x, top + h * 0.25, w, h * 0.6, 6 * s);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x - 4 * s, top + 2);
        ctx.lineTo(x + w + 4 * s, top + 2);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.fillStyle = Math.floor(now / 250) % 2 ? '#ff2d55' : '#ffffff';
        ctx.beginPath();
        ctx.arc(x + w / 2, top + h * 0.55, 3 * s, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const g = ctx.createLinearGradient(x, 0, x + w, 0);
        g.addColorStop(0, '#9b1f8a');
        g.addColorStop(0.5, '#ff4fd8');
        g.addColorStop(1, '#9b1f8a');
        ctx.shadowColor = '#ff4fd8';
        ctx.shadowBlur = 18;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(x, top, w, h, [4 * s, 4 * s, 0, 0]);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ffd6f6';
        ctx.fillRect(x + 2, top + 2, w - 4, 3 * s);
      }
    }
    ctx.shadowBlur = 0;

    // The runner: a neon bot with a visor; legs cycle while it runs
    if (!r.dead || Math.floor(now / 120) % 2) {
      const ph = playerH(r) * s;
      const pw = PLAYER_W * s;
      const px = sx(r.dist + PLAYER_X) - pw / 2;
      const py = sy(r.y) - ph;
      ctx.globalAlpha = r.dead ? 0.4 : 1;
      ctx.fillStyle = 'rgba(62, 240, 255, 0.18)';
      for (let k = 1; k <= 3; k++) ctx.fillRect(px - k * 9 * s, py + 6 * s, pw * 0.7, ph - 12 * s);
      const body = ctx.createLinearGradient(px, py, px, py + ph);
      body.addColorStop(0, '#3ef0ff');
      body.addColorStop(1, '#8a5cff');
      ctx.shadowColor = '#3ef0ff';
      ctx.shadowBlur = 16;
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.roundRect(px, py, pw, ph - 6 * s, 8 * s);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#0b0820';
      ctx.beginPath();
      ctx.roundRect(px + pw * 0.35, py + 6 * s, pw * 0.58, 10 * s, 4 * s);
      ctx.fill();
      ctx.fillStyle = '#ff4fd8';
      ctx.fillRect(px + pw * 0.45, py + 9 * s, pw * 0.4, 3 * s);
      const stride = r.y === 0 && !r.dead ? Math.floor(r.tick / 6) % 2 : 0;
      ctx.fillStyle = '#8a5cff';
      ctx.fillRect(px + pw * 0.18, py + ph - 7 * s, pw * 0.22, (stride ? 7 : 4) * s);
      ctx.fillRect(px + pw * 0.6, py + ph - 7 * s, pw * 0.22, (stride ? 4 : 7) * s);
      ctx.globalAlpha = 1;
    }

    // Particles
    for (let i = fx.length - 1; i >= 0; i--) {
      const p = fx[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy -= 0.25;
      p.life -= 0.025;
      if (p.life <= 0) {
        fx.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life;
      ctx.fillStyle = p.color;
      ctx.fillRect(sx(r.dist + p.x) - 2, sy(p.y) - 2, 4, 4);
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  if (flash > 0.02) {
    ctx.fillStyle = `rgba(255, 79, 216, ${flash * 0.35})`;
    ctx.fillRect(0, 0, cw, ch);
    flash *= 0.9;
  }
}

function frame(now: number): void {
  update(now);
  if (run) {
    const ms = started ? (run.dead ? run.deadTick : run.tick) * TICK_MS : 0;
    ui.timer.textContent = formatTime(ms);
    ui.score.textContent = String(run.score);
  }
  render(now);
  requestAnimationFrame(frame);
}

onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.diff, m.seed);
  else if (m.type === 'arena:start') start();
  else stop();
});
requestAnimationFrame(frame);
// The listener is registered above, so the arena may now send the seed.
sendToHost({ type: 'arena:ready' });

if (debug) {
  Object.assign(window, {
    __runner: {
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
