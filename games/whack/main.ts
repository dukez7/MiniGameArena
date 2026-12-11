// Rat Smash, embed-only: the arena sends the seed and the go signal; every tap is logged as [tick, hole]
// and sent up; the server replays the log through the same sim to score it.
import { Application, Container, Graphics } from 'pixi.js';
import gsap from 'gsap';
import type { DiffKey } from '../liquid/core/types.ts';
import { isWatched, onHostMessage, sendPointer, sendToHost, WATCH_SKIP_TICKS, WATCHED_SEND_MS, watchMode, watchPace } from '../shared/embed.ts';
import { followLang } from '../shared/i18n.ts';
import { advanceSession, BOMB, createSession, gridCols, holeCount, popsAt, sessionOver, tap, TICK_MS, type Session, type TapResult } from './core/sim.ts';
import { sfx } from './audio/sfx.ts';
import { drawWeapon, HAMMER, WEAPON_KINDS } from './render/art.ts';
import { Board } from './render/Board.ts';
import { Fx } from './render/Fx.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  board: $('board'),
  gate: $('gate'),
  timer: $('timer'),
  score: $('score'),
  sound: $<HTMLButtonElement>('btnSound'),
};
const debug = new URLSearchParams(location.search).has('debug');
const hover = matchMedia('(hover: hover)').matches;

const app = new Application();
await app.init({
  resizeTo: ui.board,
  backgroundAlpha: 0,
  antialias: true,
  autoDensity: true,
  resolution: Math.min(window.devicePixelRatio || 1, 2),
  preference: 'webgl',
});
ui.board.prepend(app.canvas);
// resizeTo an element only follows window resizes on its own; the arena can resize the frame's board too.
new ResizeObserver(() => app.queueResize()).observe(ui.board);
const board = new Board(app);
const fx = new Fx(app.renderer);
board.fx = fx;
const weapon = new Container();
const weaponArt = new Graphics();
weapon.addChild(weaponArt);
weapon.pivot.set(0, -150);
weapon.visible = false;
/** Ghost copies of the weapon along its swing. */
const trail = new Container();
/** Everything that shakes; the flash stays put above it. */
const world = new Container();
world.addChild(board.layer, fx.layer, trail, weapon);
fx.shakeTarget = world;
app.stage.addChild(world, fx.top);

let ses: Session | null = null;
let inputs: [number, number][] = [];
/** Taps restored after a reload, replayed as the clock passes their ticks. */
let pending: [number, number][] = [];
/** sessionStorage key of this round's tap log. */
let logKey = '';
let startedAt = 0;
let started = false;
/** Time is up: the board no longer takes taps. Reaching the goal does not lock it, the server has the last word. */
let locked = false;
let finished = false;
let sent = 0;
let lastSendAt = 0;
const watching = watchMode();
/** Spectating: taps of the watched player received so far, and the tick the server has judged them up to. */
let fed = 0;
let feedTick = 0;
let pace = watchPace();
/** Spectating: the watched player's pointer samples [x, y in cells from hole 0, shown 1/0, tick], played at their tick. */
let pointers: number[][] = [];
/** Spectating: the pointer sample shown now. */
let shownPtr: number[] | null = null;
/** Debug only: the autopilot plays until this tick, smashing rats this many ticks after they pop. */
let autoUntil = -1;
let autoReact = 15;
/** Debug only: the share of rats the autopilot goes for; the rest (decided once per pop) it lets go. */
let autoRate = 1;
const autoSkip = new Set<number>();

/** Weapon angles (handle end is the pivot): cocked over the cursor, head up and handle slanting down-right. */
const READY = 2.23;
/** On impact the handle points right and a little up, the head's end on the cursor. */
const STRIKE = 1.15;
/** The whole weapon sits this far left of the cursor, in cells. */
const NUDGE = 0.15;
/** The point of the weapon's art that lands on the cursor. */
let hit = { x: 0, y: -8 };

function formatTime(ms: number): string {
  const tenths = Math.floor(ms / 100);
  const m = Math.floor(tenths / 600);
  const s = Math.floor(tenths / 10) % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}

function showScore(): void {
  ui.score.textContent = ses ? `${ses.score}/${ses.goal}` : '0/0';
}

function load(diff: DiffKey, seed: number, goal: number): void {
  ses = createSession(diff, seed, goal);
  inputs = [];
  // A reload mid-round gets this round's taps back, so the page and the server's log agree again.
  logKey = `${diff}:${seed}:${goal}`;
  const saved = JSON.parse(sessionStorage.getItem('whack.log') ?? 'null') as { key: string; inputs: [number, number][] } | null;
  pending = !watching && saved?.key === logKey ? saved.inputs : [];
  sent = 0;
  fed = 0;
  feedTick = 0;
  pace = watchPace();
  pointers = [];
  shownPtr = null;
  started = false;
  locked = false;
  finished = false;
  autoUntil = -1;
  autoSkip.clear();
  board.clear();
  fx.clear();
  board.layout(holeCount(diff), gridCols(diff));
  // The weapon is cosmetic: each player gets a random one per round.
  sfx.weapon = Math.floor(Math.random() * WEAPON_KINDS);
  drawWeapon(weaponArt, sfx.weapon);
  hit = sfx.weapon === HAMMER ? { x: 30, y: -22 } : { x: 0, y: -8 };
  weapon.scale.set((board.cellSize * 0.75) / 150);
  weapon.visible = false;
  ui.gate.hidden = false;
  showScore();
}

/** `elapsed`: ms since the round started, so a late or reloaded page joins the round's clock. */
function start(elapsed = 0): void {
  if (!ses || started) return;
  started = true;
  startedAt = performance.now() - elapsed;
  ui.gate.hidden = true;
  ui.board.classList.add('armed');
  catchUp(watching ? 0 : nowTick());
  sent = 0;
  flush(true);
}

function stop(): void {
  locked = true;
  ui.board.classList.remove('armed');
  flush(true);
}

/** Where the hand (the pivot) stays so that the swing lands the hit point on (x, y). */
function handFor(x: number, y: number): [number, number] {
  const k = weapon.scale.y, dx = hit.x - weapon.pivot.x, dy = hit.y - weapon.pivot.y;
  const c = Math.cos(STRIKE), n = Math.sin(STRIKE);
  return [x - board.cellSize * NUDGE - k * (dx * c - dy * n), y - k * (dx * n + dy * c)];
}

function hold(x: number, y: number): void {
  weapon.position.set(...handFor(x, y));
  weapon.rotation = READY;
}

const swinging = () => gsap.isTweening(weapon);

/** Swings the head down around the hand onto (x, y); on touch the weapon then fades. */
function swing(x: number, y: number): void {
  gsap.killTweensOf(weapon);
  hold(x, y);
  weapon.visible = true;
  weapon.alpha = 1;
  // Motion trail: fading copies at points along the downswing.
  for (const k of [0.25, 0.55, 0.8]) {
    const ghost = new Graphics(weaponArt.context);
    ghost.pivot.copyFrom(weapon.pivot);
    ghost.position.copyFrom(weapon.position);
    ghost.scale.copyFrom(weapon.scale);
    ghost.rotation = READY + (STRIKE - READY) * k;
    ghost.alpha = 0;
    trail.addChild(ghost);
    gsap.to(ghost, { alpha: 0.12 + k * 0.18, duration: 0.01, delay: 0.08 * k });
    gsap.to(ghost, { alpha: 0, duration: 0.18, delay: 0.08 * k + 0.02, onComplete: () => ghost.destroy() });
  }
  const tl = gsap.timeline();
  tl.to(weapon, { rotation: STRIKE, duration: 0.08, ease: 'power3.in' });
  if (hover) tl.to(weapon, { rotation: READY, duration: 0.22, ease: 'power2.out' }, '+=0.04');
  else tl.to(weapon, { alpha: 0, duration: 0.25 }, '+=0.05');
}

/** The tick the clock says it is now. */
const nowTick = () => Math.floor((performance.now() - startedAt) / TICK_MS);

/**
 * Logs and judges one tap at the session's current tick, and sends the log at once: a tap that reaches the
 * server after it has judged that tick lands on a later one, where the rat may be gone.
 * Taps keep counting after the page's own goal; only the server's replay finishes a player.
 */
function strike(hole: number, quiet = false): TapResult | null {
  if (!ses || !started || locked) return null;
  inputs.push([ses.tick, hole]);
  const res = tap(ses, hole);
  if (!quiet) {
    board.onResult(res, hole);
    if (!watching) sessionStorage.setItem('whack.log', JSON.stringify({ key: logKey, inputs }));
    flush(true);
  }
  showScore();
  if (sessionOver(ses) && !finished) finish(quiet);
  return res;
}

/** A player's tap: brings the sim up to now first so the tap is judged at the moment it happened. */
function smash(hole: number): TapResult | null {
  if (!ses || !started || locked) return null;
  catchUp(nowTick());
  return strike(hole);
}

/** Steps the sim to `target`, replaying restored taps and the debug autopilot on the way. */
function catchUp(target: number): void {
  // Taps already known for the current tick go in at once: the last one (the goal) has no later tick to wait for.
  const taps = () => {
    while (ses && pending.length && pending[0][0] <= ses.tick) {
      const hole = pending.shift()![1];
      // Watching from mid-round: taps far behind the replay's target count silently.
      const loud = watching && target - ses.tick <= WATCH_SKIP_TICKS;
      if (loud) {
        const pt = board.tapPoint(hole);
        swing(pt.x, pt.y);
      }
      strike(hole, !loud);
    }
  };
  taps();
  while (ses && ses.tick < target) {
    if (ses.tick < autoUntil && !sessionOver(ses)) autopilot();
    // Past the goal the sim no longer steps itself; the clock still runs for the taps that follow.
    if (sessionOver(ses)) ses.tick++;
    else advanceSession(ses, [], 0, ses.tick + 1);
    taps();
  }
}

function autopilot(): void {
  for (const i of popsAt(ses!, ses!.tick)) {
    const p = ses!.pops[i];
    if (p.kind !== BOMB && !ses!.hit[i] && !autoSkip.has(i) && ses!.tick - p.up >= autoReact) {
      if (Math.random() >= autoRate) {
        autoSkip.add(i);
        continue;
      }
      const pt = board.tapPoint(p.hole);
      swing(pt.x, pt.y);
      strike(p.hole);
    }
  }
}

function finish(quiet = false): void {
  finished = true;
  if (!quiet) board.celebrate();
  sendToHost({ type: 'arena:finish', moves: inputs });
  sent = inputs.length;
}

/** Sends the tap log to the arena (every tap at once; the ticker also catches anything left). */
function flush(force = false): void {
  const now = performance.now();
  // Watched: report the tick ~10 times a second even without new inputs, so spectators can follow closely.
  const seen = isWatched();
  if (!force && ((inputs.length === sent && !seen) || now - lastSendAt < (seen ? WATCHED_SEND_MS : 500))) return;
  sent = inputs.length;
  lastSendAt = now;
  sendToHost({ type: 'arena:progress', moves: inputs, tick: ses!.tick });
}

app.canvas.addEventListener('pointerdown', (e) => {
  if (!ses || !started || locked || watching) return;
  const r = app.canvas.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  swing(x, y);
  const hole = board.holeAt(x, y);
  if (hole >= 0) smash(hole);
});
/** Shares where the weapon is, relative to hole 0 in cells, so any board size shows it on the same spot. */
function sharePointer(x: number, y: number, shown: number): void {
  if (!ses) return;
  const o = board.tapPoint(0);
  sendPointer([(x - o.x) / board.cellSize, (y - o.y) / board.cellSize, shown, ses.tick]);
}

/** Spectating: moves the weapon to the watched player's pointer as the replay passes each sample. */
function playPointers(t: number): void {
  while (pointers.length && pointers[0][3] <= t) shownPtr = pointers.shift()!;
  const last = shownPtr;
  if (!last || swinging()) return;
  weapon.visible = !!last[2];
  if (!last[2]) return;
  // Samples come ~15 a second: glide toward the next one so the weapon moves at the frame rate.
  const next = pointers[0];
  const k = next?.[2] ? Math.min(1, (t - last[3]) / Math.max(1, next[3] - last[3])) : 0;
  const o = board.tapPoint(0);
  const x = last[0] + ((next?.[0] ?? 0) - last[0]) * k, y = last[1] + ((next?.[1] ?? 0) - last[1]) * k;
  hold(o.x + x * board.cellSize, o.y + y * board.cellSize);
  weapon.alpha = 1;
}

app.canvas.addEventListener('pointermove', (e) => {
  if (!hover || !started || locked || watching) return;
  const r = app.canvas.getBoundingClientRect();
  if (!swinging()) hold(e.clientX - r.left, e.clientY - r.top);
  weapon.visible = true;
  sharePointer(e.clientX - r.left, e.clientY - r.top, 1);
});
app.canvas.addEventListener('pointerleave', () => {
  if (hover && !swinging()) weapon.visible = false;
  if (hover && started && !locked && !watching) sharePointer(0, 0, 0);
});
app.renderer.on('resize', () => {
  if (!ses) return;
  board.layout(holeCount(ses.diff), gridCols(ses.diff));
  weapon.scale.set((board.cellSize * 0.75) / 150);
});

const toggleSound = () => ui.sound.classList.toggle('off', sfx.toggle());
ui.sound.classList.toggle('off', sfx.muted);
ui.sound.addEventListener('click', toggleSound);
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyM') toggleSound();
});

app.ticker.add((t) => {
  fx.update(Math.min(t.deltaMS, 50) / 1000);
  if (!ses) return;
  let frac = 0;
  if (started && !locked) {
    const clock = (performance.now() - startedAt) / TICK_MS;
    const t = watching ? pace(clock, feedTick) : clock;
    catchUp(Math.floor(t));
    frac = Math.min(1, Math.max(0, t - ses.tick));
    ui.timer.textContent = formatTime(ses.tick * TICK_MS);
    if (watching) playPointers(t);
    flush();
  }
  board.sync(ses, frac);
});

followLang();
onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.diff, m.seed, m.goal);
  else if (m.type === 'arena:start') start(m.elapsed);
  else if (m.type === 'arena:feed') {
    if (!watching || m.from > fed) return;
    pending.push(...m.moves.slice(fed - m.from));
    fed = m.from + m.moves.length;
    feedTick = m.tick;
  } else if (m.type === 'arena:pointer') {
    if (watching && m.p.length === 4) pointers.push(m.p);
  } else if (m.type === 'arena:stop') stop();
});
if (watching) document.querySelector('footer.dock')?.setAttribute('hidden', '');
// The listener is registered above, so the arena may now send the seed.
sendToHost({ type: 'arena:ready' });

if (debug) {
  Object.assign(window, {
    __whack: {
      ready: true,
      get started() {
        return started;
      },
      get session() {
        return ses;
      },
      /** Taps logged, and how many of them have been sent to the arena. */
      get taps() {
        return inputs.length;
      },
      get sent() {
        return sent;
      },
      app,
      board,
      /** Holes on this round's board. */
      get holes() {
        return ses ? holeCount(ses.diff) : 0;
      },
      fx,
      visible: () => (ses ? popsAt(ses, ses.tick) : []),
      /** Viewport point to click for hole `i`. */
      holeScreen(i: number) {
        const r = app.canvas.getBoundingClientRect();
        const p = board.tapPoint(i);
        return { x: r.left + p.x, y: r.top + p.y };
      },
      /** Lets the autopilot play for `ms` from now (Infinity: until done), reacting `reactMs` after each rat pops and going for a `hitRate` share of them. */
      auto(ms = Infinity, reactMs = 250, hitRate = 1) {
        autoReact = Math.round(reactMs / TICK_MS);
        autoRate = hitRate;
        autoUntil = ses ? ses.tick + ms / TICK_MS : 0;
      },
      smash,
    },
  });
}
