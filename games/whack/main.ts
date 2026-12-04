// Rat Smash, embed-only: the arena sends the seed and the go signal; every tap is logged as [tick, hole]
// and sent up; the server replays the log through the same sim to score it.
import { Application, Container, Graphics } from 'pixi.js';
import gsap from 'gsap';
import type { DiffKey } from '../liquid/core/types.ts';
import { onHostMessage, sendToHost } from '../shared/embed.ts';
import { advanceSession, createSession, holeCount, popsAt, RAT, sessionOver, tap, TICK_MS, type Session, type TapResult } from './core/sim.ts';
import { drawWeapon } from './render/art.ts';
import { Board } from './render/Board.ts';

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
const board = new Board(app);
const weapon = new Container();
const weaponArt = new Graphics();
weapon.addChild(weaponArt);
weapon.pivot.set(0, -150);
weapon.visible = false;
app.stage.addChild(board.layer, weapon);

let ses: Session | null = null;
let inputs: [number, number][] = [];
let startedAt = 0;
let started = false;
/** Time is up or the goal is reached: the board no longer takes taps. */
let locked = false;
let sent = 0;
let lastSendAt = 0;
/** Debug only: the autopilot plays until this tick, smashing rats this many ticks after they pop. */
let autoUntil = -1;
let autoReact = 15;

/** The weapon leans this far when it lands; raised, it turns further back. */
const TILT = 0.35;
const RAISED = 1.0;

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
  sent = 0;
  started = false;
  locked = false;
  autoUntil = -1;
  board.clear();
  board.layout(holeCount(diff));
  // The weapon is cosmetic: each player gets a random one per round.
  drawWeapon(weaponArt, Math.floor(Math.random() * 3));
  weapon.scale.set((board.cellSize * 0.75) / 150);
  weapon.visible = false;
  ui.gate.hidden = false;
  showScore();
}

function start(): void {
  if (!ses || started) return;
  started = true;
  startedAt = performance.now();
  ui.gate.hidden = true;
  ui.board.classList.add('armed');
}

function stop(): void {
  locked = true;
  ui.board.classList.remove('armed');
  flush(true);
}

/** Puts the weapon so that it lands on (x, y), turned `raise` radians back from landing. */
function aim(x: number, y: number, raise: number): void {
  const l = 150 * weapon.scale.y;
  weapon.position.set(x + l * Math.sin(TILT), y - l * Math.cos(TILT));
  weapon.rotation = TILT + raise;
}

function swing(x: number, y: number): void {
  aim(x, y, RAISED);
  weapon.visible = true;
  weapon.alpha = 1;
  gsap.killTweensOf(weapon);
  const tl = gsap.timeline();
  tl.to(weapon, { rotation: TILT, duration: 0.07, ease: 'power3.in' });
  tl.to(weapon, { rotation: TILT + RAISED, duration: 0.22, ease: 'power2.out' });
  if (!hover) tl.to(weapon, { alpha: 0, duration: 0.25 }, '-=0.05');
}

/** The tick the clock says it is now. */
const nowTick = () => Math.floor((performance.now() - startedAt) / TICK_MS);

/** Logs and judges one tap at the session's current tick. */
function strike(hole: number): TapResult | null {
  if (!ses || !started || locked || sessionOver(ses)) return null;
  inputs.push([ses.tick, hole]);
  const res = tap(ses, hole);
  board.onResult(res);
  showScore();
  if (sessionOver(ses)) finish();
  return res;
}

/** A player's tap: brings the sim up to now first so the tap is judged at the moment it happened. */
function smash(hole: number): TapResult | null {
  if (!ses || !started || locked) return null;
  catchUp(nowTick());
  return strike(hole);
}

function catchUp(target: number): void {
  while (ses && !sessionOver(ses) && ses.tick < target) {
    if (ses.tick < autoUntil) autopilot();
    if (!sessionOver(ses)) advanceSession(ses, [], 0, ses.tick + 1);
  }
}

function autopilot(): void {
  for (const i of popsAt(ses!, ses!.tick)) {
    const p = ses!.pops[i];
    if (p.kind === RAT && !ses!.hit[i] && ses!.tick - p.up >= autoReact) {
      const pt = board.tapPoint(p.hole);
      swing(pt.x, pt.y);
      strike(p.hole);
    }
  }
}

function finish(): void {
  locked = true;
  ui.board.classList.remove('armed');
  sendToHost({ type: 'arena:finish', moves: inputs });
  sent = inputs.length;
}

/** Sends the tap log to the arena every half second. */
function flush(force = false): void {
  const now = performance.now();
  if (!force && (inputs.length === sent || now - lastSendAt < 500)) return;
  sent = inputs.length;
  lastSendAt = now;
  sendToHost({ type: 'arena:progress', moves: inputs });
}

app.canvas.addEventListener('pointerdown', (e) => {
  if (!ses || !started || locked) return;
  const r = app.canvas.getBoundingClientRect();
  const x = e.clientX - r.left;
  const y = e.clientY - r.top;
  swing(x, y);
  const hole = board.holeAt(x, y);
  if (hole >= 0) smash(hole);
});
app.canvas.addEventListener('pointermove', (e) => {
  if (!hover || !started || locked) return;
  const r = app.canvas.getBoundingClientRect();
  if (!gsap.isTweening(weapon)) aim(e.clientX - r.left, e.clientY - r.top, RAISED);
  weapon.visible = true;
});
app.canvas.addEventListener('pointerleave', () => {
  if (hover && !gsap.isTweening(weapon)) weapon.visible = false;
});
app.renderer.on('resize', () => {
  if (!ses) return;
  board.layout(holeCount(ses.diff));
  weapon.scale.set((board.cellSize * 0.75) / 150);
});

ui.sound.classList.toggle('off', localStorage.getItem('whack.muted') === '1');
ui.sound.addEventListener('click', () => {
  const off = !ui.sound.classList.contains('off');
  ui.sound.classList.toggle('off', off);
  localStorage.setItem('whack.muted', off ? '1' : '0');
});

app.ticker.add(() => {
  if (!ses) return;
  let frac = 0;
  if (started && !locked) {
    const t = (performance.now() - startedAt) / TICK_MS;
    catchUp(Math.floor(t));
    frac = Math.min(1, Math.max(0, t - ses.tick));
    ui.timer.textContent = formatTime(ses.tick * TICK_MS);
    flush();
  }
  board.sync(ses, frac);
});

onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.diff, m.seed, m.goal);
  else if (m.type === 'arena:start') start();
  else stop();
});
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
      app,
      board,
      visible: () => (ses ? popsAt(ses, ses.tick) : []),
      /** Viewport point to click for hole `i`. */
      holeScreen(i: number) {
        const r = app.canvas.getBoundingClientRect();
        const p = board.tapPoint(i);
        return { x: r.left + p.x, y: r.top + p.y };
      },
      /** Lets the autopilot play for `ms` from now (Infinity: until done), reacting `reactMs` after each rat pops. */
      auto(ms = Infinity, reactMs = 250) {
        autoReact = Math.round(reactMs / TICK_MS);
        autoUntil = ses ? ses.tick + ms / TICK_MS : 0;
      },
      smash,
    },
  });
}
