import './style.css';
import { isWatched, onHostMessage, sendPointer, sendToHost, watchMode } from '../shared/embed.ts';
import { followLang } from '../shared/i18n.ts';
import { sfx } from './audio/sfx.ts';
import { generateLevel } from './core/generator.ts';
import { applyPour, cloneState, isSolved, isTubeDone, pourAmount, undoPour } from './core/rules.ts';
import { DIFFS, type DiffKey, type Move, type State } from './core/types.ts';
import { Scene } from './render/Scene.ts';

followLang();

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = {
  board: $('board'),
  timer: $('timer'),
  moves: $('moves'),
  progress: $('progress'),
  gate: $('gate'),
  btnUndo: $<HTMLButtonElement>('btnUndo'),
  btnRestart: $<HTMLButtonElement>('btnRestart'),
  btnSound: $<HTMLButtonElement>('btnSound'),
};

function formatTime(ms: number): string {
  const t = Math.max(0, ms);
  const m = Math.floor(t / 60000);
  const s = Math.floor((t % 60000) / 1000);
  const d = Math.floor((t % 1000) / 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
}

interface HistoryEntry {
  a: number;
  b: number;
  n: number;
}

const game = {
  diff: 'easy' as DiffKey,
  cap: 4,
  initial: [] as State,
  state: [] as State,
  moves: [] as Move[],
  history: [] as HistoryEntry[],
  selected: null as number | null,
  /** Puzzle loaded, waiting for arena:start. */
  pending: true,
  won: false,
  /** Time up or round closed: input blocked for good. */
  stopped: false,
  startedAt: 0,
  endedAt: 0,
  /** Bumped on every load so stale animation callbacks can be ignored. */
  token: 0,
};

const scene = new Scene();
const watching = watchMode();
const locked = () => watching || game.pending || game.won || game.stopped;
/** Spectating: the watched player's moves still to play on this board. */
let watchQueue: Move[] = [];
/** Spectating: the tube the watched player has picked up (-1: none). Playing: the one last told to spectators. */
let watchSel = -1;
let sharedSel = -1;

/** Tells spectators which tube this player holds up, when it changes. */
function shareSel(): void {
  const s = game.selected ?? -1;
  if (s === sharedSel || !isWatched()) return;
  sharedSel = s;
  sendPointer([s]);
}

/** Spectating: lifts the tube the watched player holds, once the board is idle. */
function watchSelect(): void {
  if (watchQueue.length || game.pending || game.won || game.stopped || scene.animating) return;
  const want = watchSel >= 0 && watchSel < game.state.length && canSelect(watchSel) ? watchSel : null;
  if (game.selected === want) return;
  deselect();
  if (want === null) return;
  game.selected = want;
  scene.select(want, true);
  sfx.select();
}

/** Spectating: a new move list; plays the new moves if it only adds some, else (undo, restart) rebuilds the board. */
function watchFeed(list: Move[]): void {
  const shown = [...game.moves, ...watchQueue];
  if (list.length >= shown.length && shown.every(([a, b], i) => list[i][0] === a && list[i][1] === b)) {
    watchQueue.push(...list.slice(shown.length));
    return;
  }
  watchQueue = [];
  watchRebuild(list);
}

function watchRebuild(list: Move[]): void {
  game.token++;
  game.state = cloneState(game.initial);
  game.history = list.map(([a, b]) => ({ a, b, n: applyPour(game.state, a, b, game.cap) }));
  game.moves = list.map(([a, b]) => [a, b]);
  game.selected = null;
  if (!game.pending) scene.setState(game.state, game.cap);
  updateHud();
}

function watchNext(): void {
  if (!watchQueue.length || game.pending || game.won || game.stopped || scene.animating) return;
  // A backlog (frame opened mid-round) is set at once; only the latest pour is animated.
  if (watchQueue.length > 1) watchRebuild([...game.moves, ...watchQueue.splice(0, watchQueue.length - 1)]);
  const [a, b] = watchQueue.shift()!;
  // The tube already held up pours from where it is, as on the player's screen.
  if (game.selected === a) game.selected = null;
  else deselect();
  watchSel = -1;
  void doPour(a, b);
}

function doneCount(): number {
  return game.state.filter((t) => isTubeDone(t, game.cap)).length;
}

function updateHud(): void {
  el.moves.textContent = String(game.moves.length);
  el.progress.textContent = `${doneCount()}/${DIFFS[game.diff].colors}`;
  el.btnUndo.disabled = locked() || game.history.length === 0;
  el.btnRestart.disabled = locked() || game.history.length === 0;
  el.gate.hidden = !game.pending;
}

function load(diff: DiffKey, seed: number): void {
  const lvl = generateLevel(diff, seed);
  Object.assign(game, {
    diff,
    cap: lvl.cap,
    initial: lvl.tubes,
    state: cloneState(lvl.tubes),
    moves: [],
    history: [],
    selected: null,
    pending: true,
    won: false,
    stopped: false,
    startedAt: 0,
    endedAt: 0,
  });
  game.token++;
  watchQueue = [];
  // Empty tubes until start: the puzzle must not be readable before the clock runs.
  scene.setState(
    game.state.map(() => []),
    game.cap,
  );
  updateHud();
}

function start(): void {
  if (!game.pending || game.stopped) return;
  game.pending = false;
  game.startedAt = performance.now();
  scene.setState(game.state, game.cap);
  updateHud();
}

function stop(): void {
  game.stopped = true;
  game.endedAt = game.endedAt || performance.now();
  deselect();
  updateHud();
}

function reportProgress(): void {
  if (!locked()) sendToHost({ type: 'arena:progress', moves: game.moves.slice() });
}

function canSelect(i: number): boolean {
  const t = game.state[i];
  return t.length > 0 && !isTubeDone(t, game.cap);
}

function deselect(): void {
  if (game.selected !== null) scene.select(game.selected, false);
  game.selected = null;
}

function selectOrReject(i: number): void {
  if (canSelect(i)) {
    game.selected = i;
    scene.select(i, true);
    sfx.select();
  } else {
    scene.views[i]?.shake();
    sfx.deny();
  }
}

function onTap(i: number): void {
  if (locked()) return;
  const view = scene.views[i];
  if (!view || view.busy) return;
  const sel = game.selected;
  if (sel === null) return selectOrReject(i);
  if (sel === i) return deselect();
  if (pourAmount(game.state, sel, i, game.cap) > 0) {
    game.selected = null;
    void doPour(sel, i);
    return;
  }
  deselect();
  selectOrReject(i);
}

async function doPour(a: number, b: number): Promise<void> {
  const token = game.token;
  const n = applyPour(game.state, a, b, game.cap);
  game.moves.push([a, b]);
  game.history.push({ a, b, n });
  updateHud();
  sfx.pour(0.28 + 0.16 * n);
  const solved = isSolved(game.state, game.cap);
  // Report before the animation so the server sees the move at the time it was made.
  if (solved) sendToHost({ type: 'arena:finish', moves: game.moves.slice() });
  else reportProgress();

  await scene.pour(a, b, n, { src: game.state[a].slice(), dst: game.state[b].slice() });
  if (token !== game.token) return;
  if (isTubeDone(game.state[b], game.cap)) {
    scene.completeTube(b);
    sfx.complete();
  }
  updateHud();
  if (solved && !game.won) win();
}

function undo(): void {
  if (locked() || scene.animating || game.history.length === 0) return;
  const h = game.history.pop()!;
  undoPour(game.state, h.a, h.b, h.n);
  game.moves.pop();
  game.selected = null;
  scene.setState(game.state, game.cap);
  updateHud();
  reportProgress();
}

/** Resets the board; the clock keeps running. */
function restart(): void {
  if (locked() || scene.animating) return;
  game.state = cloneState(game.initial);
  game.moves = [];
  game.history = [];
  game.selected = null;
  scene.setState(game.state, game.cap);
  updateHud();
  reportProgress();
}

function win(): void {
  game.won = true;
  game.endedAt = performance.now();
  deselect();
  scene.celebrate();
  sfx.win();
  updateHud();
}

function tickTimer(): void {
  if (watching) {
    watchNext();
    watchSelect();
  } else shareSel();
  const end = game.won || game.stopped ? game.endedAt : performance.now();
  el.timer.textContent = formatTime(game.pending ? 0 : end - game.startedAt);
  requestAnimationFrame(tickTimer);
}

function syncSound(): void {
  el.btnSound.classList.toggle('off', sfx.muted);
}

el.btnUndo.addEventListener('click', undo);
el.btnRestart.addEventListener('click', restart);
el.btnSound.addEventListener('click', () => {
  sfx.toggle();
  syncSound();
});
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'z') undo();
  else if (k === 'r') restart();
  else if (k === 'm') el.btnSound.click();
  else if (k === 'escape') deselect();
});

async function boot(): Promise<void> {
  await scene.init(el.board);
  scene.onTap = onTap;
  if (new URLSearchParams(location.search).has('debug')) {
    // Test hook: lets automated checks read state and tube positions.
    const { solve } = await import('./core/solver.ts');
    Object.assign(window, { __clt: { game, scene, solve } });
  }
  if (watching) document.querySelector('footer.dock')?.setAttribute('hidden', '');
  syncSound();
  tickTimer();
  updateHud();
  // Listen only once the scene exists, then tell the arena it can send the puzzle.
  onHostMessage((m) => {
    if (m.type === 'arena:load') load(m.diff, m.seed);
    else if (m.type === 'arena:start') start();
    else if (m.type === 'arena:feed') watchFeed(m.moves);
    else if (m.type === 'arena:pointer') watchSel = Number.isInteger(m.p[0]) ? m.p[0] : -1;
    else if (m.type === 'arena:stop') stop();
  });
  sendToHost({ type: 'arena:ready' });
}

void boot();
