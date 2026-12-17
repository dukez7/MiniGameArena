/** WebSocket message shapes shared by the arena client and server (`/api/ws`). */
import type { DiffKey, GameId, Move } from '../../games/registry.ts';
import type { Key } from '../../games/shared/i18n.ts';
import type { Snap } from '../../games/sumo/core/sim.ts';

export interface RoundSpec {
  game: GameId;
  diff: DiffKey;
  limitSec: number;
  /** Points to reach, set by the host (Rat Smash only); missing: computed from the seed. */
  goal?: number;
  /** Jigsaw only: id of a photo uploaded to this room; missing: the sample picture. */
  image?: string;
  /** Sunset Drift only: the map the host picked; missing: the coast. */
  map?: 'space';
}

export type RoomState = 'lobby' | 'countdown' | 'playing' | 'result' | 'final';

export interface PlayerView {
  id: string;
  name: string;
  connected: boolean;
  /** Discord picture as `userId/avatarHash`; null: the letter avatar. */
  avatar: string | null;
  /** While a round is played: the player this one spectates. */
  watch: string | null;
  /** Played by the server; the host can add and remove bots in the lobby. */
  bot: boolean;
  /** Round index the player was eliminated in; null while still in. */
  out: number | null;
  // Current round:
  finishedMs: number | null;
  done: number;
  doneAt: number;
  timedOut: boolean;
  /** Survival rounds: when this runner fell (ms since start), null while running; orbs collected. */
  deadMs: number | null;
  score: number;
  /** This round's game page has loaded (countdown rounds before the clock starts). */
  loaded: boolean;
}

export interface RoomView {
  code: string;
  hostId: string;
  rounds: RoundSpec[];
  /** Finalists the host asked for; null = automatic (3, or 2 if fewer than 4 start). */
  finalists: number | null;
  /** Current round index; -1 in the lobby. */
  round: number;
  state: RoomState;
  /** Puzzle seed, sent only once the round's countdown has started. */
  seed: number | null;
  /** Server clock (ms since epoch). */
  startAt: number | null;
  endAt: number | null;
  /** When the next round's countdown begins (result screen). */
  nextAt: number | null;
  /** Stacks to complete this round. */
  total: number;
  /** Live ranking of the current round (player ids). */
  ranking: string[];
  /** Players eliminated by the round just closed. */
  eliminated: string[];
  /** Overall standings, set in 'final'. */
  standings: string[] | null;
  players: PlayerView[];
  /** Fight rounds: player ids in blob order; null otherwise. */
  roster: string[] | null;
}

export type ClientMsg =
  | { t: 'ping'; c: number }
  /** `instance`: Discord Activity launch id; a create for a launch that already has a room joins it. */
  /** `avatar`: Discord `userId/avatarHash`, served through `/api/avatar/…`. */
  | { t: 'create'; playerId: string; secret: string; name: string; instance?: string; avatar?: string }
  | { t: 'join'; playerId: string; secret: string; name: string; code: string; avatar?: string }
  | { t: 'leave' }
  | { t: 'setRounds'; rounds: RoundSpec[] }
  | { t: 'setFinalists'; n: number | null }
  | { t: 'start' }
  | { t: 'addBot' }
  | { t: 'removeBot'; id: string }
  /** `tick` (timed games): every input before this tick is in `moves`; spectators may replay up to it. */
  | { t: 'progress'; moves: Move[]; tick?: number }
  | { t: 'finish'; moves: Move[] }
  /** Fight rounds: dir -1 (idle) or 0..15, dash 0/1. */
  | { t: 'input'; dir: number; dash: 0 | 1 }
  /** Out of the round: watch this player (watchable games). */
  | { t: 'watch'; id: string }
  /** Watched while racing: a pointer sample for the spectators (never stored or judged). */
  | { t: 'pointer'; p: number[] }
  | { t: 'reset' }
  /** The round's game page has loaded and drawn its first frame. */
  | { t: 'loaded' };

export type ServerMsg =
  | { t: 'pong'; c: number; s: number }
  | { t: 'room'; room: RoomView }
  | { t: 'left' }
  /** Fight rounds: the live match, 15 times a second. */
  | { t: 'state'; s: Snap }
  /** Spectating: the watched player's inputs from index `from`, and the tick every input before which is known (the judged tick, or later as the player reports it). */
  | { t: 'feed'; id: string; from: number; moves: Move[]; tick: number }
  /** Shared-world races (Sunset Drift): another racer's inputs from index `from`, complete to `tick`; `slot` is its place in the roster. */
  | { t: 'ghost'; slot: number; from: number; moves: Move[]; tick: number }
  /** Shared-world races: the room's whole event log, sorted by tick. */
  | { t: 'events'; events: number[][] }
  /** Spectating: a pointer sample of the watched player `id`. */
  | { t: 'pointer'; id: string; p: number[] }
  /** The host left: the room is gone and everyone goes back home. */
  | { t: 'closed'; key: Key; params?: Params }
  | { t: 'error'; key: Key; params?: Params };

/** Fills the dictionary text's `{name}` placeholders on the client. */
export type Params = Record<string, string | number>;

export const LIMITS = {
  countdownMs: 5000,
  /** Neon Runner: longer, so players can read the controls on the countdown screen. */
  survivalCountdownMs: 10000,
  /** The countdown waits for every racer's game to load, but never longer than this. */
  loadWaitMs: 20000,
  resultMs: 10000,
  minLimitSec: 30,
  maxLimitSec: 900,
  maxPlayers: 16,
  minPlayers: 2,
  maxRounds: 10,
  maxGoal: 9999,
  /** Sunset Drift: the most laps a host can set. */
  maxLaps: 5,
  /** Jigsaw photos: the page sends ~150 KB JPEGs; a room keeps at most this many. */
  maxImageBytes: 512 * 1024,
  maxImages: 10,
  /** All rooms together. */
  imageBudget: 200 * 1024 * 1024,
  /** Jigsaw has one mode and its own default length. */
  jigsawLimitSec: 240,
  sumoLimitSec: 90,
  hookLimitSec: 120,
  defaultLimitSec: { easy: 90, medium: 150, hard: 210 } as Record<DiffKey, number>,
};
