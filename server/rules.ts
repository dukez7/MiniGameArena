// Pure tournament rules: round ranking, elimination quota (rule B) and overall standings.

export interface RoundEntry {
  id: string;
  finishedMs: number | null;
  done: number;
  /** Ms since round start when `done` last increased (0 if never). */
  doneAt: number;
  /** Block Drop: when the player topped out, which ranks them below everyone still in (null while in). */
  deadMs?: number | null;
}

export function rankRound(entries: RoundEntry[]): string[] {
  return [...entries]
    .sort((a, b) => {
      if (a.finishedMs !== null || b.finishedMs !== null) {
        if (a.finishedMs === null) return 1;
        if (b.finishedMs === null) return -1;
        return a.finishedMs - b.finishedMs;
      }
      // Topped out: below everyone still playing, the first to go last.
      const [da, db] = [a.deadMs ?? null, b.deadMs ?? null];
      if (da !== null || db !== null) return da === null ? -1 : db === null ? 1 : db - da;
      return b.done - a.done || a.doneAt - b.doneAt;
    })
    .map((e) => e.id);
}

export interface SurvivalEntry {
  id: string;
  /** When the runner fell (ms since round start); null while still running. */
  deadMs: number | null;
  /** Energy orbs collected. */
  score: number;
}

/** Survival rounds: runners still alive first (more orbs first), then the fallen, last to fall first. */
export function rankSurvival(entries: SurvivalEntry[]): string[] {
  const lasted = (e: SurvivalEntry) => (e.deadMs === null ? Infinity : e.deadMs);
  return [...entries].sort((a, b) => lasted(b) - lasted(a) || b.score - a.score).map((e) => e.id);
}

/** One-life rounds where the score is the goal (Sky Tower's height): score first, then how long they lasted. */
export function rankByScore(entries: SurvivalEntry[]): string[] {
  const lasted = (e: SurvivalEntry) => (e.deadMs === null ? Infinity : e.deadMs);
  return [...entries].sort((a, b) => b.score - a.score || lasted(b) - lasted(a)).map((e) => e.id);
}

/** Finalists to aim for: the host's choice or 3 ("Default (top 3)"), at most everyone who started. */
export function finalTarget(startCount: number, wanted: number | null = null): number {
  if (wanted !== null) return Math.min(wanted, startCount);
  return Math.min(3, startCount);
}

/** Players to eliminate after `round` (0-based) so the final has about `finalTarget` players. */
export function quota(alive: number, startCount: number, round: number, rounds: number, wanted: number | null = null): number {
  const left = rounds - 1 - round;
  if (left <= 0) return 0;
  return Math.max(0, Math.ceil((alive - finalTarget(startCount, wanted)) / left));
}

/** `keep`: players that must survive (the host's prize winners), so timeouts can't thin the final below it. */
export function eliminate(ranked: string[], finished: ReadonlySet<string>, q: number, isFinal: boolean, keep = 1): string[] {
  if (isFinal) return [];
  const anyFinished = ranked.some((id) => finished.has(id));
  const timeouts = ranked.filter((id) => !finished.has(id)).length;
  const count = Math.min(anyFinished ? Math.max(timeouts, q) : q, ranked.length - Math.max(1, keep));
  return count > 0 ? ranked.slice(ranked.length - count) : [];
}

export interface StandingInput {
  id: string;
  /** Round index the player was eliminated in; null for finalists. */
  out: number | null;
  /** 0-based place in that round. */
  rank: number;
}

export function overallStandings(players: StandingInput[]): string[] {
  const outKey = (p: StandingInput) => (p.out === null ? Infinity : p.out);
  return [...players].sort((a, b) => outKey(b) - outKey(a) || a.rank - b.rank).map((p) => p.id);
}
