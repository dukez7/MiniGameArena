import { generateLevel } from './core/generator.ts';
import { isBoltDone, topRun } from './core/rules.ts';
import { solve } from './core/solver.ts';
import { DIFFS, type DiffKey } from './core/types.ts';
import { onHostMessage, sendToHost } from '../shared/embed.ts';
import { Game, type TapResult } from './game.ts';
import { Animator } from './render/animate.ts';
import { Board } from './render/Board.ts';
import { slotY } from './render/geometry.ts';
import { Stage } from './render/Stage.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const debug = new URLSearchParams(location.search).has('debug');
const ui = {
  timer: $<HTMLDivElement>('timer'),
  progress: $<HTMLElement>('progress'),
  undo: $<HTMLButtonElement>('btn-undo'),
  restart: $<HTMLButtonElement>('btn-restart'),
  gate: $<HTMLDivElement>('gate'),
  win: $<HTMLDivElement>('win'),
  winTime: $<HTMLElement>('win-time'),
  winMoves: $<HTMLElement>('win-moves'),
};

const stage = new Stage($<HTMLCanvasElement>('stage'));
const board = new Board(stage);
const animator = new Animator(board);
stage.onResize = () => {
  animator.finish();
  board.layout();
};

let game: Game | null = null;
let winTimer = 0;
/** Set by the arena when time is up or the round closed; blocks all input. */
let stopped = false;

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
  clearTimeout(winTimer);
  stopped = false;
  game = new Game(generateLevel(diff, seed));
  board.build(game.state, game.cap);
  board.setNutsVisible(false);
  board.setSelected(null);
  ui.gate.hidden = false;
  ui.win.hidden = true;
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
      break;
    case 'deselect':
      animator.drop(r.bolt, r.count);
      break;
    case 'invalid':
      animator.shake(r.to);
      break;
    case 'move':
      animator.transfer(r.from, r.to, r.count, r.lifted);
      if (r.completed) animator.complete(r.to);
      if (r.won) onWin();
      else reportProgress();
      break;
    case 'ignored':
      return;
  }
  board.setSelected(game?.selected ?? null);
  refreshButtons();
}

function onWin(): void {
  if (!game) return;
  const elapsedMs = game.elapsedMs();
  sendToHost({ type: 'arena:finish', moves: game.moves() });
  ui.winTime.textContent = formatTime(elapsedMs);
  ui.winMoves.textContent = String(game.history.length);
  winTimer = window.setTimeout(() => (ui.win.hidden = false), 850);
}

function undo(): void {
  if (!game || stopped) return;
  animator.finish();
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
  if (!game || stopped) return;
  animator.finish();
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
  if (e.button !== 0 || !game || stopped) return;
  animator.finish();
  const sel = game.selected;
  const lifted = sel === null ? null : { bolt: sel, count: topRun(game.state[sel]).count };
  const i = board.boltIndexAt(e.clientX, e.clientY, lifted);
  if (i !== null) show(game.tap(i));
});
ui.undo.addEventListener('click', undo);
ui.restart.addEventListener('click', restart);

onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.diff, m.seed);
  else if (m.type === 'arena:start') start();
  else stop();
});

const tick = () => {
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
