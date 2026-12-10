// Neon Bumpers, embed-only: the server runs the match; this page sends the stick and dash, and draws the snapshots
// it is relayed ~100 ms behind, interpolating between them.
import { onHostMessage, sendToHost } from '../shared/embed.ts';
import { followLang, t } from '../shared/i18n.ts';
import { autopilot, BLAST_R, BLOB_R, BOMB_FALL, BOMB_FUSE, DIRS, FLOOR_R, IDLE, TICK_MS, type Snap } from './core/sim.ts';
import { Stage, type BlobView, type BombView } from './render.ts';
import { sfx } from './sfx.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  canvas: $<HTMLCanvasElement>('floor'),
  gate: $('gate'),
  timer: $('timer'),
  left: $('left'),
  ko: $('ko'),
  dash: $<HTMLButtonElement>('btnDash'),
  sound: $<HTMLButtonElement>('btnSound'),
  watch: $('watch'),
};
const debug = new URLSearchParams(location.search).has('debug');
const stage = new Stage(ui.canvas);
const DELAY_MS = 100;
const MAX_SNAPS = 8;
const DEAD_ZONE = 12;

let names: string[] = [];
let me = -1;
let started = false;
let locked = false;
let startedAt = 0;
/** Snapshots by tick, oldest first; `lag` is the lowest (arrival − tick time) seen lately: the clock to draw by. */
let snaps: Snap[] = [];
let lags: number[] = [];
let prev: Snap | null = null;
/** Effects wait for the drawn time to reach their tick. */
let queue: { tick: number; run: () => void }[] = [];
const pairHit = new Map<string, number>();
/** Each resting bomb's speed per tick at the last snapshot, to hear a kick. */
const bombSpeed = new Map<number, number>();
let fellAtMs = -1;
let kos = 0;
let sentDir = IDLE;
let stickDir = IDLE;
const keys = new Set<string>();
let autoUntil = 0;

const blob = (s: Snap, i: number): BlobView & { flags: number } => {
  const f = s.b[i * 4 + 3];
  return { x: s.b[i * 4] / 10, y: s.b[i * 4 + 1] / 10, vx: 0, vy: 0, dashing: (f & 2) !== 0, dead: (f & 1) !== 0, flags: f };
};
const count = (s: Snap) => s.b.length / 4;
type BombAt = { x: number; y: number; t: number; kicker: number; vac: boolean };
const bombsOf = (s: Snap) => {
  const out = new Map<number, BombAt>();
  for (let j = 0; j < s.k.length; j += 6) out.set(s.k[j], { x: s.k[j + 1] / 10, y: s.k[j + 2] / 10, t: s.k[j + 3], kicker: s.k[j + 4] - 1, vac: s.k[j + 5] === 1 });
  return out;
};
const bombView = ({ x, y, t, kicker, vac }: BombAt): BombView => ({
  x,
  y,
  kicker,
  vac,
  lift: t > BOMB_FUSE ? Math.min(1, (t - BOMB_FUSE) / BOMB_FALL) : 0,
  fuse: t > BOMB_FUSE ? -1 : 1 - t / BOMB_FUSE,
  hot: t <= 21,
});
const formatTime = (ms: number) => {
  const tenths = Math.max(0, Math.floor(ms / 100));
  return `${String(Math.floor(tenths / 600)).padStart(2, '0')}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
};

function relabel(): void {
  stage.label = { ko: 'KO!', fell: t('sumo.fell'), knocked: (a, b) => t('sumo.knocked', { a, b }), wins: (name) => t('sumo.wins', { name }) };
  ui.dash.title = t('sumo.dashKey');
  ui.watch.textContent = fellAtMs >= 0 ? t('sumo.fellAt', { s: Math.round(fellAtMs / 1000) }) : t('sumo.watching');
}

const watching = () => me < 0 || fellAtMs >= 0 || locked;

function syncControls(): void {
  ui.dash.hidden = watching();
  ui.watch.hidden = !started || !watching();
  if (watching()) stage.stick = null;
}

/** Sends the stick/keys direction when it changes; a dash goes out once per press. */
function sendInput(dash = false): void {
  if (!started || watching()) return;
  const dx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
  const dy = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
  const dir = dx || dy ? toDir(dx, dy) : stickDir;
  if (dir === sentDir && !dash) return;
  sentDir = dir;
  sendToHost({ type: 'arena:input', dir, dash: dash ? 1 : 0 });
  if (dash) sfx.dash();
}
const toDir = (x: number, y: number) => ((Math.round(Math.atan2(y, x) / (Math.PI / 8)) % DIRS) + DIRS) % DIRS;

/** Compares a new snapshot with the one before and queues what happened. */
function events(a: Snap, b: Snap): void {
  const n = count(b);
  const dt = Math.max(1, b.tick - a.tick);
  const pa = Array.from({ length: n }, (_, i) => blob(a, i));
  const pb = Array.from({ length: n }, (_, i) => blob(b, i));
  for (let i = 0; i < n; i++) {
    pb[i].vx = (pb[i].x - pa[i].x) / dt;
    pb[i].vy = (pb[i].y - pa[i].y) / dt;
    const v = pb[i];
    if (v.dashing && !pa[i].dashing) queue.push({ tick: b.tick, run: () => stage.dash(i, v) });
    if (v.dead && !pa[i].dead) {
      const by = (v.flags >> 3) - 1;
      queue.push({
        tick: b.tick,
        run: () => {
          stage.fall(i, v, b.r, by);
          if (i === me) sfx.out();
          else sfx.fall();
          if (i === me) {
            fellAtMs = b.tick * TICK_MS;
            relabel();
            syncControls();
          }
          if (by === me && me >= 0) {
            ui.ko.textContent = String(++kos);
            sfx.ko();
          }
        },
      });
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const p = pb[i];
      const q = pb[j];
      if (p.dead || q.dead) continue;
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > BLOB_R * 2 + 0.8 || d === 0) continue;
      const key = `${i}:${j}`;
      if (b.tick - (pairHit.get(key) ?? -99) < 8) continue;
      const strong = p.dashing || q.dashing;
      const rel = Math.abs((p.vx - q.vx) * (dx / d) + (p.vy - q.vy) * (dy / d));
      if (rel < 0.4 && !strong) continue;
      pairHit.set(key, b.tick);
      const ang = Math.atan2(dy, dx);
      queue.push({ tick: b.tick, run: () => { stage.hit(i, j, p.x + (dx / d) * BLOB_R, p.y + (dy / d) * BLOB_R, ang, strong); sfx.hit(strong); } });
    }
  }
  const kb = bombsOf(b);
  for (const [id, o] of bombsOf(a)) {
    const now = kb.get(id);
    if (now && o.t > BOMB_FUSE && now.t <= BOMB_FUSE) queue.push({ tick: b.tick, run: () => { stage.land(now.x, now.y); sfx.land(); if (now.vac) sfx.suck(); } });
    if (now && now.t <= BOMB_FUSE && o.t <= BOMB_FUSE) {
      const every = now.t <= 21 ? 5 : 15;
      if (Math.floor(o.t / every) !== Math.floor(now.t / every)) queue.push({ tick: b.tick, run: () => sfx.tick(now.t <= 21) });
      const speed = Math.hypot(now.x - o.x, now.y - o.y) / dt;
      if (now.kicker !== o.kicker || (speed > 0.6 && (bombSpeed.get(id) ?? 0) < 0.3)) queue.push({ tick: b.tick, run: () => sfx.kick() });
      bombSpeed.set(id, speed);
    }
    // Gone with its fuse spent: it blew up (otherwise it slid off the floor).
    if (now || o.t > dt + 2) continue;
    queue.push({
      tick: a.tick + o.t,
      run: () => {
        stage.boom(o.x, o.y);
        sfx.boom();
        pa.forEach((v, i) => {
          if (!v.dead && Math.hypot(v.x - o.x, v.y - o.y) < BLAST_R) stage.dash(i, { ...v, vx: v.x - o.x, vy: v.y - o.y });
        });
      },
    });
  }
  const alive = pb.filter((v) => !v.dead).length;
  if (n > 1 && alive === 1) {
    const w = pb.findIndex((v) => !v.dead);
    queue.push({ tick: b.tick, run: () => win(w) });
  }
}

function win(i: number): void {
  const s = snaps[snaps.length - 1];
  if (!s) return;
  stage.celebrate(i, blob(s, i));
  sfx.win();
}

function onState(s: Snap): void {
  if (snaps.length && s.tick <= snaps[snaps.length - 1].tick) return;
  if (prev && count(prev) === count(s)) events(prev, s);
  prev = s;
  snaps.push(s);
  if (snaps.length > MAX_SNAPS) snaps.shift();
  lags.push(performance.now() - s.tick * TICK_MS);
  if (lags.length > 30) lags.shift();
}

/** Blob positions at the drawn tick, between the two snapshots around it (the newest when behind, e.g. a hidden tab). */
function sample(now: number): { blobs: BlobView[]; bombs: BombView[]; r: number; tick: number } | null {
  if (!snaps.length) return null;
  const at = (now - Math.min(...lags) - DELAY_MS) / TICK_MS;
  const last = snaps[snaps.length - 1];
  let a = snaps[0];
  let b = snaps[0];
  if (at >= last.tick) a = b = last;
  else for (const s of snaps) {
    if (s.tick <= at) a = s;
    else { b = s; break; }
  }
  if (b.tick < a.tick) b = a;
  const k = b.tick === a.tick ? 0 : Math.min(1, Math.max(0, (at - a.tick) / (b.tick - a.tick)));
  const n = count(b);
  const span = Math.max(1, b.tick - a.tick);
  const blobs = Array.from({ length: n }, (_, i) => {
    const p = blob(a, i);
    const q = blob(b, i);
    return { x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, vx: (q.x - p.x) / span, vy: (q.y - p.y) / span, dashing: q.dashing, dead: k < 0.5 ? p.dead : q.dead };
  });
  const ka = bombsOf(a);
  const bombs = [...bombsOf(b)].map(([id, q]) => {
    const p = ka.get(id) ?? q;
    return bombView({ x: p.x + (q.x - p.x) * k, y: p.y + (q.y - p.y) * k, t: p.t + (q.t - p.t) * k, kicker: q.kicker, vac: q.vac });
  });
  return { blobs, bombs, r: a.r + (b.r - a.r) * k, tick: a.tick + (b.tick - a.tick) * k };
}

function frame(now: number): void {
  const v = sample(now);
  if (v) {
    queue = queue.filter((e) => (e.tick <= v.tick + 0.5 ? (e.run(), false) : true));
    stage.draw(now, v.blobs, v.r, v.bombs);
    ui.left.textContent = `${v.blobs.filter((b) => !b.dead).length}/${v.blobs.length}`;
  } else stage.draw(now, [], FLOOR_R);
  if (started && !locked) ui.timer.textContent = formatTime(now - startedAt);
  if (debug && performance.now() < autoUntil && snaps.length && !watching()) {
    const a = autopilot(snaps[snaps.length - 1], me);
    stickDir = a.dir;
    sendInput(a.dash);
  }
  requestAnimationFrame(frame);
}

function load(): void {
  snaps = [];
  lags = [];
  prev = null;
  queue = [];
  pairHit.clear();
  bombSpeed.clear();
  [fellAtMs, kos, started, locked, sentDir, stickDir] = [-1, 0, false, false, IDLE, IDLE];
  ui.ko.textContent = '0';
  ui.gate.hidden = false;
  stage.reset(names.length);
  relabel();
  syncControls();
}

function start(elapsed: number): void {
  if (started) return;
  started = true;
  startedAt = performance.now() - elapsed;
  ui.gate.hidden = true;
  syncControls();
}

function stop(): void {
  locked = true;
  if (sentDir !== IDLE) sendToHost({ type: 'arena:input', dir: IDLE, dash: 0 });
  sentDir = IDLE;
  syncControls();
}

// Steering: press anywhere on the floor and drag; the stick is drawn where the finger went down.
ui.canvas.addEventListener('pointerdown', (e) => {
  if (!started || watching()) return;
  ui.canvas.setPointerCapture(e.pointerId);
  stage.stick = { ox: e.offsetX, oy: e.offsetY, x: e.offsetX, y: e.offsetY };
  sfx.unlock();
});
ui.canvas.addEventListener('pointermove', (e) => {
  const s = stage.stick;
  if (!s) return;
  const dx = e.offsetX - s.ox;
  const dy = e.offsetY - s.oy;
  const d = Math.hypot(dx, dy);
  const k = d > 48 ? 48 / d : 1;
  [s.x, s.y] = [s.ox + dx * k, s.oy + dy * k];
  stickDir = d < DEAD_ZONE ? IDLE : toDir(dx, dy);
  sendInput();
});
const release = () => {
  stage.stick = null;
  stickDir = IDLE;
  sendInput();
};
ui.canvas.addEventListener('pointerup', release);
ui.canvas.addEventListener('pointercancel', release);
ui.dash.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  sfx.unlock();
  sendInput(true);
});
const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
// Browsers start audio only after a gesture: keyboard players and spectators may never touch the floor.
addEventListener('pointerdown', () => sfx.unlock(), true);
addEventListener('keydown', () => sfx.unlock(), true);
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyM') return toggleSound();
  if (e.code === 'Space') {
    e.preventDefault();
    if (!e.repeat) sendInput(true);
    return;
  }
  if (!MOVE_KEYS.has(e.code)) return;
  e.preventDefault();
  keys.add(e.code);
  sendInput();
});
window.addEventListener('keyup', (e) => {
  if (!keys.delete(e.code)) return;
  sendInput();
});
window.addEventListener('blur', () => {
  keys.clear();
  sendInput();
});

const toggleSound = () => ui.sound.classList.toggle('off', sfx.toggle());
ui.sound.classList.toggle('off', sfx.muted);
ui.sound.addEventListener('click', toggleSound);

// The dash button's ring empties while the dash cools down (flag 4 on our blob).
let cooling = false;
setInterval(() => {
  const s = snaps[snaps.length - 1];
  const c = !!s && me >= 0 && (blob(s, me).flags & 4) !== 0;
  if (c === cooling) return;
  cooling = c;
  ui.dash.classList.toggle('cool', c);
}, 50);

followLang(relabel);
onHostMessage((m) => {
  if (m.type === 'arena:load') load();
  else if (m.type === 'arena:roster') {
    [names, me] = [m.names, m.me];
    stage.names = names;
    stage.me = me;
    stage.reset(names.length);
    syncControls();
  } else if (m.type === 'arena:state') onState(m.s);
  else if (m.type === 'arena:winner') win(m.i);
  else if (m.type === 'arena:start') start(m.elapsed);
  else if (m.type === 'arena:stop') stop();
});
sendToHost({ type: 'arena:ready' });
requestAnimationFrame(frame);

if (debug) {
  Object.assign(window, {
    __sumo: {
      get started() {
        return started;
      },
      get me() {
        return me;
      },
      snaps: () => snaps,
      /** Lets the autopilot steer for `ms` from now. */
      auto(ms = Infinity) {
        autoUntil = performance.now() + ms;
      },
    },
  });
}
