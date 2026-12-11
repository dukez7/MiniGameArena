// Neon Runner page: embed-only controller and Canvas 2D renderer around the shared simulation.
import type { DiffKey } from '../liquid/core/types.ts';
import { isWatched, onHostMessage, sendToHost, WATCH_SKIP_TICKS, WATCHED_SEND_MS, watchMode, watchPace } from '../shared/embed.ts';
import { followLang } from '../shared/i18n.ts';
import {
  advanceSession, applySession, autopilot, BLADE, bladeDir, CEILING, createSession, HUB_Y, WINDMILL, ORB_BONUS, runProgress, DRONE, DUCK, LASER, LASER_HIGH_Y, LASER_LOW_H, LASER_PERIOD, JUMP, PLAYER_W, PLAYER_X, playerH, RELEASE, RESTART, sessionOver, STAND,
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
const watching = watchMode();
/** Spectating: the tick the server has judged the watched player up to, and how many of their inputs are applied. */
let feedTick = 0;
let pace = watchPace();
let applied = 0;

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
  feedTick = 0;
  pace = watchPace();
  applied = 0;
  started = false;
  stopped = false;
  autoQueue = [];
  fx.length = 0;
  popups.length = 0;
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
  if (!ses || !run || !started || stopped || watching || sessionOver(ses)) return;
  if (action === RESTART ? !ses.goal || !run.dead : run.dead) return;
  if (action === JUMP && run.jumpHeld) return;
  if (action === RELEASE && !run.jumpHeld) return;
  if (action === DUCK && run.ducking) return;
  if (action === STAND && !run.ducking) return;
  inputs.push([ses.tick, action]);
  act(action);
}

/** Applies one input to the session; a restart starts a fresh run. */
function act(action: number): void {
  applySession(ses!, action);
  if (action === RESTART) {
    run = ses!.run;
    autoQueue = [];
    fx.length = 0;
    ui.restartBox.hidden = true;
  }
}

/** Sends the input log to the arena (every half second, and at once on a fall or stop). */
function flush(force = false): void {
  const now = performance.now();
  // Watched: report the tick ~10 times a second even without new inputs, so spectators can follow closely.
  const seen = isWatched();
  if (!force && ((inputs.length === sent && !seen) || now - lastSendAt < (seen ? WATCHED_SEND_MS : 500))) return;
  sent = inputs.length;
  lastSendAt = now;
  sendToHost({ type: 'arena:progress', moves: inputs, tick: ses!.tick });
}

/** Crash effect; with a goal the runner may go again, so the restart button shows and the log goes out now. */
function crash(): void {
  shake = 14;
  flash = 1;
  sfx.crash();
  burst(PLAYER_X, run!.y + playerH(run!) / 2, ['#3ef0ff', '#ff4fd8', '#ffe23d'], 46, 7);
  if (ses!.goal && !watching) {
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
  const clock = Math.floor((now - startedAt) / TICK_MS);
  const target = watching ? Math.floor(pace(clock, feedTick)) : clock;
  if (watching && target - ses.tick > WATCH_SKIP_TICKS) {
    applied = advanceSession(ses, inputs, applied, target - 1);
    run = ses.run;
    fx.length = 0;
  }
  while (ses.tick < target && !sessionOver(ses)) {
    if (watching) {
      while (applied < inputs.length && inputs[applied][0] <= ses.tick) act(inputs[applied++][1]);
    } else if (ses.tick < autoUntil) {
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
/** Joint angles from straight down, positive = forward: [hip or shoulder, knee or elbow]; arms relative to the torso. */
type Limb = [number, number];
interface Pose {
  /** Shift of the whole figure (a lying pose stays centred over the hitbox), hip height, torso lean (+ = forward). */
  dx: number;
  hip: number;
  lean: number;
  /** Head turn on the neck (+ = ducks forward). */
  neck: number;
  /** Back then front. */
  legs: [Limb, Limb];
  arms: [Limb, Limb];
  /** Jetpack flame (0..1), full-thrust boost (0..1), floor sparks (0..1). */
  flame: number;
  boost: number;
  sparks: number;
}

const INK = '#0b0820';
const still = { dx: 0, neck: 0, flame: 0, boost: 0, sparks: 0 };
const POSE: Record<'rise' | 'boost' | 'apex' | 'fall' | 'land' | 'slide', Pose> = {
  rise: { ...still, hip: 17, lean: 0.12, legs: [[-0.7, -1.0], [1.55, 0.25]], arms: [[-1.1, -0.5], [1.5, 2.3]], flame: 1 },
  // High jump (jump held while rising): full thrust, arms swept back, legs together.
  boost: { ...still, hip: 17, lean: 0.18, neck: -0.1, legs: [[-0.35, -0.55], [0.1, -0.25]], arms: [[-2.2, -2.4], [-1.9, -2.1]], flame: 1, boost: 1 },
  apex: { ...still, hip: 16, lean: 0.05, legs: [[0.2, -1.2], [1.1, -0.2]], arms: [[-1.7, -1.1], [1.9, 2.5]], flame: 0.55 },
  fall: { ...still, hip: 17, lean: 0.02, legs: [[0.15, -0.15], [0.6, 0.25]], arms: [[-2.1, -1.7], [2.2, 2.7]], flame: 0.3 },
  land: { ...still, hip: 12, lean: 0.35, legs: [[0.7, -0.6], [0.9, -0.4]], arms: [[-0.6, 0.4], [0.6, 1.6]] },
  // Chest pressed to the floor, head ducked all the way, front hand planted ahead, one leg folded under, one out behind.
  slide: { ...still, dx: -22, hip: 9, lean: 1.3, neck: 0.45, legs: [[-1.0, -1.15], [0.5, -1.4]], arms: [[0.1, 0.4], [1.65, 1.75]], sparks: 1 },
};

const mixPose = (p: Pose, q: Pose, t: number): Pose => {
  const n = (a: number, b: number) => a + (b - a) * t;
  const l = (a: Limb, b: Limb): Limb => [n(a[0], b[0]), n(a[1], b[1])];
  return {
    dx: n(p.dx, q.dx), hip: n(p.hip, q.hip), lean: n(p.lean, q.lean), neck: n(p.neck, q.neck),
    legs: [l(p.legs[0], q.legs[0]), l(p.legs[1], q.legs[1])], arms: [l(p.arms[0], q.arms[0]), l(p.arms[1], q.arms[1])],
    flame: n(p.flame, q.flame), boost: n(p.boost, q.boost), sparks: n(p.sparks, q.sparks),
  };
};

/** A run stride from the distance covered (so it keeps up with the ground); the swinging knee folds high. */
function runPose(dist: number): Pose {
  const c = dist / 22;
  const leg = (q: number): Limb => {
    const thigh = 0.6 * Math.sin(q) + 0.12;
    return [thigh, thigh - 0.25 - 1.35 * Math.max(0, Math.cos(q))];
  };
  const arm = (q: number): Limb => [-0.75 * Math.sin(q) + 0.1, -0.75 * Math.sin(q) + 1.55];
  return { ...still, hip: 15 + 1.8 * Math.abs(Math.sin(c)), lean: 0.24, legs: [leg(c + Math.PI), leg(c)], arms: [arm(c), arm(c + Math.PI)] };
}

/** The pose for the run's state: sliding, airborne (rise → apex → fall by vertical speed, boost while held), landing, running. */
function poseOf(r: Run, land: number): Pose {
  const air = r.y > 0 || r.vy > 0;
  if (r.ducking) return air ? mixPose(POSE.fall, POSE.slide, 0.5) : POSE.slide;
  if (air) {
    if (r.jumpHeld && r.vy > 0) return POSE.boost;
    const k = Math.max(0, Math.min(1, (6 - r.vy) / 12));
    return k < 0.5 ? mixPose(POSE.rise, POSE.apex, k * 2) : mixPose(POSE.apex, POSE.fall, k * 2 - 1);
  }
  return mixPose(runPose(r.dist), POSE.land, Math.min(1, land * 1.4));
}

/** A two-segment limb from (x, y): dark outline, light core. Returns the end point and the lower segment's angle. */
function limb(ctx: CanvasRenderingContext2D, x: number, y: number, [a1, a2]: Limb, len: number, color: string, w: number): [number, number, number] {
  const kx = x + Math.sin(a1) * len;
  const ky = y + Math.cos(a1) * len;
  const ex = kx + Math.sin(a2) * len;
  const ey = ky + Math.cos(a2) * len;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [lw, c] of [[w, INK], [w * 0.5, color]] as const) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = c;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(kx, ky);
    ctx.lineTo(ex, ey);
    ctx.stroke();
  }
  return [ex, ey, a2];
}

function outline(ctx: CanvasRenderingContext2D, w = 2.2): void {
  ctx.lineWidth = w;
  ctx.strokeStyle = INK;
  ctx.stroke();
}

function boot(ctx: CanvasRenderingContext2D, [x, y, a]: [number, number, number]): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(-a + Math.PI * 0.05);
  ctx.fillStyle = '#ff4fd8';
  ctx.beginPath();
  ctx.roundRect(-3.2, -2.8, 8.6, 5.6, 2.4);
  ctx.fill();
  outline(ctx, 1.6);
  ctx.fillStyle = '#ffd2f5';
  ctx.fillRect(-3, 1.2, 8.2, 1.2);
  ctx.restore();
}

function glove(ctx: CanvasRenderingContext2D, [x, y]: [number, number, number]): void {
  ctx.fillStyle = '#ff4fd8';
  ctx.beginPath();
  ctx.arc(x, y, 3.2, 0, Math.PI * 2);
  ctx.fill();
  outline(ctx, 1.4);
}

/**
 * Jet, the runner: a pilot in a bubble helmet with a jetpack, drawn around its feet at (cx, footY), side-on and
 * looking ahead. kx, ky: pixels per world unit (squashed on landing, stretched while rising).
 */
function drawBot(ctx: CanvasRenderingContext2D, r: Run, cx: number, footY: number, kx: number, ky: number, now: number, land: number): void {
  const p = poseOf(r, land);
  const t = now / 1000;
  ctx.save();
  ctx.translate(cx, footY);
  // Jet stands ~56 units tall; 0.9 keeps it within the 50-unit hitbox.
  ctx.scale(kx * 0.9, ky * 0.9);
  ctx.translate(p.dx, 0);
  const torso = (f: () => void) => {
    ctx.save();
    ctx.translate(0, -p.hip);
    ctx.rotate(p.lean);
    f();
    ctx.restore();
  };
  // Jetpack, smoke and flame.
  torso(() => {
    ctx.fillStyle = '#5a6080';
    ctx.beginPath();
    ctx.roundRect(-14, -19, 8, 17, 3);
    ctx.fill();
    outline(ctx, 1.8);
    ctx.fillStyle = '#ffe23d';
    ctx.beginPath();
    ctx.arc(-10, -14, 1.5, 0, Math.PI * 2);
    ctx.fill();
    if (p.boost > 0.05) {
      for (let i = 0; i < 6; i++) {
        const k = (t * 3 + i / 6) % 1;
        ctx.globalAlpha = p.boost * 0.5 * (1 - k);
        ctx.fillStyle = i % 2 ? '#c9b8ff' : '#8f7ad8';
        ctx.beginPath();
        ctx.arc(-10 - k * 10 + Math.sin(i * 2.1) * 3, 6 + k * 34, 3 + k * 7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    if (p.flame > 0.05) {
      const flick = Math.sin(t * 40) * 2 * p.flame;
      const len = 4 + 13 * p.flame + 20 * p.boost + flick * (1 + p.boost);
      const half = 3.5 + 2 * p.boost;
      const f = ctx.createLinearGradient(0, -2, 0, -2 + len);
      if (p.boost > 0.5) {
        // Full thrust: a hotter, blue-white core with a cyan to magenta tail.
        f.addColorStop(0, '#ffffff');
        f.addColorStop(0.25, '#bff6ff');
        f.addColorStop(0.6, '#3ef0ff');
        f.addColorStop(1, 'rgba(255,79,216,0)');
        ctx.shadowColor = '#3ef0ff';
        ctx.shadowBlur = 22;
      } else {
        f.addColorStop(0, '#fff6c2');
        f.addColorStop(0.4, '#ffb03d');
        f.addColorStop(1, 'rgba(255,60,90,0)');
        ctx.shadowColor = '#ff9a3d';
        ctx.shadowBlur = 14;
      }
      ctx.fillStyle = f;
      ctx.beginPath();
      ctx.moveTo(-10 - half, -2);
      ctx.quadraticCurveTo(-10 - half * 0.6, -2 + len * 0.6, -10, -2 + len);
      ctx.quadraticCurveTo(-10 + half * 0.6, -2 + len * 0.6, -10 + half, -2);
      ctx.fill();
      ctx.shadowBlur = 0;
      if (p.boost > 0.05) {
        ctx.globalAlpha = p.boost;
        ctx.strokeStyle = '#bff6ff';
        ctx.lineWidth = 1.6;
        ctx.shadowColor = '#3ef0ff';
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.ellipse(-10, 0.5 + Math.sin(t * 30), 6 + Math.sin(t * 25), 1.8, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
      }
    }
  });
  if (p.sparks > 0.05 && r.y === 0) {
    // Knee and boot scrape the floor behind the slide.
    ctx.shadowColor = '#ffb03d';
    ctx.shadowBlur = 8;
    for (let i = 0; i < 7; i++) {
      const k = (t * 6 + i * 0.37) % 1;
      ctx.fillStyle = i % 2 ? '#ffe23d' : '#ff9a3d';
      ctx.globalAlpha = p.sparks * (1 - k);
      ctx.fillRect(-14 - k * 26 - i * 2, -1.5 - k * (6 + (i % 3) * 4), 2, 2);
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }
  torso(() => glove(ctx, limb(ctx, -1, -14, p.arms[0], 5.5, '#d8dcf0', 6)));
  boot(ctx, limb(ctx, -2, -p.hip, p.legs[0], 8, '#c8ccec', 6.5));
  torso(() => {
    const g = ctx.createLinearGradient(0, -18, 0, 3);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, '#b8bfe8');
    ctx.shadowColor = '#9fb4ff';
    ctx.shadowBlur = 10;
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(-8, -18, 16, 21, 6);
    ctx.fill();
    ctx.shadowBlur = 0;
    outline(ctx);
    ctx.fillStyle = '#3ef0ff';
    ctx.fillRect(-8, -8, 16, 3);
    ctx.fillStyle = '#ff4fd8';
    ctx.beginPath();
    ctx.roundRect(1, -15, 5, 4, 1);
    ctx.fill();
    // The helmet looks ahead; the neck bends it (all the way down in the slide).
    ctx.translate(0, -19);
    ctx.rotate(p.neck);
    ctx.translate(0, 19);
    ctx.shadowColor = '#3ef0ff';
    ctx.shadowBlur = 12;
    ctx.fillStyle = 'rgba(200, 250, 255, 0.35)';
    ctx.beginPath();
    ctx.arc(1, -30, 11.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowBlur = 0;
    outline(ctx);
    const v = ctx.createLinearGradient(-4, -38, 10, -22);
    v.addColorStop(0, '#ffe23d');
    v.addColorStop(0.5, '#ff4fd8');
    v.addColorStop(1, '#3a1450');
    ctx.fillStyle = v;
    ctx.beginPath();
    ctx.ellipse(4, -30, 8, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    outline(ctx, 1.6);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.ellipse(1.5, -33.5, 2.6, 1.3, -0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#5a6080';
    ctx.beginPath();
    ctx.roundRect(-7, -20, 15, 3.5, 1.5);
    ctx.fill();
  });
  boot(ctx, limb(ctx, 2, -p.hip, p.legs[1], 8, '#e8ecff', 6.5));
  torso(() => glove(ctx, limb(ctx, 1, -14, p.arms[1], 5.5, '#ffffff', 6)));
  ctx.restore();
}

/** Floating "+1" over collected orbs (x relative to the player like particles). */
const popups: { x: number; y: number; life: number; text: string }[] = [];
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
  // A collapsed canvas (Discord's PiP squeezes the stage to 0 px) gives s = 0, and the ridge loop below
  // would step by 0 forever and hang the page.
  if (!(s > 0)) return;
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
      if (o.kind === CEILING) {
        // Tunnel: a slab from the top of the screen down to the ceiling, with a hot magenta edge to stay under.
        const edge = sy(o.y);
        ctx.fillStyle = '#1b0a2e';
        ctx.fillRect(x, 0, w, edge);
        ctx.strokeStyle = 'rgba(255, 45, 240, 0.35)';
        ctx.lineWidth = 2;
        for (let sx2 = x + 30 * s; sx2 < x + w; sx2 += 60 * s) {
          ctx.beginPath();
          ctx.moveTo(sx2, 0);
          ctx.lineTo(sx2, edge);
          ctx.stroke();
        }
        ctx.shadowColor = '#ff2df0';
        ctx.shadowBlur = 16;
        ctx.strokeStyle = '#ff6af5';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x, edge);
        ctx.lineTo(x + w, edge);
        ctx.moveTo(x, 0);
        ctx.lineTo(x, edge);
        ctx.stroke();
        ctx.shadowBlur = 0;
        continue;
      }
      if (o.kind === WINDMILL) {
        // Laser windmill: a mast hung from the top, a hub and two blades at the angle the sim collides with.
        const hx = sx(o.x + BLADE);
        const hy = sy(HUB_Y);
        const blades = (sn: number, cs: number, color: string, width: number) => {
          ctx.strokeStyle = color;
          ctx.lineWidth = width;
          ctx.beginPath();
          ctx.moveTo(hx - BLADE * sn * s, hy - BLADE * cs * s);
          ctx.lineTo(hx + BLADE * sn * s, hy + BLADE * cs * s);
          ctx.stroke();
        };
        ctx.fillStyle = 'rgba(255, 45, 240, 0.35)';
        ellipse(hx, sy(0) + 3 * s, BLADE * s * 0.25, 3 * s);
        ctx.strokeStyle = '#5a6080';
        ctx.lineWidth = 5 * s;
        ctx.beginPath();
        ctx.moveTo(hx, 0);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.lineCap = 'round';
        // A faint sweep behind the blades, the way they turn.
        for (let k = 1; k <= 5; k++) {
          const [sn, cs] = bladeDir(o, r.tick - k * 2);
          ctx.globalAlpha = 0.12 * (1 - k / 6);
          blades(sn, cs, '#ff2df0', 6 * s);
        }
        ctx.globalAlpha = 1;
        const [sn, cs] = bladeDir(o, r.tick);
        ctx.shadowColor = '#ff2df0';
        ctx.shadowBlur = 18;
        blades(sn, cs, '#ff2df0', 6 * s);
        ctx.shadowBlur = 0;
        blades(sn, cs, '#ffe6fd', 2 * s);
        ctx.lineCap = 'butt';
        ctx.fillStyle = '#c79bff';
        for (const k of [1, -1]) ellipse(hx + k * BLADE * sn * s, hy + k * BLADE * cs * s, 3.2 * s, 3.2 * s);
        const hub = ctx.createRadialGradient(hx - 2 * s, hy - 2 * s, s, hx, hy, 9 * s);
        hub.addColorStop(0, '#e6d4ff');
        hub.addColorStop(1, '#4a2e70');
        ctx.shadowColor = '#ff2df0';
        ctx.shadowBlur = 12;
        ctx.fillStyle = hub;
        ellipse(hx, hy, 8 * s, 8 * s);
        ctx.shadowBlur = 0;
        ctx.fillStyle = '#ff6af5';
        ellipse(hx, hy, 2.6 * s, 2.6 * s);
        continue;
      }
      // A shadow on the floor shows where every obstacle stands.
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ellipse(x + w / 2, sy(0) + 3 * s, w * 0.6, 4 * s);
      if (o.kind === LASER) {
        // A gate: a faint rail from the floor up and a base plate, so it reads even while the beam is up high.
        const mid = x + w / 2;
        ctx.strokeStyle = 'rgba(255, 106, 245, 0.22)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4 * s, 6 * s]);
        ctx.beginPath();
        ctx.moveTo(mid, sy(0));
        ctx.lineTo(mid, 0);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#26103d';
        ctx.beginPath();
        ctx.roundRect(mid - w / 2 - 9 * s, sy(0) - 3 * s, w + 18 * s, 4 * s, 2 * s);
        ctx.fill();
        // The beam runs between two emitter pins, each inside the beam's own height so the art matches the hitbox.
        const capH = 8 * s;
        const capW = w + 12 * s;
        const pin = (y0: number, lensDown: boolean, ghost: boolean) => {
          if (ghost) {
            ctx.strokeRect(mid - capW / 2, y0, capW, capH);
            return;
          }
          const g = ctx.createLinearGradient(0, y0, 0, y0 + capH);
          g.addColorStop(0, '#6a4790');
          g.addColorStop(1, '#2a1244');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.roundRect(mid - capW / 2, y0, capW, capH, 3 * s);
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#c79bff';
          ctx.stroke();
          ctx.fillStyle = '#e6d4ff';
          for (const bx of [mid - capW / 2 + 3 * s, mid + capW / 2 - 3 * s]) ellipse(bx, y0 + capH / 2, 1.4 * s, 1.4 * s);
          // Lens on the face the beam leaves from.
          ctx.fillStyle = '#ff6af5';
          ctx.shadowColor = '#ff2df0';
          ctx.shadowBlur = 14;
          ellipse(mid, lensDown ? y0 + capH : y0, w * 0.55, 2.4 * s);
          ctx.shadowBlur = 0;
        };
        const gate = (bottom: number, height: number, ghost: boolean) => {
          // A beam that reaches the top hangs from the top of the screen.
          const top = bottom + height >= VIEW_H ? 0 : sy(bottom + height);
          const foot = sy(bottom);
          if (ghost) {
            ctx.setLineDash([5 * s, 4 * s]);
            ctx.strokeStyle = '#ff9af8';
            ctx.lineWidth = 2;
            ctx.strokeRect(x, top + capH, w, foot - top - 2 * capH);
            pin(top, true, true);
            pin(foot - capH, false, true);
            ctx.setLineDash([]);
            return;
          }
          const b1 = top + capH;
          const b2 = foot - capH;
          ctx.globalAlpha = 0.8 + 0.2 * Math.sin(now / 25);
          ctx.shadowColor = '#ff2df0';
          ctx.shadowBlur = 22;
          ctx.fillStyle = '#ff2df0';
          ctx.fillRect(x + w * 0.1, b1, w * 0.8, b2 - b1);
          ctx.shadowBlur = 0;
          ctx.fillStyle = '#ffe6fd';
          ctx.fillRect(x + w * 0.35, b1, w * 0.3, b2 - b1);
          ctx.globalAlpha = 1;
          pin(top, true, false);
          pin(b2, false, false);
        };
        gate(o.y, o.h, false);
        // Warning: the coming level blinks as an outline for the last 20 ticks before the switch.
        const toSwitch = LASER_PERIOD - ((r.tick + o.phase) % LASER_PERIOD);
        if (toSwitch <= 20 && Math.floor(r.tick / 4) % 2 === 0) {
          if (o.y > 0) gate(0, LASER_LOW_H, true);
          else gate(LASER_HIGH_Y, VIEW_H - LASER_HIGH_Y, true);
        }
        continue;
      }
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
        // Energy tube: glowing energy in glass between two metal caps, bubbles rising, a warning lamp on top.
        const cap = 5 * s;
        const bot = top + h;
        const g = ctx.createLinearGradient(x, 0, x + w, 0);
        g.addColorStop(0, 'rgba(255, 122, 26, 0.6)');
        g.addColorStop(0.5, 'rgba(255, 226, 61, 0.95)');
        g.addColorStop(1, 'rgba(255, 45, 85, 0.6)');
        ctx.shadowColor = '#ff7a1a';
        ctx.shadowBlur = 18;
        ctx.fillStyle = g;
        ctx.fillRect(x + 2 * s, top + cap, w - 4 * s, h - 2 * cap);
        ctx.shadowBlur = 0;
        ctx.fillStyle = 'rgba(255, 255, 230, 0.85)';
        for (let i = 0; i < 4; i++) {
          const k = (now / 1250 + i / 4 + o.x0 * 0.013) % 1;
          ellipse(x + w * (0.3 + 0.4 * (((i * 37) % 10) / 10)), bot - cap - k * (h - 2 * cap), 1.6 * s, 1.6 * s);
        }
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.fillRect(x + 4 * s, top + cap, 2.5 * s, h - 2 * cap);
        for (const y0 of [bot - cap, top]) {
          const m = ctx.createLinearGradient(0, y0, 0, y0 + cap);
          m.addColorStop(0, '#8a8fb0');
          m.addColorStop(1, '#3a3f5a');
          ctx.fillStyle = m;
          ctx.beginPath();
          ctx.roundRect(x - 2 * s, y0, w + 4 * s, cap, 2 * s);
          ctx.fill();
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = '#0b0820';
          ctx.stroke();
        }
        ctx.fillStyle = Math.floor(now / 330 + o.x0) % 2 ? '#ff2d55' : '#ffe23d';
        ctx.shadowColor = ctx.fillStyle;
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.arc(x + w / 2, top - 1, 3 * s, Math.PI, 0);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
    }

    // The runner, Jet; it blinks once fallen.
    if (!r.dead || Math.floor(now / 120) % 2) {
      // Squash on landing, stretch while rising; the feet stay put.
      land *= 0.86;
      const stretch = r.vy > 2 ? 0.06 : 0;
      const cx = sx(r.dist + PLAYER_X);
      // Shadow shrinks as the runner rises: it tells the height of the jump at a glance.
      const lift = Math.max(0.25, 1 - r.y / 150);
      ctx.fillStyle = `rgba(0, 0, 0, ${0.5 * lift})`;
      ellipse(cx, sy(0) + 3 * s, PLAYER_W * s * 0.65 * lift, 4.5 * s * lift);
      ctx.globalAlpha = r.dead ? 0.4 : 1;
      drawBot(ctx, r, cx, sy(r.y), s * (1 + 0.12 * land - stretch * 0.6), s * (1 - 0.12 * land + stretch), now, land);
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

followLang();
onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.diff, m.seed, m.goal, m.limit);
  else if (m.type === 'arena:start') start(m.elapsed);
  else if (m.type === 'arena:feed') {
    if (!watching || m.from > inputs.length) return;
    inputs.splice(Math.max(m.from, applied), Infinity, ...m.moves.slice(Math.max(0, applied - m.from)));
    feedTick = m.tick;
  } else if (m.type === 'arena:stop') stop();
});
if (watching) document.querySelector('footer.dock')?.setAttribute('hidden', '');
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
