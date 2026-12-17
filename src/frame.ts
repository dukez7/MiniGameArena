// Hosts one game iframe and speaks the arena:* postMessage protocol with it.
import { GAMES, type DiffKey, type GameId, type Move } from '../games/registry.ts';
import { parseGameMsg, type GameMsg, type HostMsg, type Rect } from '../games/shared/embed.ts';
import type { Snap } from '../games/sumo/core/sim.ts';

export class GameFrame {
  private frame: HTMLIFrameElement | null = null;
  private puzzle: { diff: DiffKey; seed: number; goal: number; limit: number; image: string } | null = null;
  private wantStart = false;
  /** Jigsaw's tray spot, kept across rounds and sent to every new frame. */
  private trayAt: Rect = { x: 0, y: 0, w: 0, h: 0 };
  /** Fight rounds: who is who on the floor, sent before the first snapshot. */
  private names: string[] | null = null;
  private me = -1;
  /** performance.now() at the round's start, for the elapsed time sent with arena:start. */
  private startedAt = 0;
  private ready = false;
  /** arena:stop was sent for this round; it is sent once. */
  private stopped = false;
  /** Spectating: the watched player's inputs so far and the judged tick, replayed to a frame that loads late. */
  private watched: { moves: Move[]; tick: number } | null = null;
  /** Shared-world races: every racer's inputs and the event log, replayed to a frame that loads late. */
  private ghosts: { moves: Move[]; tick: number }[] = [];
  private worldEvents: number[][] = [];
  /** The round the ghosts belong to: a spectator switching players reloads the frame but keeps them. */
  private worldKey = '';
  /** Somebody watches this player: the game then reports more often and shares its pointer. */
  private seen = false;
  /** Identifies the loaded round so repeated room updates don't reload it. */
  key = '';

  private host: HTMLElement;
  private onMsg: (m: GameMsg) => void;

  constructor(host: HTMLElement, onMsg: (m: GameMsg) => void) {
    this.host = host;
    this.onMsg = onMsg;
    window.addEventListener('message', (e) => {
      if (!this.frame || e.source !== this.frame.contentWindow || e.origin !== location.origin) return;
      const m = parseGameMsg(e.data);
      if (!m) return;
      if (m.type === 'arena:ready') {
        // The game listens from now on: hand it the puzzle (and the go signal if already due).
        this.ready = true;
        this.post({ type: 'arena:tray', ...this.trayAt });
        if (this.puzzle) this.post({ type: 'arena:load', ...this.puzzle });
        if (this.names) this.post({ type: 'arena:roster', names: this.names, me: this.me });
        if (this.wantStart) this.postStart();
        if (this.watched) this.post({ type: 'arena:feed', from: 0, ...this.watched });
        this.ghosts.forEach((g, slot) => g && this.post({ type: 'arena:ghost', slot, from: 0, ...g }));
        if (this.worldEvents.length) this.post({ type: 'arena:events', events: this.worldEvents });
        if (this.seen) this.post({ type: 'arena:watched', on: true });
      } else this.onMsg(m);
    });
    // Keys pressed while the arena page has focus (after a click outside the game) still reach the game.
    const forward = (e: KeyboardEvent) => {
      const w = this.frame?.contentWindow;
      if (!w || (e.target as HTMLElement).closest?.('input, select, textarea')) return;
      const copy = new KeyboardEvent(e.type, { code: e.code, key: e.key, repeat: e.repeat, ctrlKey: e.ctrlKey, cancelable: true });
      if (!w.dispatchEvent(copy)) e.preventDefault();
    };
    window.addEventListener('keydown', forward);
    window.addEventListener('keyup', forward);
  }

  /** `image`: Xếp hình's photo URL; other games ignore it. */
  load(key: string, game: GameId, diff: DiffKey, seed: number, goal: number, limit: number, image = '', watch = false): void {
    this.destroy();
    this.key = key;
    this.round(key.split(':watch:')[0]);
    this.puzzle = { diff, seed, goal, limit, image };
    const f = document.createElement('iframe');
    f.className = 'game-frame';
    f.title = GAMES[game].label;
    f.src = GAMES[game].path + (new URLSearchParams(location.search).has('debug') ? '?debug' : '') + (watch ? '#watch' : '');
    if (watch) this.watched = { moves: [], tick: 0 };
    this.frame = f;
    this.host.append(f);
  }

  /** Starts the round in the game; `elapsedMs`: how long ago it started by the server's clock. */
  start(elapsedMs = 0): void {
    if (this.wantStart) return;
    this.wantStart = true;
    this.startedAt = performance.now() - Math.max(0, elapsedMs);
    this.frame?.contentWindow?.focus();
    if (this.ready) this.postStart();
  }

  private postStart(): void {
    this.post({ type: 'arena:start', elapsed: performance.now() - this.startedAt });
  }

  /** Fight rounds: names in blob order and this player's blob (-1: watching). */
  roster(names: string[], me: number): void {
    if (this.names && this.me === me && this.names.join('\n') === names.join('\n')) return;
    [this.names, this.me] = [names, me];
    if (this.ready) this.post({ type: 'arena:roster', names, me });
  }

  winner(i: number): void {
    if (this.ready) this.post({ type: 'arena:winner', i });
  }

  state(s: Snap): void {
    if (this.ready) this.post({ type: 'arena:state', s });
  }

  /** Spectating: inputs `moves` of the watched player starting at index `from`. */
  feed(from: number, moves: Move[], tick: number): void {
    const w = this.watched;
    if (!w || from > w.moves.length) return;
    w.moves.splice(from, Infinity, ...moves);
    w.tick = tick;
    if (this.ready) this.post({ type: 'arena:feed', from, moves, tick });
  }

  /** Ghost messages may arrive before the round's frame loads, so they are kept per round, not per frame. */
  round(key: string): void {
    if (key === this.worldKey) return;
    this.worldKey = key;
    this.ghosts = [];
    this.worldEvents = [];
  }

  /** Shared-world races: racer `slot`'s inputs from index `from`. */
  ghost(slot: number, from: number, moves: Move[], tick: number): void {
    const g = (this.ghosts[slot] ??= { moves: [], tick: 0 });
    if (from > g.moves.length) return;
    g.moves.splice(from, Infinity, ...moves);
    g.tick = tick;
    if (this.ready) this.post({ type: 'arena:ghost', slot, from, moves, tick });
  }

  /** Shared-world races: the room's whole event log. */
  events(events: number[][]): void {
    this.worldEvents = events;
    if (this.ready) this.post({ type: 'arena:events', events });
  }

  /** Racing: whether anybody watches this player now. */
  setWatched(on: boolean): void {
    if (on === this.seen) return;
    this.seen = on;
    if (this.ready) this.post({ type: 'arena:watched', on });
  }

  /** Spectating: the watched player's pointer. */
  pointer(p: number[]): void {
    if (this.ready && this.watched) this.post({ type: 'arena:pointer', p });
  }

  tray(r: Rect): void {
    const a = this.trayAt;
    if (a.x === r.x && a.y === r.y && a.w === r.w && a.h === r.h) return;
    this.trayAt = r;
    if (this.ready) this.post({ type: 'arena:tray', ...r });
  }

  stop(): void {
    if (!this.ready || this.stopped) return;
    this.stopped = true;
    this.post({ type: 'arena:stop' });
  }

  destroy(): void {
    this.frame?.remove();
    this.frame = null;
    this.puzzle = null;
    this.names = null;
    this.watched = null;
    this.me = -1;
    this.wantStart = false;
    this.ready = false;
    this.stopped = false;
    this.seen = false;
    this.key = '';
  }

  private post(m: HostMsg): void {
    this.frame?.contentWindow?.postMessage(m, location.origin);
  }
}
