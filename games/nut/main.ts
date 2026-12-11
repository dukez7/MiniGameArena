import { generateLevel } from './core/generator.ts';
import { isBoltDone, topRun } from './core/rules.ts';
import { solve } from './core/solver.ts';
import { DIFFS, type DiffKey, type Move } from './core/types.ts';
import { isWatched, onHostMessage, sendPointer, sendToHost, watchMode } from '../shared/embed.ts';
import { followLang } from '../shared/i18n.ts';
import { Game, type TapResult } from './game.ts';
import { Animator } from './render/animate.ts';
import { Board } from './render/Board.ts';
import { slotY } from './render/geometry.ts';
import { Stage } from './render/Stage.ts';
import { sfx } from './sfx.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const debug = new URLSearchParams(location.search).has('debug');
const ui = {
  timer: $<HTMLDivElement>('timer'),
  progress: $<HTMLElement>('progress'),
  undo: $<HTMLButtonElement>('btn-undo'),
  restart: $<HTMLButtonElement>('btn-restart'),
  gate: $<HTMLDivElement>('gate'),
};

const stage = new Stage($<HTMLCanvasElement>('stage'));
const board = new Board(stage);
const animator = new Animator(board);
stage.onResize = () => {
  animator.finish();
  board.layout();
};

let game: Game | null = null;
/** Set by the arena when time is up or the round closed; blocks all input. */
let stopped = false;
const watching = watchMode();
/** Spectating: the watched player's moves still to play here, and when the next one may start. */
let watchQueue: Move[] = [];
let watchAt = 0;
/** Spectating: the bolt the watched player has lifted nuts from (-1: none). Playing: the one last told to spectators. */
let watchSel = -1;
let sharedSel = -1;

/** Tells spectators which bolt this player has lifted nuts from, when it changes. */
function shareSel(): void {
  const s = game?.selected ?? -1;
  if (s === sharedSel || !isWatched()) return;
  sharedSel = s;
  sendPointer([s]);
}

/** Spectating: lifts the nuts the watched player holds up, when no move is waiting. */
function watchSelect(): void {
  if (!game || game.phase !== 'playing' || stopped || watchQueue.length) return;
  const want = watchSel >= 0 && watchSel < game.state.length ? watchSel : null;
  if (game.selected === want) return;
  if (game.selected !== null) show(game.tap(game.selected));
  if (want !== null) show(game.tap(want));
  // An empty or finished bolt can't be lifted: don't try again every frame.
  if (game.selected !== want) watchSel = -1;
}

/** Spectating: a new move list; plays the new moves if it only adds some, else (undo, restart) rebuilds the board. */
function watchFeed(list: Move[]): void {
  const shown = [...(game?.moves() ?? []), ...watchQueue];
  if (list.length >= shown.length && shown.every(([a, b], i) => list[i][0] === a && list[i][1] === b)) {
    watchQueue.push(...list.slice(shown.length));
    return;
  }
  watchQueue = list.slice();
  if (game?.phase !== 'playing') return;
  watchQueue = [];
  watchRebuild(list);
}

function watchRebuild(list: Move[]): void {
  if (!game) return;
  animator.finish();
  game.restart();
  for (const [a, b] of list) {
    game.tap(a);
    game.tap(b);
  }
  board.build(game.state, game.cap);
  syncDoneRings();
  refreshButtons();
}

function watchNext(now: number): void {
  if (game?.phase !== 'playing' || stopped || !watchQueue.length || now < watchAt) return;
  watchAt = now + 450;
  // A backlog (frame opened mid-round) is set at once; only the latest move is animated.
  if (watchQueue.length > 1) watchRebuild([...game.moves(), ...watchQueue.splice(0, watchQueue.length - 1)]);
  const [a, b] = watchQueue.shift()!;
  animator.finish();
  // Nuts already held up over `a` go from there, as on the player's screen.
  if (game.selected !== null && game.selected !== a) show(game.tap(game.selected));
  if (game.selected !== a) show(game.tap(a));
  show(game.tap(b));
  watchSel = -1;
}

function formatTime(ms: number): string {
  const tenths = Math.floor(ms / 100);
  const m = Math.floor(tenths / 600);
  const s = Math.floor(tenths / 10) % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}

function refreshButtons(): void {
  if (!game) return;
  const g = game;
  ui.progress.textContent = `${g.state.filter((b) => isBoltDone(b, g.cap)).length}/${DIFFS[g.level.diff].colors}`;
  const playing = game.phase === 'playing' && !stopped;
  ui.undo.disabled = !playing || (game.history.length === 0 && game.selected === null);
  ui.restart.disabled = !playing || game.history.length === 0;
}

function syncDoneRings(): void {
  if (!game) return;
  const g = game;
  g.state.forEach((b, i) => board.setDone(i, isBoltDone(b, g.cap)));
  board.setSelected(game.selected);
}

function reportProgress(): void {
  if (game?.phase === 'playing') sendToHost({ type: 'arena:progress', moves: game.moves() });
}

function load(diff: DiffKey, seed: number): void {
  animator.finish();
  stopped = false;
  watchQueue = [];
  game = new Game(generateLevel(diff, seed));
  board.build(game.state, game.cap);
  board.setNutsVisible(false);
  board.setSelected(null);
  ui.gate.hidden = false;
  refreshButtons();
}

function start(): void {
  if (!game || game.phase !== 'pending') return;
  game.start();
  ui.gate.hidden = true;
  animator.reveal();
  refreshButtons();
}

function show(r: TapResult): void {
  switch (r.kind) {
    case 'select':
      animator.lift(r.bolt, r.count);
      sfx.lift();
      break;
    case 'deselect':
      animator.drop(r.bolt, r.count);
      sfx.drop();
      break;
    case 'invalid':
      animator.shake(r.to);
      sfx.deny();
      break;
    case 'move':
      animator.transfer(r.from, r.to, r.count, r.lifted);
      sfx.move(r.count);
      if (r.completed) {
        animator.complete(r.to);
        sfx.complete();
      }
      if (r.won) sfx.win();
      if (r.won) onWin();
      else reportProgress();
      break;
    case 'ignored':
      return;
  }
  board.setSelected(game?.selected ?? null);
  refreshButtons();
}

// The arena shows the finished card (rank, time) over the board.
function onWin(): void {
  if (!game) return;
  sendToHost({ type: 'arena:finish', moves: game.moves() });
}

function undo(): void {
  if (!game || stopped || watching) return;
  animator.finish();
  sfx.undo();
  const { deselected, reverted } = game.undo();
  if (deselected?.kind === 'deselect' && reverted && deselected.bolt === reverted.to) {
    // The nuts to send back are already hovering above `to`.
    animator.transfer(reverted.to, reverted.from, reverted.count, deselected.count);
  } else {
    if (deselected) show(deselected);
    if (reverted) animator.moveFromRest(reverted.to, reverted.from, reverted.count);
  }
  syncDoneRings();
  refreshButtons();
  reportProgress();
}

function restart(): void {
  if (!game || stopped || watching) return;
  animator.finish();
  sfx.undo();
  game.restart();
  board.build(game.state, game.cap);
  syncDoneRings();
  refreshButtons();
  reportProgress();
}

function stop(): void {
  stopped = true;
  animator.finish();
  refreshButtons();
}

stage.renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !game || stopped || watching) return;
  animator.finish();
  const sel = game.selected;
  const lifted = sel === null ? null : { bolt: sel, count: topRun(game.state[sel]).count };
  const i = board.boltIndexAt(e.clientX, e.clientY, lifted);
  if (i !== null) show(game.tap(i));
});
ui.undo.addEventListener('click', undo);
ui.restart.addEventListener('click', restart);

followLang();
onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.diff, m.seed);
  else if (m.type === 'arena:start') start();
  else if (m.type === 'arena:feed') watchFeed(m.moves);
  else if (m.type === 'arena:pointer') watchSel = Number.isInteger(m.p[0]) ? m.p[0] : -1;
  else if (m.type === 'arena:stop') stop();
});

if (watching) document.querySelector('footer.dock')?.setAttribute('hidden', '');
const tick = () => {
  if (watching) {
    watchNext(performance.now());
    watchSelect();
  } else shareSel();
  if (game && !stopped) ui.timer.textContent = formatTime(game.elapsedMs());
  requestAnimationFrame(tick);
};

tick();
// The listener is registered above, so the arena may now send the puzzle.
sendToHost({ type: 'arena:ready' });

if (debug) {
  const hook = {
    board,
    stage,
    animator,
    solve,
    get game() {
      return game;
    },
    /** Client pixel position of bolt i, at the height of its second nut. */
    boltScreen(i: number) {
      const p = board.boltPosition(i);
      p.y = slotY(1);
      return stage.toClient(p);
    },
  };
  Object.assign(window, { __nut: hook });
}
