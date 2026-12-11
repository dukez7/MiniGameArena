// Gold Claw page: embed-only controller around the shared claw sim; drawing lives in render.ts.
import { isWatched, onHostMessage, sendToHost, WATCH_SKIP_TICKS, WATCHED_SEND_MS, watchMode, watchPace } from '../shared/embed.ts';
import { followLang, t } from '../shared/i18n.ts';
import {
  advance, applyInput, autopilot, BACK, BIG, CHEST, clawTip, createRun, CUT, CUT_EVENT, DIAMOND, FAST_TICKS, FIRE, IDLE, MOUSE, OUT,
  PIVOT_X, PIVOT_Y, reelSpeed, ROCK, runOver, SMALL, step, TICK_MS, TNT, VIEW_W, type Input, type Item, type Run,
} from './core/sim.ts';
import { CHAIN_MS, Fx } from './fx.ts';
import { draw } from './render.ts';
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
const fx = new Fx();
let nextClick = 0;
let nextDust = 0;
let nextStrain = 0;
let nextSmoke = 0;

function formatTime(ms: number): string {
  const tenths = Math.floor(ms / 100);
  const m = Math.floor(tenths / 600);
  const s = Math.floor(tenths / 10) % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}

function load(seed: number, goal: number, limit: number): void {
  run = createRun(seed, goal, limit);
  inputs = [];
  sent = 0;
  feedTick = 0;
  pace = watchPace();
  applied = 0;
  started = false;
  stopped = false;
  autoUntil = -1;
  fx.reset();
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

const GRAB_SOUND: Record<number, () => void> = { [SMALL]: sfx.grabGold, [BIG]: sfx.grabGold, [DIAMOND]: sfx.grabGem, [MOUSE]: sfx.squeak, [ROCK]: sfx.grabRock, [CHEST]: sfx.rattle };

/** Steps once, then plays the sounds and effects for whatever changed. */
function tick(r: Run): void {
  const state = r.state;
  const held: Item | null = r.held;
  const ev = r.event;
  const slow = r.tick < r.slowUntil;
  step(r);
  const now = performance.now();
  if (r.event !== ev && r.event) {
    const [, kind, pts, x, y] = r.event;
    if (kind === TNT) {
      for (const [, , depth] of r.chain) sfx.boom((depth * CHAIN_MS) / 1000, depth);
      fx.boom(now, r.chain);
    } else if (kind === CHEST) {
      (pts > 0 ? sfx.treasure : sfx.spooky)();
      fx.reveal(now, pts > 0, x, y);
    } else if (pts > 0 && held) {
      sfx.score(pts);
      fx.score(now, held, pts, x, y);
    }
  }
  if (state === OUT && r.state === BACK) {
    if (r.held) {
      GRAB_SOUND[r.held.kind]();
      const [x, y] = clawTip(r);
      fx.grab(now, r.held, x, y);
    } else if (r.event?.[0] !== r.tick) sfx.clank();
  }
  if (state === BACK && r.state === IDLE && held?.kind === ROCK) {
    sfx.rock();
    fx.dud(now, ...clawTip(r));
  }
  if (slow && r.tick >= r.slowUntil) sfx.recover();
  if (r.endTick && r.tick === r.endTick - FAST_TICKS + 1) {
    sfx.alarm();
    fx.faster(now);
  }
}

/** Applies one input (the player's or a replayed one) with its sound and effects. */
function act(r: Run, a: number): void {
  const held = r.held;
  const ev = r.event;
  const state = r.state;
  applyInput(r, a);
  if (a === FIRE && state === IDLE && r.state === OUT) sfx.fire();
  if (r.event !== ev && r.event?.[1] === CUT_EVENT) {
    sfx.cut();
    fx.cut(performance.now(), held, r.event[3], r.event[4]);
  }
}

/** Winch clicks while reeling in, and dust behind a load still under the surface. */
function reelFx(r: Run, now: number): void {
  if (r.state !== BACK) return;
  const speed = reelSpeed(r);
  if (r.tick < r.slowUntil) {
    // The slowed winch groans and smokes.
    if (now >= nextStrain) {
      sfx.strain();
      nextStrain = now + 650;
    }
    if (now >= nextSmoke) {
      fx.smoke(now, PIVOT_X + 82, PIVOT_Y + 28);
      nextSmoke = now + 90;
    }
  }
  if (now >= nextClick) {
    sfx.reel(speed < 4);
    nextClick = now + Math.max(60, 500 / speed);
  }
  const [x, y] = clawTip(r);
  if (r.held && y > PIVOT_Y + 70 && now >= nextDust) {
    fx.trail(now, x, y);
    nextDust = now + (speed < 4 ? 70 : 140);
  }
}

/** Records and applies one input at the current tick. */
function press(action: number): void {
  const r = run;
  if (!r || !started || stopped || watching || runOver(r)) return;
  if (action === FIRE ? r.state !== IDLE : !(r.state === BACK && r.held)) return;
  inputs.push([r.tick, action]);
  act(r, action);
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

function update(now: number): void {
  const r = run;
  if (!r || !started || stopped || runOver(r)) return;
  if (watching) return replay(now);
  const target = Math.floor((now - startedAt) / TICK_MS);
  while (r.tick < target && !runOver(r)) {
    if (r.tick < autoUntil) {
      const a = autopilot(r);
      if (a >= 0) press(a);
    }
    tick(r);
  }
  if (runOver(r)) {
    sfx.goal();
    fx.goal(now, VIEW_W);
    sendToHost({ type: 'arena:finish', moves: inputs });
    sent = inputs.length;
  } else flush();
}

/** Spectating: steps the watched run up to the judged tick, a fixed lag behind the clock so it moves smoothly. */
function replay(now: number): void {
  const r = run!;
  const target = Math.floor(pace((now - startedAt) / TICK_MS, feedTick));
  if (target - r.tick > WATCH_SKIP_TICKS) applied = advance(r, inputs, applied, target - 1);
  while (r.tick < target && !runOver(r)) {
    while (applied < inputs.length && inputs[applied][0] <= r.tick) act(r, inputs[applied++][1]);
    tick(r);
  }
  if (runOver(r) && r.doneAt === r.tick) {
    sfx.goal();
    fx.goal(now, VIEW_W);
  }
}

// ---------------------------------------------------------------- input
const KEYS: Record<string, number> = { Space: FIRE, ArrowDown: FIRE, KeyS: FIRE, ArrowUp: CUT, KeyW: CUT };
window.addEventListener('keydown', (e) => {
  const a = KEYS[e.code];
  if (a === undefined) return;
  e.preventDefault();
  if (!e.repeat) press(a);
});
// A tap anywhere on the mine drops the hook.
ui.canvas.addEventListener('pointerdown', () => press(FIRE));
for (const [id, a] of [['btnFire', FIRE], ['btnCut', CUT]] as const) {
  $<HTMLButtonElement>(id).addEventListener('pointerdown', (e) => {
    e.preventDefault();
    press(a);
  });
}

// ---------------------------------------------------------------- frame
function frame(now: number): void {
  update(now);
  const r = run;
  if (r && started && !runOver(r)) reelFx(r, now);
  if (r) ui.timer.textContent = formatTime(started ? (r.doneAt >= 0 ? r.doneAt : r.tick) * TICK_MS : 0);
  const dpr = devicePixelRatio || 1;
  const cw = ui.canvas.clientWidth;
  const ch = ui.canvas.clientHeight;
  if (ui.canvas.width !== Math.round(cw * dpr) || ui.canvas.height !== Math.round(ch * dpr)) {
    ui.canvas.width = Math.round(cw * dpr);
    ui.canvas.height = Math.round(ch * dpr);
  }
  if (r) draw(ctx, r, cw, ch, dpr, now, { points: t('stack.points'), slow: t('hook.slow'), faster: t('hook.faster') }, fx);
  requestAnimationFrame(frame);
}

followLang();
if (watching) document.querySelector('footer.dock')?.setAttribute('hidden', '');
onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.seed, m.goal, m.limit);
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
    __hook: {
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
