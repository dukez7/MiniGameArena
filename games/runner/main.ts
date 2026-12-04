// Neon Runner page: embed-only controller and Canvas 2D renderer around the shared simulation.
import type { DiffKey } from '../liquid/core/types.ts';
import { onHostMessage, sendToHost } from '../shared/embed.ts';
import {
  applySession, autopilot, createSession, ORB_BONUS, runProgress, DRONE, DUCK, JUMP, PLAYER_W, PLAYER_X, playerH, RELEASE, RESTART, sessionOver, STAND,
  stepSession, TICK_MS, VIEW_H, VIEW_W, type Input, type Run, type Session,
} from './core/sim.ts';
import { sfx } from './sfx.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const debug = new URLSearchParams(location.search).has('debug');
const ui = {
  canvas: $<HTMLCanvasElement>('stage'),
  gate: $('gate'),
  timer: $('timer'),
  score: $('score'),
  jump: $<HTMLButtonElement>('btnJump'),
  duck: $<HTMLButtonElement>('btnDuck'),
  goalFact: $('goalFact'),
  scoreFact: $('scoreFact'),
  goal: $('goal'),
  restartBox: $('restartBox'),
  restart: $<HTMLButtonElement>('btnRestart'),
};
const ctx = ui.canvas.getContext('2d')!;

let ses: Session | null = null;
/** The current run of the session (a new one after each restart). */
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

function load(diff: DiffKey, seed: number, goal: number, limit: number): void {
  ses = createSession(diff, seed, goal, limit);
  run = ses.run;
  ui.goalFact.hidden = !goal;
  // Orbs only break ties in the one-life final.
  ui.scoreFact.hidden = !!goal;
  ui.restartBox.hidden = true;
  inputs = [];
  sent = 0;
  started = false;
  stopped = false;
  autoQueue = [];
  fx.length = 0;
  popups.length = 0;
  trail.length = 0;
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

/** Records and applies one input at the current tick; ignores repeats that change nothing. */
function press(action: number): void {
  if (!ses || !run || !started || stopped || sessionOver(ses)) return;
  if (action === RESTART ? !ses.goal || !run.dead : run.dead) return;
  if (action === JUMP && run.jumpHeld) return;
  if (action === RELEASE && !run.jumpHeld) return;
  if (action === DUCK && run.ducking) return;
  if (action === STAND && !run.ducking) return;
  inputs.push([ses.tick, action]);
  applySession(ses, action);
  if (action === RESTART) {
    run = ses.run;
    autoQueue = [];
    fx.length = 0;
    ui.restartBox.hidden = true;
  }
}

/** Sends the input log to the arena (every half second, and at once on a fall or stop). */
function flush(force = false): void {
  const now = performance.now();
  if (!force && (inputs.length === sent || now - lastSendAt < 500)) return;
  sent = inputs.length;
  lastSendAt = now;
  sendToHost({ type: 'arena:progress', moves: inputs });
}

/** Crash effect; with a goal the runner may go again, so the restart button shows and the log goes out now. */
function crash(): void {
  shake = 14;
  flash = 1;
  sfx.crash();
  burst(PLAYER_X, run!.y + playerH(run!) / 2, ['#3ef0ff', '#ff4fd8', '#ffe23d'], 46, 7);
  if (ses!.goal) {
    ui.restartBox.hidden = false;
    flush(true);
  }
}

/** The session is over (goal reached, or the single life lost): the arena shows the card with the rank. */
function over(): void {
  sendToHost({ type: 'arena:finish', moves: inputs });
  sent = inputs.length;
  if (ses!.doneAt < 0) return;
  sfx.goal();
  burst(PLAYER_X, run!.y + 30, ['#3ef0ff', '#ffe23d', '#8affc1'], 60, 8);
}

function update(now: number): void {
  if (!ses || !run || !started || stopped || sessionOver(ses)) return;
  const target = Math.floor((now - startedAt) / TICK_MS);
  while (ses.tick < target && !sessionOver(ses)) {
    if (ses.tick < autoUntil) {
      if (run.dead) press(RESTART);
      if (!autoQueue.length) autoQueue = autopilot(run);
      while (autoQueue.length && autoQueue[0][0] <= run.tick) press(autoQueue.shift()![1]);
    } else if (autoUntil >= 0 && run.jumpHeld) press(RELEASE);
    const [wasDead, score, wasUp] = [run.dead, run.score, run.y > 0];
    stepSession(ses);
    if (run.score > score) {
      sfx.orb();
      burst(PLAYER_X + 10, run.y + 30, ['#ffe23d', '#fff4a8'], 14, 3);
      popups.push({ x: PLAYER_X + 10, y: run.y + 64, life: 1, text: ses.goal ? `+${ORB_BONUS / 60}s` : '+1' });
    }
    if (!wasDead && run.dead) crash();
    else if (!run.dead) {
      // Dust: a puff on take-off and landing, a light trail while running.
      const up = run.y > 0;
      if (up && !wasUp) {
        dust(7, 2);
        sfx.jump();
      }
      else if (!up && wasUp) {
        dust(12, 3);
        land = 1;
      } else if (!up && run.tick % 4 === 0) dust(1, 1);
    }
  }
  if (sessionOver(ses)) over();
  else flush();
}

// ---------------------------------------------------------------- input
const KEYS_JUMP = new Set(['Space', 'ArrowUp', 'KeyW']);
const KEYS_DUCK = new Set(['ControlLeft', 'ControlRight', 'ArrowDown', 'KeyS']);
const KEYS_RESTART = new Set(['KeyR', 'Enter', 'NumpadEnter']);
window.addEventListener('keydown', (e) => {
  if (KEYS_RESTART.has(e.code)) press(RESTART);
  else if (KEYS_JUMP.has(e.code)) press(JUMP);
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
ui.restart.addEventListener('click', () => press(RESTART));

// ---------------------------------------------------------------- rendering
interface Particle { x: number; y: number; vx: number; vy: number; life: number; color: string; size?: number; }
const fx: Particle[] = [];
/** Floating "+1" over collected orbs (x relative to the player like particles). */
const popups: { x: number; y: number; life: number; text: string }[] = [];
/** Recent heights of the runner, newest last, for the afterimage trail. */
const trail: number[] = [];
let shake = 0;
let flash = 0;
/** Landing squash, 1 right after touching down. */
let land = 0;

/** Ground dust at the runner's feet, left behind as the world scrolls. */
function dust(n: number, power: number): void {
  for (let i = 0; i < n; i++) {
    fx.push({
      x: PLAYER_X - 10 + Math.random() * 10,
      y: 2,
      vx: -run!.speed * (0.5 + Math.random() * 0.5) - Math.random() * power,
      vy: 0.6 + Math.random() * power,
      life: 0.7,
      color: i % 2 ? '#c9a8ff' : '#ff9be8',
      size: 2 + Math.random() * 2,
    });
  }
}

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
  // World units → pixels: the whole 900-unit view stays visible; the ground sits low, under the jump arc.
  const s = Math.min(cw / VIEW_W, ch / VIEW_H);
  const ox = (cw - VIEW_W * s) / 2;
  const groundY = Math.round(Math.min(ch - 40 * s, Math.max(260 * s, ch * 0.68)));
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
  // Speed streaks, stronger as the run speeds up.
  if (r && !r.dead) {
    const k = Math.min(1, Math.max(0, (r.speed - r.tune.speed0) / (r.tune.maxSpeed - r.tune.speed0)));
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    for (let i = 0; i < 12; i++) {
      const y = ((i * 0.618) % 1) * groundY * 0.85;
      const len = (40 + (i % 4) * 30) * s;
      const x = cw - ((now * (0.5 + (i % 3) * 0.3) * (0.6 + k) + i * 211) % (cw + len * 2)) + len;
      ctx.globalAlpha = 0.04 + 0.18 * k;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + len, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Striped synthwave sun
  const sunR = Math.min(110 * s, groundY * 0.42);
  const sunX = cw * 0.7;
  const sunY = groundY - sunR * 0.35;
  const halo = ctx.createRadialGradient(sunX, sunY, sunR * 0.6, sunX, sunY, sunR * (1.9 + 0.08 * Math.sin(now / 700)));
  halo.addColorStop(0, 'rgba(255, 122, 61, 0.35)');
  halo.addColorStop(1, 'rgba(255, 45, 149, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(sunX - sunR * 2.1, sunY - sunR * 2.1, sunR * 4.2, sunR * 4.2);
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
  for (const [k, par, fill, stroke] of [[0, 0.06, '#1a0a36', '#7d3acc'], [1, 0.14, '#12072b', '#b03a9e']] as const) {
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
    ctx.globalAlpha = 0.4;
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
  ctx.shadowBlur = 12 + 6 * Math.sin(now / 400);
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

    const ellipse = (x: number, y: number, rx: number, ry: number) => {
      ctx.beginPath();
      ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), 0, 0, Math.PI * 2);
      ctx.fill();
    };
    // Obstacles: warm hazard pylons that stand out from the purple sky, and cyan drones.
    for (const o of r.obstacles) {
      const x = sx(o.x);
      if (x > cw + 50 || x + o.w * s < -50) continue;
      const top = sy(o.y + o.h);
      const w = o.w * s;
      const h = o.h * s;
      // A shadow on the floor shows where every obstacle stands.
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ellipse(x + w / 2, sy(0) + 3 * s, w * 0.6, 4 * s);
      if (o.kind === DRONE) {
        const spin = Math.abs(Math.sin(now / 35 + o.x));
        ctx.strokeStyle = 'rgba(200, 255, 255, 0.85)';
        ctx.lineWidth = 2;
        for (const rx of [x + w * 0.2, x + w * 0.8]) {
          ctx.beginPath();
          ctx.moveTo(rx, top + h * 0.32);
          ctx.lineTo(rx, top + 3 * s);
          ctx.moveTo(rx - 10 * s * spin, top + 3 * s);
          ctx.lineTo(rx + 10 * s * spin, top + 3 * s);
          ctx.stroke();
        }
        ctx.shadowColor = '#3ef0ff';
        ctx.shadowBlur = 14;
        ctx.fillStyle = '#0d2a40';
        ctx.beginPath();
        ctx.roundRect(x, top + h * 0.3, w, h * 0.6, 8 * s);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#7ff8ff';
        ctx.stroke();
        ctx.fillStyle = Math.floor(now / 250) % 2 ? '#ff2d55' : '#ffe23d';
        ctx.shadowColor = ctx.fillStyle;
        ctx.shadowBlur = 10;
        ellipse(x + w / 2, top + h * 0.6, 4 * s, 4 * s);
        ctx.shadowBlur = 0;
      } else {
        const g = ctx.createLinearGradient(0, top, 0, top + h);
        g.addColorStop(0, '#ffc23d');
        g.addColorStop(0.5, '#ff7a1a');
        g.addColorStop(1, '#ff2d55');
        ctx.shadowColor = '#ff7a1a';
        ctx.shadowBlur = 18;
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(x, top, w, h, [5 * s, 5 * s, 1, 1]);
        ctx.fill();
        ctx.shadowBlur = 0;
        // Dark diagonal hazard stripes inside the pylon.
        ctx.save();
        ctx.clip();
        ctx.fillStyle = 'rgba(25, 6, 30, 0.42)';
        const band = 7 * s;
        for (let yy = top - w; yy < top + h + w; yy += band * 2) {
          ctx.beginPath();
          ctx.moveTo(x, yy);
          ctx.lineTo(x + w, yy - w * 0.6);
          ctx.lineTo(x + w, yy - w * 0.6 + band);
          ctx.lineTo(x, yy + band);
          ctx.fill();
        }
        ctx.restore();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#fff1c2';
        ctx.beginPath();
        ctx.roundRect(x, top, w, h, [5 * s, 5 * s, 1, 1]);
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.shadowColor = '#ffffff';
        ctx.shadowBlur = 10;
        ctx.fillRect(x + 3, top + 2, w - 6, 3 * s);
        ctx.shadowBlur = 0;
      }
    }

    // The runner: a bright bot with a dark outline so it reads on any background; legs cycle while it runs.
    if (!r.dead || Math.floor(now / 120) % 2) {
      // Squash on landing, stretch while rising; the feet stay put.
      land *= 0.86;
      const stretch = r.vy > 2 ? 0.1 : 0;
      const ph = playerH(r) * s * (1 - 0.2 * land + stretch);
      const pw = PLAYER_W * s * (1 + 0.16 * land - stretch * 0.6);
      const cx = sx(r.dist + PLAYER_X);
      const px = cx - pw / 2;
      const py = sy(r.y) - ph;
      if (!r.dead) {
        trail.push(r.y);
        if (trail.length > 10) trail.shift();
      }
      // Shadow shrinks as the runner rises: it tells the height of the jump at a glance.
      const lift = Math.max(0.25, 1 - r.y / 150);
      ctx.fillStyle = `rgba(0, 0, 0, ${0.5 * lift})`;
      ellipse(cx, sy(0) + 3 * s, pw * 0.65 * lift, 4.5 * s * lift);
      ctx.globalAlpha = r.dead ? 0.4 : 1;
      // Afterimages follow the path the runner took, fading out behind it.
      for (let k = 1; k <= 4; k++) {
        const ty = trail[trail.length - 1 - k * 2] ?? r.y;
        ctx.fillStyle = `rgba(${k % 2 ? '62, 240, 255' : '255, 79, 216'}, ${0.22 - k * 0.045})`;
        ctx.beginPath();
        ctx.roundRect(px - k * 10 * s, sy(ty) - ph + 4 * s, pw * 0.8, ph - 8 * s, 6 * s);
        ctx.fill();
      }
      const stride = r.y === 0 && !r.dead ? Math.floor(r.tick / 6) % 2 : 0;
      ctx.fillStyle = '#0b0820';
      ctx.fillRect(px + pw * 0.16, py + ph - 8 * s, pw * 0.26, (stride ? 8 : 5) * s);
      ctx.fillRect(px + pw * 0.58, py + ph - 8 * s, pw * 0.26, (stride ? 5 : 8) * s);
      // Antenna with a glowing tip.
      ctx.strokeStyle = '#0b0820';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(px + pw * 0.32, py + 2 * s);
      ctx.lineTo(px + pw * 0.2, py - 8 * s);
      ctx.stroke();
      ctx.fillStyle = '#ffe23d';
      ctx.shadowColor = '#ffe23d';
      ctx.shadowBlur = 10;
      ellipse(px + pw * 0.2, py - 9 * s, 3.2 * s, 3.2 * s);
      const body = ctx.createLinearGradient(px, py, px, py + ph);
      body.addColorStop(0, '#f2feff');
      body.addColorStop(0.45, '#5ff4ff');
      body.addColorStop(1, '#7a6bff');
      ctx.shadowColor = '#3ef0ff';
      ctx.shadowBlur = 20;
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.roundRect(px, py, pw, ph - 6 * s, 9 * s);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#0b0820';
      ctx.stroke();
      ctx.fillStyle = '#0b0820';
      ctx.beginPath();
      ctx.roundRect(px + pw * 0.3, py + 6 * s, pw * 0.64, 11 * s, 5 * s);
      ctx.fill();
      ctx.fillStyle = '#ff4fd8';
      ctx.shadowColor = '#ff4fd8';
      ctx.shadowBlur = 8;
      ctx.fillRect(px + pw * 0.42, py + 9.5 * s, pw * 0.44, 3.5 * s);
      ctx.shadowBlur = 0;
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
      const size = (p.size ?? 4) * Math.max(1, s);
      ctx.fillRect(sx(r.dist + p.x) - size / 2, sy(p.y) - size / 2, size, size);
    }
    ctx.font = `800 ${Math.round(18 * Math.max(0.8, s))}px 'Be Vietnam Pro', sans-serif`;
    ctx.textAlign = 'center';
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.y += 1.2;
      p.life -= 0.02;
      if (p.life <= 0) {
        popups.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = p.life;
      ctx.fillStyle = '#ffe23d';
      ctx.shadowColor = '#ffe23d';
      ctx.shadowBlur = 10;
      ctx.fillText(p.text, sx(r.dist + p.x), sy(p.y));
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  // Goal rounds: how far this run is toward the finish (the faint mark is the best run so far).
  if (ses?.goal && run) {
    const w = cw - 24;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.fillRect(12, 12, w, 6);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.fillRect(12, 12, (w * ses.best) / ses.goal, 6);
    ctx.fillStyle = '#3ef0ff';
    ctx.fillRect(12, 12, (w * Math.min(runProgress(run), ses.goal)) / ses.goal, 6);
  }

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
    if (ses?.goal) ui.goal.textContent = `${Math.min(100, Math.floor((runProgress(run) / ses.goal) * 100))}%`;
  }
  render(now);
  requestAnimationFrame(frame);
}

onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.diff, m.seed, m.goal, m.limit);
  else if (m.type === 'arena:start') start(m.elapsed);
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
      get session() {
        return ses;
      },
      get started() {
        return started;
      },
      /** Let the autopilot play for `ms` from now (Infinity: for good). */
      auto(ms = Infinity) {
        autoUntil = ses ? ses.tick + Math.floor(ms / TICK_MS) : 0;
      },
      press,
    },
  });
}
