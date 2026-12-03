import { generateLevel } from './core/generator.ts';
import { isBoltDone, topRun } from './core/rules.ts';
import { solve } from './core/solver.ts';
import { DIFF_KEYS, DIFFS, type DiffKey } from './core/types.ts';
import { onHostMessage, parseParams, randomSeed, sendToHost } from './embed.ts';
import { Game, type TapResult } from './game.ts';
import { Animator } from './render/animate.ts';
import { Board } from './render/Board.ts';
import { slotY } from './render/geometry.ts';
import { Stage } from './render/Stage.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const params = parseParams(location.search);
const ui = {
  diffs: $<HTMLDivElement>('diffs'),
  timer: $<HTMLDivElement>('timer'),
  undo: $<HTMLButtonElement>('btn-undo'),
  restart: $<HTMLButtonElement>('btn-restart'),
  newLevel: $<HTMLButtonElement>('btn-new'),
  gate: $<HTMLDivElement>('gate'),
  start: $<HTMLButtonElement>('btn-start'),
  gateWait: $<HTMLParagraphElement>('gate-wait'),
  win: $<HTMLDivElement>('win'),
  winTime: $<HTMLElement>('win-time'),
  winMoves: $<HTMLElement>('win-moves'),
  winNew: $<HTMLButtonElement>('btn-win-new'),
};

const stage = new Stage($<HTMLCanvasElement>('stage'));
const board = new Board(stage);
const animator = new Animator(board);
stage.onResize = () => {
  animator.finish();
  board.layout();
};

let game: Game;
let winTimer = 0;

function formatTime(ms: number): string {
  const tenths = Math.floor(ms / 100);
  const m = Math.floor(tenths / 600);
  const s = Math.floor(tenths / 10) % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${tenths % 10}`;
}

function refreshButtons(): void {
  const playing = game.phase === 'playing';
  ui.undo.disabled = !playing || (game.history.length === 0 && game.selected === null);
  ui.restart.disabled = !playing || game.history.length === 0;
}

function syncDoneRings(): void {
  game.state.forEach((b, i) => board.setDone(i, isBoltDone(b, game.cap)));
  board.setSelected(game.selected);
}

function load(diff: DiffKey, seed: number): void {
  animator.finish();
  clearTimeout(winTimer);
  game = new Game(generateLevel(diff, seed));
  board.build(game.state, game.cap);
  board.setNutsVisible(false);
  board.setSelected(null);
  ui.gate.hidden = false;
  ui.win.hidden = true;
  for (const b of ui.diffs.querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.diff === diff));
  refreshButtons();
  sendToHost({ type: 'nutsort:ready', diff, seed });
}

function start(): void {
  if (game.phase !== 'pending') return;
  game.start();
  ui.gate.hidden = true;
  animator.reveal();
  refreshButtons();
  sendToHost({ type: 'nutsort:start', diff: game.level.diff, seed: game.level.seed });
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
      break;
    case 'ignored':
      return;
  }
  board.setSelected(game.selected);
  refreshButtons();
}

function onWin(): void {
  const elapsedMs = game.elapsedMs();
  const { diff, seed } = game.level;
  sendToHost({ type: 'nutsort:finish', diff, seed, moves: game.moves(), elapsedMs });
  ui.winTime.textContent = formatTime(elapsedMs);
  ui.winMoves.textContent = String(game.history.length);
  winTimer = window.setTimeout(() => (ui.win.hidden = false), 850);
}

function undo(): void {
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
}

function restart(): void {
  animator.finish();
  game.restart();
  board.build(game.state, game.cap);
  syncDoneRings();
  refreshButtons();
}

// Difficulty selector.
for (const key of DIFF_KEYS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.role = 'radio';
  b.dataset.diff = key;
  b.textContent = DIFFS[key].label;
  b.addEventListener('click', () => load(key, randomSeed()));
  ui.diffs.append(b);
}

if (params.embed) {
  // The host starts everyone at once; a player must not be able to start early.
  ui.start.hidden = true;
  ui.gateWait.hidden = false;
  ui.diffs.hidden = true;
  ui.newLevel.hidden = true;
  ui.winNew.hidden = true;
}

stage.renderer.domElement.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  animator.finish();
  const sel = game.selected;
  const lifted = sel === null ? null : { bolt: sel, count: topRun(game.state[sel]).count };
  const i = board.boltIndexAt(e.clientX, e.clientY, lifted);
  if (i !== null) show(game.tap(i));
});
ui.start.addEventListener('click', start);
ui.undo.addEventListener('click', undo);
ui.restart.addEventListener('click', restart);
ui.newLevel.addEventListener('click', () => load(game.level.diff, randomSeed()));
ui.winNew.addEventListener('click', () => load(game.level.diff, randomSeed()));

onHostMessage((m) => {
  if (m.type === 'nutsort:load') load(m.diff, m.seed);
  else start();
});

const tick = () => {
  ui.timer.textContent = formatTime(game.elapsedMs());
  requestAnimationFrame(tick);
};

load(params.diff, params.seed ?? randomSeed());
tick();

if (params.debug) {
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
