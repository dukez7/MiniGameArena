// Sky Tower page: embed-only controller around the shared simulation; scene.ts draws it.
import type { DiffKey } from '../liquid/core/types.ts';
import { isWatched, onHostMessage, sendToHost, WATCH_SKIP_TICKS, WATCHED_SEND_MS, watchMode, watchPace } from '../shared/embed.ts';
import { followLang, t } from '../shared/i18n.ts';
import { advance, applyInput, autopilot, createRun, DROP, height, RESTART, runOver, step, TICK_MS, type Drop, type Input, type Run } from './core/sim.ts';
import { TowerScene } from './scene.ts';
import { sfx } from './sfx.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const debug = new URLSearchParams(location.search).has('debug');
const watching = watchMode();
const ui = {
  board: $('board'),
  gate: $('gate'),
  timer: $('timer'),
  height: $('height'),
  goal: $('goal'),
  bar: $('bar'),
  barFill: $('barFill'),
  perfect: $('perfect'),
  perfectText: $('perfectText'),
  combo: $('combo'),
  missed: $('missed'),
  restart: $<HTMLButtonElement>('btnRestart'),
};
const view = new TowerScene($<HTMLCanvasElement>('stage'));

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
/** What the page has already shown: the last drop and the rebuild count. */
let seenDrop: Drop | null = null;
let seenTries = 0;
/** Debug only: the autopilot plays until this tick (e2e). */
let autoUntil = -1;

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
  seenDrop = null;
  seenTries = 0;
  ui.gate.hidden = false;
  ui.bar.hidden = !goal;
  ui.restart.hidden = !goal;
  view.reset(run);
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

/** Shows what changed in the run since the last frame: a rebuild, a drop's effects and sounds. */
function show(now: number): void {
  const r = run!;
  if (r.tries !== seenTries) {
    seenTries = r.tries;
    seenDrop = r.last;
    sfx.rebuild();
    view.reset(r);
  }
  if (r.last && r.last !== seenDrop) {
    seenDrop = r.last;
    view.drop(r, now);
    if (r.dead) sfx.miss();
    else if (r.doneAt >= 0) sfx.goal();
    else if (r.last.perfect) sfx.perfect(r.combo);
    else sfx.cut();
    if (r.last.perfect && !r.dead) {
      ui.perfectText.textContent = t('tower.perfect');
      ui.combo.textContent = r.combo > 1 ? `×${r.combo}` : '';
      ui.perfect.hidden = false;
      ui.perfect.classList.remove('pop');
      void ui.perfect.offsetWidth;
      ui.perfect.classList.add('pop');
    }
  }
  view.sync(r);
  ui.height.textContent = String(height(r));
  ui.goal.textContent = r.goal ? t('tower.goal', { n: r.goal }) : '';
  if (r.goal) ui.barFill.style.width = `${Math.min(100, (height(r) / r.goal) * 100)}%`;
  ui.missed.hidden = !(r.dead && r.goal && r.doneAt < 0);
  ui.restart.disabled = ui.missed.hidden || watching;
}

/** Records and applies one input at the current tick. */
function press(action: number): void {
  const r = run;
  if (!r || !started || stopped || watching || runOver(r)) return;
  if (action === DROP ? r.dead : !r.dead || !r.goal) return;
  inputs.push([r.tick, action]);
  applyInput(r, action);
  // A drop can reach the goal or end a one-life run at once; update() skips a run that is over, so report it here.
  if (runOver(r)) over();
  else flush(true);
}

/** Tap, Space, the drop button: drop, or rebuild after a miss. */
const act = () => press(run?.dead ? RESTART : DROP);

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
      if (r.dead) {
        if (r.tick - r.deadTick >= 30) press(RESTART);
      } else if (autopilot(r)) press(DROP);
    }
    if (runOver(r)) break;
    step(r);
  }
  if (runOver(r)) over();
  else flush();
}

/** Spectating: steps the watched run up to the judged tick, a fixed lag behind the clock so it moves smoothly. */
function replay(now: number): void {
  const r = run!;
  const target = Math.floor(pace((now - startedAt) / TICK_MS, feedTick));
  if (target - r.tick > WATCH_SKIP_TICKS) applied = advance(r, inputs, applied, target - 1);
  while (r.tick < target && !runOver(r)) applied = advance(r, inputs, applied, r.tick + 1);
}

// ---------------------------------------------------------------- input
const ACT_KEYS = new Set(['Space', 'ArrowDown', 'Enter', 'NumpadEnter']);
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (ACT_KEYS.has(e.code)) {
    e.preventDefault();
    act();
  } else if (e.code === 'KeyR') press(RESTART);
});
ui.board.addEventListener('pointerdown', (e) => {
  if (e.button === 0) act();
});
$('btnDrop').addEventListener('pointerdown', (e) => {
  if (e.button === 0) act();
});
ui.restart.addEventListener('click', () => press(RESTART));

// ---------------------------------------------------------------- frame
function frame(now: number): void {
  update(now);
  if (run) {
    const r = run;
    show(now);
    ui.timer.textContent = formatTime(started ? (runOver(r) ? (r.doneAt >= 0 ? r.doneAt : r.deadTick) : r.tick) * TICK_MS : 0);
    view.render(r, now);
  }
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
    __tower: {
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
