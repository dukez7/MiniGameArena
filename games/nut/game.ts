import type { Level } from './core/generator.ts';
import { applyMove, canMove, cloneState, isBoltDone, isSolved, topRun, undoMove } from './core/rules.ts';
import type { Move, State } from './core/types.ts';

export type Phase = 'pending' | 'playing' | 'won';

export interface HistoryEntry {
  from: number;
  to: number;
  count: number;
}

export type TapResult =
  | { kind: 'ignored' }
  | { kind: 'select'; bolt: number; count: number }
  | { kind: 'deselect'; bolt: number; count: number }
  | { kind: 'invalid'; from: number; to: number }
  | { kind: 'move'; from: number; to: number; count: number; lifted: number; completed: boolean; won: boolean };

/**
 * DOM-free game controller. Logic changes apply immediately; the renderer only animates the
 * results. The clock here is for display; a host measures its own time.
 */
export class Game {
  readonly level: Level;
  readonly cap: number;
  state: State;
  phase: Phase = 'pending';
  selected: number | null = null;
  history: HistoryEntry[] = [];
  private readonly now: () => number;
  private startedAt = 0;
  private finishedAt = 0;

  constructor(level: Level, now: () => number = () => performance.now()) {
    this.level = level;
    this.cap = level.cap;
    this.state = cloneState(level.bolts);
    this.now = now;
  }

  start(): void {
    if (this.phase !== 'pending') return;
    this.phase = 'playing';
    this.startedAt = this.now();
  }

  tap(bolt: number): TapResult {
    if (this.phase !== 'playing' || !this.state[bolt]) return { kind: 'ignored' };
    const sel = this.selected;
    if (sel === null) {
      const b = this.state[bolt];
      if (b.length === 0 || isBoltDone(b, this.cap)) return { kind: 'ignored' };
      this.selected = bolt;
      return { kind: 'select', bolt, count: topRun(b).count };
    }
    if (sel === bolt) return this.deselect();
    if (!canMove(this.state, sel, bolt, this.cap)) return { kind: 'invalid', from: sel, to: bolt };

    const lifted = topRun(this.state[sel]).count;
    const count = applyMove(this.state, sel, bolt, this.cap);
    this.selected = null;
    this.history.push({ from: sel, to: bolt, count });
    const won = isSolved(this.state, this.cap);
    if (won) {
      this.phase = 'won';
      this.finishedAt = this.now();
    }
    return { kind: 'move', from: sel, to: bolt, count, lifted, completed: isBoltDone(this.state[bolt], this.cap), won };
  }

  undo(): { deselected: TapResult | null; reverted: HistoryEntry | null } {
    if (this.phase !== 'playing') return { deselected: null, reverted: null };
    const deselected = this.selected === null ? null : this.deselect();
    const reverted = this.history.pop() ?? null;
    if (reverted) undoMove(this.state, reverted.from, reverted.to, reverted.count);
    return { deselected, reverted };
  }

  restart(): void {
    if (this.phase !== 'playing') return;
    this.state = cloneState(this.level.bolts);
    this.history = [];
    this.selected = null;
  }

  elapsedMs(): number {
    if (this.phase === 'pending') return 0;
    return (this.phase === 'won' ? this.finishedAt : this.now()) - this.startedAt;
  }

  moves(): Move[] {
    return this.history.map((h) => [h.from, h.to]);
  }

  private deselect(): TapResult {
    const bolt = this.selected!;
    this.selected = null;
    return { kind: 'deselect', bolt, count: topRun(this.state[bolt]).count };
  }
}
