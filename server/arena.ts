// Room hub and tournament state machine. Adapted from Cyber Liquid Tubes' rooms.ts.
import { randomInt, randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import { GAMES, hostGoal, isDiffKey, isGameId, isMove, watchable, type FightDef, type Move, type Puzzle, type SurvivalDef } from '../games/registry.ts';
import { TICK_MS } from '../games/runner/core/sim.ts';
import { autopilot as fightAutopilot, IDLE, TICK_MS as FIGHT_TICK_MS, type Input } from '../games/sumo/core/sim.ts';
import { isPointer, MAX_MOVES } from '../games/shared/embed.ts';
import { LIMITS, type PlayerView, type RoomState, type RoomView, type RoundSpec, type ServerMsg, type Params } from '../src/net/protocol.ts';
import { isSpace } from '../games/drift/core/track.ts';
import { mulberry32 } from '../games/liquid/core/generator.ts';
import type { Key } from '../games/shared/i18n.ts';
import { eliminate, finalTarget, overallStandings, quota, rankByScore, rankRound, rankSurvival } from './rules.ts';
import { fightStopMs, puzzlePace, solvePuzzle, timedBot, type TimedBot } from './bots.ts';
import { cleanAvatar } from './discord.ts';

const MIN_MS_PER_MOVE = 120;
/**
 * Survival rounds are judged this far behind real time, so a runner's inputs have arrived before the
 * server steps past them; the round also closes this long after its end for the last inputs.
 */
const GRACE_MS = 1500;
const JUDGE_MS = 250;
/** Inputs may be stamped slightly ahead of the server's clock (client clock offset). */
const INPUT_AHEAD_TICKS = 30;
/** A room whose players have all dropped is kept this long so they can reconnect. */
const EMPTY_ROOM_TTL_MS = 60_000;
const MAX_INPUTS_PER_SEC = 40;
const MAX_POINTERS_PER_SEC = 20;
const FIGHT_POLL_MS = 10;
/** Shared-world races: the room's event log stops growing here. */
const MAX_EVENTS = 512;
/** A swap is answered this many ticks before it lands, so the places reach the pages in time. */
const SETTLE_LEAD_TICKS = 20;

interface Player {
  id: string;
  /** Known only to the player's own browser; required to take the seat back over. */
  secret: string;
  name: string;
  avatar: string | null;
  ws: WebSocket | null;
  out: number | null;
  finishedMs: number | null;
  done: number;
  doneAt: number;
  timedOut: boolean;
  /** Place in the last round this player played (0-based). */
  lastRank: number;
  /** Runner rounds: the server's replay of this runner, the inputs received and how many it applied. */
  run: object | null;
  inputs: Move[];
  applied: number;
  /** Timed rounds: the tick this player's page says its input log is complete to (spectators replay up to it). */
  liveTick: number;
  /** Puzzle rounds: the last move list the server accepted (relayed to spectators). */
  moves: Move[];
  deadMs: number | null;
  score: number;
  /** Fight rounds: inputs taken in the current one-second window, which started at `inputWindow`. */
  inputWindow: number;
  inputCount: number;
  pointerWindow: number;
  pointerCount: number;
  /** Played by the server (no socket); `timed` is its input source in timed rounds, `stopMs` when it lets go in fights. */
  /** Spectating (watchable games): the player whose inputs this one is sent, and how many were sent. */
  watch: string | null;
  watchSent: number;
  /** Puzzle rounds: the target's move list last sent to this spectator. */
  watchRef: Move[] | null;
  bot: boolean;
  timed: TimedBot | null;
  stopMs: number;
  /**
   * Shared-world races: a copy of the run stepped as far as the inputs go (item uses are checked on it at once), its next
   * input, and the ticks of uses already turned into events.
   */
  ahead: object | null;
  aheadApplied: number;
  usesDone: number[];
  /** What this player's socket has been sent of each racer's inputs, and how long the event log was. */
  ghostSent: Map<string, number>;
  eventsSent: number;
  loaded: boolean;
}

interface Room {
  code: string;
  hostId: string;
  /** Discord Activity launch this room belongs to; everyone in that launch shares the room. */
  instance?: string;
  rounds: RoundSpec[];
  /** Finalists the host asked for; null = automatic (3, or 2 if fewer than 4 start). */
  finalists: number | null;
  round: number;
  state: RoomState;
  seed: number | null;
  puzzle: Puzzle | null;
  /** Runner rounds before the final: ticks one run must last (restarts allowed). 0 = one life, last one standing. */
  goal: number;
  startAt: number | null;
  endAt: number | null;
  nextAt: number | null;
  startCount: number;
  eliminated: string[];
  standings: string[] | null;
  players: Map<string, Player>;
  timers: NodeJS.Timeout[];
  /** Xếp hình photos by id, oldest first; gone with the room. */
  images: Map<string, Buffer>;
  /** Fight rounds: the live match, player ids in blob order and each blob's latest input. */
  match: object | null;
  roster: string[];
  fightInputs: Input[];
  /** Shared-world races: every racer's missiles and traps, sorted by tick (see the game's WorldDef). */
  events: number[][];
  /** Starts the countdown once every racer's game has loaded; null once started. */
  go: (() => void) | null;
}

interface Conn {
  ws: WebSocket;
  playerId: string | null;
  code: string | null;
}

const noRun = (): Pick<Player, 'run' | 'inputs' | 'applied' | 'liveTick' | 'deadMs' | 'score' | 'moves' | 'ahead' | 'aheadApplied' | 'usesDone'> => ({
  run: null, inputs: [], applied: 0, liveTick: 0, deadMs: null, score: 0, moves: [], ahead: null, aheadApplied: 0, usesDone: [],
});

const newPlayer = (id: string, secret: string, name: string, ws: WebSocket | null, bot = false, avatar: string | null = null): Player => ({
  id,
  secret,
  name,
  avatar,
  ws,
  out: null,
  finishedMs: null,
  done: 0,
  doneAt: 0,
  timedOut: false,
  lastRank: 0,
  inputWindow: 0,
  pointerWindow: 0,
  pointerCount: 0,
  inputCount: 0,
  watch: null,
  watchSent: 0,
  watchRef: null,
  bot,
  timed: null,
  stopMs: Infinity,
  ghostSent: new Map(),
  eventsSent: 0,
  loaded: false,
  ...noRun(),
});


/** Validates a host's round list; null if unusable. */
export function cleanRounds(raw: unknown, imageIds: ReadonlySet<string> = new Set()): RoundSpec[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > LIMITS.maxRounds) return null;
  const out: RoundSpec[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (typeof r !== 'object' || r === null || !isGameId(r.game) || !isDiffKey(r.diff)) return null;
    const sec = Number.isFinite(r.limitSec) ? Math.round(r.limitSec as number) : LIMITS.defaultLimitSec[r.diff];
    const spec: RoundSpec = { game: r.game, diff: r.diff, limitSec: Math.min(LIMITS.maxLimitSec, Math.max(LIMITS.minLimitSec, sec)) };
    // Only some timed games (Rat Smash, Block Drop) have a points goal to set.
    const goal = Number.isFinite(r.goal) ? Math.round(r.goal as number) : 0;
    if (hostGoal(r.game) && goal >= 1) spec.goal = Math.min(LIMITS.maxGoal, goal);
    // Xếp hình has one mode; its photo must be one uploaded to this room.
    if (r.game === 'hook') spec.diff = 'medium';
    if (r.game === 'drift') {
      spec.diff = 'hard';
      if (spec.goal) spec.goal = Math.min(LIMITS.maxLaps, spec.goal);
      if (r.map === 'space') spec.map = 'space';
    }
    if (r.game === 'jigsaw') {
      spec.diff = 'medium';
      if (typeof r.image === 'string' && imageIds.has(r.image)) spec.image = r.image;
    }
    out.push(spec);
  }
  return out;
}

const validIds = (msg: Record<string, unknown>): msg is { playerId: string; secret: string } =>
  typeof msg.playerId === 'string' && msg.playerId.length >= 8 && msg.playerId.length <= 64 &&
  typeof msg.secret === 'string' && msg.secret.length >= 8 && msg.secret.length <= 128;

/** `imageBudget`: bytes of Xếp hình photos all rooms may hold together. */
export function createArena(cleanName: (raw: unknown) => string | null, { imageBudget = LIMITS.imageBudget, loadWaitMs = LIMITS.loadWaitMs } = {}) {
  const rooms = new Map<string, Room>();
  const instances = new Map<string, string>(); // Discord instance id → room code
  let imageBytes = 0;
  const dropImage = (room: Room, id: string) => {
    imageBytes -= room.images.get(id)?.length ?? 0;
    room.images.delete(id);
  };
  const dropRoom = (room: Room) => {
    clearTimers(room);
    for (const id of [...room.images.keys()]) dropImage(room, id);
    rooms.delete(room.code);
    if (room.instance) instances.delete(room.instance);
  };

  const send = (ws: WebSocket | null, msg: ServerMsg) => {
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };

  const alive = (room: Room) => [...room.players.values()].filter((p) => p.out === null);
  const connected = (room: Room) => [...room.players.values()].filter((p) => p.ws);
  /** The current round's timed game; only called while players carry a session (`p.run`). */
  const timedGame = (room: Room) => GAMES[room.rounds[room.round].game] as SurvivalDef;
  /** A one-life runner round (the final): ranked by who is still running. */
  const kindOf = (room: Room) => (room.round >= 0 ? GAMES[room.rounds[room.round].game].kind : null);
  const survival = (room: Room) => kindOf(room) === 'fight' || (kindOf(room) === 'survival' && !room.goal);
  const worldOf = (room: Room) => (kindOf(room) === 'survival' ? timedGame(room).world : undefined);
  const byScore = (room: Room) => kindOf(room) === 'survival' && !!timedGame(room).byScore;
  const rankOneLife = (room: Room, ps: Player[]) => (byScore(room) ? rankByScore(ps) : rankSurvival(ps));
  const liveRanking = (room: Room) => (survival(room) ? rankOneLife(room, alive(room)) : rankRound(alive(room)));

  const view = (room: Room): RoomView => ({
    code: room.code,
    hostId: room.hostId,
    rounds: room.rounds,
    finalists: room.finalists,
    round: room.round,
    state: room.state,
    seed: room.state === 'lobby' ? null : room.seed,
    startAt: room.startAt,
    endAt: room.endAt,
    nextAt: room.nextAt,
    total: room.puzzle?.total ?? room.goal,
    ranking: room.state === 'playing' || room.state === 'countdown' ? liveRanking(room) : roundRanking(room),
    eliminated: room.eliminated,
    standings: room.standings,
    roster: room.match || worldOf(room) ? room.roster : null,
    players: [...room.players.values()].map(
      (p): PlayerView => ({
        id: p.id,
        name: p.name,
        connected: !!p.ws || p.bot,
        avatar: p.avatar,
        watch: room.state === 'playing' && p.ws ? p.watch : null,
        bot: p.bot,
        out: p.out,
        finishedMs: p.finishedMs,
        done: p.done,
        doneAt: p.doneAt,
        timedOut: p.timedOut,
        deadMs: p.deadMs,
        score: p.score,
        loaded: p.loaded,
      }),
    ),
  });

  /** Ranking frozen when the round closed: players who played it (alive then), by lastRank. */
  const roundRanking = (room: Room) =>
    [...room.players.values()]
      .filter((p) => room.round >= 0 && (p.out === null || p.out === room.round))
      .sort((a, b) => a.lastRank - b.lastRank)
      .map((p) => p.id);

  const broadcast = (room: Room) => {
    const msg: ServerMsg = { t: 'room', room: view(room) };
    for (const p of room.players.values()) send(p.ws, msg);
  };

  const newCode = (): string => {
    for (;;) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      if (!rooms.has(code)) return code;
    }
  };

  const clearTimers = (room: Room) => {
    room.timers.forEach(clearTimeout);
    room.timers = [];
    room.match = null;
    room.go = null;
  };

  const later = (room: Room, at: number, fn: () => void) => {
    room.timers.push(setTimeout(fn, Math.max(0, at - Date.now())));
  };

  /** Hands the host role on if needed and drops the room once nobody is left. */
  const tidy = (room: Room) => {
    if (room.players.size === 0) {
      dropRoom(room);
      return;
    }
    const host = room.players.get(room.hostId);
    if (!host || !host.ws) {
      const next = connected(room)[0];
      if (next) room.hostId = next.id;
    }
    if (connected(room).length === 0) {
      setTimeout(() => {
        if (rooms.get(room.code) === room && connected(room).length === 0) {
          dropRoom(room);
        }
      }, EMPTY_ROOM_TTL_MS).unref?.();
    }
    broadcast(room);
  };

  const beginRound = (room: Room, round: number) => {
    clearTimers(room);
    const spec = room.rounds[round];
    room.round = round;
    // Seeds are picked only now so nobody can see or practise the puzzle beforehand.
    room.seed = 100_000 + randomInt(0, 900_000);
    // Sunset Drift's map comes from the seed: step to the next seed that gives the host's pick.
    if (spec.game === 'drift') while (isSpace(spec.diff, room.seed) !== (spec.map === 'space')) room.seed++;
    const game = GAMES[spec.game];
    room.puzzle = game.kind === 'puzzle' ? game.create(spec.diff, room.seed) : null;
    room.goal = game.kind === 'survival' ? spec.goal ?? game.goal(spec.diff, room.seed, spec.limitSec, round === room.rounds.length - 1) : 0;
    room.state = 'countdown';
    // The clock starts only once every racer's game has loaded (startAt stays null until then).
    room.startAt = room.endAt = room.nextAt = null;
    room.eliminated = [];
    for (const p of room.players.values()) Object.assign(p, { watch: null, ghostSent: new Map(), eventsSent: 0, loaded: false });
    const world = game.kind === 'survival' ? game.world : undefined;
    room.events = [];
    if (world) {
      // Shuffled by the seed: each race hands out the karts (one animal a slot) in a new order.
      room.roster = alive(room).map((p) => p.id);
      const rnd = mulberry32(room.seed ^ 0x5eed);
      for (let i = room.roster.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [room.roster[i], room.roster[j]] = [room.roster[j], room.roster[i]];
      }
    }
    for (const p of alive(room)) {
      Object.assign(p, { finishedMs: null, done: 0, doneAt: 0, timedOut: false, ...noRun() });
      if (game.kind === 'survival') p.run = game.createSession(spec.diff, room.seed, room.goal, spec.limitSec);
      if (world && game.kind === 'survival') {
        const slot = room.roster.indexOf(p.id);
        p.ahead = game.createSession(spec.diff, room.seed, room.goal, spec.limitSec);
        world.attach(p.run!, slot, room.events);
        world.attach(p.ahead, slot, room.events);
      }
    }
    for (const p of alive(room)) if (p.bot) {
      p.timed = game.kind === 'survival' ? timedBot(spec.game, spec.diff, room.seed, room.goal, spec.limitSec, room.roster.indexOf(p.id), room.events) : null;
      p.stopMs = game.kind === 'fight' ? fightStopMs(spec.limitSec * 1000) : Infinity;
    }
    if (game.kind === 'fight') {
      room.roster = alive(room).map((p) => p.id);
      room.match = game.createMatch(spec.diff, room.seed, room.roster.length, spec.limitSec);
      room.fightInputs = room.roster.map(() => ({ dir: IDLE, dash: false }));
    }
    room.go = () => {
      room.go = null;
      room.startAt = Date.now() + (game.kind === 'puzzle' ? LIMITS.countdownMs : LIMITS.survivalCountdownMs);
      room.endAt = room.startAt + spec.limitSec * 1000;
      later(room, room.startAt, () => {
        room.state = 'playing';
        if (game.kind === 'puzzle') playPuzzleBots(room);
        if (game.kind === 'survival') room.timers.push(setInterval(() => judge(room), JUDGE_MS));
        // Windows timers fire in ~15.6 ms steps: poll often and step the match to the wall clock.
        if (game.kind === 'fight') room.timers.push(setInterval(() => fightTick(room, game), FIGHT_POLL_MS));
        broadcast(room);
      });
      later(room, room.endAt + (game.kind === 'survival' ? GRACE_MS : 0), () => closeRound(room));
      broadcast(room);
    };
    if (loadWaitMs <= 0) return room.go();
    later(room, Date.now() + loadWaitMs, () => room.go?.());
    broadcast(room);
    goIfLoaded(room);
  };

  /** Starts the countdown once every connected racer's page has loaded; bots and dropped players don't hold it up. */
  const goIfLoaded = (room: Room) => {
    if (room.go && alive(room).every((p) => p.bot || !p.ws || p.loaded)) room.go();
  };

  /**
   * Steps a runner's replay to `atMs` after the start (never past the round's end) with the inputs received.
   * Returns true if anything players can see changed.
   */
  const stepRunner = (room: Room, p: Player, atMs: number): boolean => {
    if (!p.run || p.deadMs !== null || p.finishedMs !== null) return false;
    const game = timedGame(room);
    const limit = Math.floor((room.endAt! - room.startAt!) / TICK_MS);
    const before = [p.score, p.done];
    p.applied = game.advance(p.run, p.inputs, p.applied, Math.min(limit, Math.floor(atMs / TICK_MS)));
    const s = game.status(p.run);
    p.score = s.score;
    if (room.goal) {
      // Scored like a puzzle: the best progress counts, reaching the goal is finishing.
      if (s.best > p.done) [p.done, p.doneAt] = [s.best, Math.round(s.tick * TICK_MS)];
      if (s.doneAt >= 0) [p.finishedMs, p.done, p.doneAt] = [Math.round(s.doneAt * TICK_MS), room.goal, Math.round(s.doneAt * TICK_MS)];
    }
    // One life (finals; every Block Drop round): the fall is final.
    if (s.dead) p.deadMs = Math.round(s.deadTick * TICK_MS);
    return p.deadMs !== null || p.finishedMs !== null || p.score !== before[0] || p.done !== before[1];
  };

  /** Shared-world races: steps the sender's look-ahead run to its last input and turns new missiles and traps into events. */
  const worldIntake = (room: Room, p: Player) => {
    const world = worldOf(room);
    if (!world || !p.ahead || !p.inputs.length) return;
    const game = timedGame(room);
    p.aheadApplied = game.advance(p.ahead, p.inputs, p.aheadApplied, p.inputs[p.inputs.length - 1][0]);
    // Every racer at the use's tick: the judged runs lag the wall clock, the look-ahead ones stop at their last input.
    const place = (q: Player, tick: number) => Math.max(world.standing(q.run!, tick), q.ahead ? world.standing(q.ahead, tick) : 0);
    for (const use of world.uses(p.ahead)) {
      const key = use.tick * 32 + use.item;
      if (p.usesDone.includes(key) || room.events.length >= MAX_EVENTS) continue;
      p.usesDone.push(key);
      const rivals = alive(room)
        .filter((q) => q !== p && q.run && q.finishedMs === null && !world.over(q.run))
        .map((q) => ({ slot: room.roster.indexOf(q.id), standing: place(q, use.tick) }));
      const ev = world.eventFor(use, room.roster.indexOf(p.id), place(p, use.tick), rivals);
      if (ev) addEvent(room, ev);
    }
  };

  /** Shared-world races: events due soon (swaps) get their answer, from the racers' runs replayed to that tick. */
  const settle = (room: Room) => {
    const world = worldOf(room);
    if (!world) return;
    const now = (Date.now() - room.startAt!) / TICK_MS;
    for (const ev of [...room.events]) {
      const due = world.due(ev, room.events);
      if (due < 0 || now < due - SETTLE_LEAD_TICKS) continue;
      const at = (slot: number) => {
        const q = room.players.get(room.roster[slot]);
        return q?.run ? world.rebuild(q.ahead ?? q.run, q.inputs, ev[0]) : null;
      };
      for (const e of world.answer(ev, at)) addEvent(room, e);
    }
  };

  /** Inserts an event in tick order; runs already past its tick are replayed from the start with it. */
  const addEvent = (room: Room, ev: number[]) => {
    const world = worldOf(room)!;
    const game = timedGame(room);
    const at = room.events.findIndex((e) => e[0] > ev[0]);
    room.events.splice(at < 0 ? room.events.length : at, 0, ev);
    for (const q of alive(room)) {
      if (q.run && game.status(q.run).tick >= ev[0]) {
        const tick = game.status(q.run).tick;
        q.run = world.rebuild(q.run, q.inputs, tick);
        q.applied = q.inputs.filter(([t]) => t <= tick).length;
      }
      if (q.ahead && game.status(q.ahead).tick >= ev[0]) {
        const tick = game.status(q.ahead).tick;
        q.ahead = world.rebuild(q.ahead, q.inputs, tick);
        q.aheadApplied = q.inputs.filter(([t]) => t <= tick).length;
      }
    }
  };

  /** Shared-world races: each connected player gets the other racers' new inputs (to drive their ghosts) and the event log when it grew. */
  const relayWorld = (room: Room, only?: Player) => {
    if (!worldOf(room)) return;
    const game = timedGame(room);
    for (const p of room.players.values()) {
      if (!p.ws) continue;
      room.roster.forEach((id, slot) => {
        const q = room.players.get(id);
        if (!q || q === p || !q.run || (only && q !== only)) return;
        const sent = p.ghostSent.get(id) ?? 0;
        send(p.ws, { t: 'ghost', slot, from: sent, moves: q.inputs.slice(sent), tick: Math.max(game.status(q.run).tick, q.liveTick) });
        p.ghostSent.set(id, q.inputs.length);
      });
      if (p.eventsSent !== room.events.length) {
        send(p.ws, { t: 'events', events: room.events });
        p.eventsSent = room.events.length;
      }
    }
  };

  const runningCount =(room: Room) => alive(room).filter((p) => p.deadMs === null).length;

  /**
   * Sends each spectator (of `only`, if given) the inputs of the player they watch that they have not had yet, and the
   * tick they are complete to: the judged tick, or the later one the player's page reported.
   */
  const feedWatchers = (room: Room, only?: Player) => {
    for (const p of room.players.values()) {
      const target = p.watch ? room.players.get(p.watch) : undefined;
      if (!p.ws || !target || (only && target !== only)) continue;
      if (target.run) {
        const tick = Math.max(timedGame(room).status(target.run).tick, target.liveTick);
        send(p.ws, { t: 'feed', id: target.id, from: p.watchSent, moves: target.inputs.slice(p.watchSent), tick });
        p.watchSent = target.inputs.length;
      } else if (p.watchRef !== target.moves) {
        send(p.ws, { t: 'feed', id: target.id, from: 0, moves: target.moves, tick: 0 });
        p.watchRef = target.moves;
      }
    }
  };

  /** Periodic survival check: judge everyone GRACE_MS behind real time; end the round when it is decided. */
  const judge = (room: Room) => {
    if (room.state !== 'playing') return;
    feedBots(room);
    settle(room);
    const at = Date.now() - room.startAt! - GRACE_MS;
    let changed = false;
    for (const p of alive(room)) if (stepRunner(room, p, at)) changed = true;
    feedWatchers(room);
    relayWorld(room);
    if (survivalDecided(room)) closeRound(room);
    else if (changed) broadcast(room);
  };

  /** Steps the live match up to the wall clock: deaths and KOs go into the players, a snapshot to everyone every other tick. */
  const fightTick = (room: Room, game: FightDef) => {
    const m = room.match;
    if (!m || room.state !== 'playing') return;
    const due = Math.floor((Date.now() - room.startAt!) / FIGHT_TICK_MS);
    const from = game.tick(m);
    // A stalled server catches up at most 3 s at once rather than freezing the loop.
    const until = Math.min(due, from + 90);
    steerBots(room, game, m);
    const fell: number[] = [];
    while (game.tick(m) < until && game.aliveCount(m) > 1) {
      fell.push(...game.step(m, room.fightInputs));
      for (const inp of room.fightInputs) inp.dash = false;
    }
    if (game.tick(m) === from) return;
    room.roster.forEach((id, i) => {
      const p = room.players.get(id);
      const b = game.blob(m, i);
      if (!p) return;
      p.score = b.ko;
      if (b.dead && p.deadMs === null) p.deadMs = Math.round(b.deadTick * FIGHT_TICK_MS);
    });
    const s = game.snapshot(m);
    if (Math.floor(s.tick / 2) > Math.floor(from / 2) || fell.length) {
      const msg: ServerMsg = { t: 'state', s };
      for (const p of room.players.values()) send(p.ws, msg);
    }
    // The page keeps the playing view for a few seconds after the close (crown), so it must already show this fall.
    if (fell.length) broadcast(room);
    if (game.aliveCount(m) <= 1) closeRound(room);
  };

  /** Goal rounds: everyone reached the goal. One life: everyone fell; or, in the final, one runner is left standing. */
  const survivalDecided = (room: Room) => {
    if (room.goal) return alive(room).every((p) => p.finishedMs !== null || p.deadMs !== null);
    const running = runningCount(room);
    const isFinal = room.round === room.rounds.length - 1;
    if (running === 0) return true;
    if (!isFinal || running !== 1 || alive(room).length < 2) return false;
    if (!byScore(room)) return true;
    // Height counts first: the last one standing ends it only once ahead of everyone who fell.
    const [left, ...fallen] = rankByScore(alive(room)).map((id) => room.players.get(id)!);
    return left.deadMs === null && fallen.every((p) => p.score < left.score);
  };

  /** Still in the round and allowed to move: what `racer` checks for a socket. */
  const racing = (room: Room, p: Player) =>
    room.state === 'playing' && p.out === null && p.finishedMs === null && p.deadMs === null && Date.now() < room.endAt! + (p.run ? GRACE_MS : 0);

  /** Timed rounds: bots play up to the wall clock, as a browser would have sent by now. */
  const feedBots = (room: Room) => {
    const tick = Math.floor((Math.min(Date.now(), room.endAt!) - room.startAt!) / TICK_MS);
    for (const p of alive(room)) {
      if (!p.timed || !p.run) continue;
      p.inputs.push(...p.timed.feed(tick));
      p.liveTick = tick;
      worldIntake(room, p);
    }
  };

  const steerBots = (room: Room, game: FightDef, m: object) => {
    if (!room.roster.some((id) => room.players.get(id)?.bot)) return;
    const s = game.snapshot(m);
    const ms = Date.now() - room.startAt!;
    room.roster.forEach((id, i) => {
      const p = room.players.get(id);
      if (p?.bot) room.fightInputs[i] = ms < p.stopMs ? fightAutopilot(s, i) : { dir: IDLE, dash: false };
    });
  };

  /** Puzzle rounds: each bot thinks, then plays the solution one move at a time and finishes. */
  const playPuzzleBots = (room: Room) => {
    const bots = alive(room).filter((p) => p.bot);
    const spec = room.rounds[room.round];
    const moves = bots.length ? solvePuzzle(spec.game, room.puzzle!) : null;
    if (!moves) return;
    for (const p of bots) {
      puzzlePace(moves.length, room.endAt! - room.startAt!).forEach((ms, k) =>
        later(room, room.startAt! + ms, () => {
          if (!racing(room, p)) return;
          if (k === moves.length - 1) puzzleFinish(room, p, moves);
          else puzzleProgress(room, p, moves.slice(0, k + 1));
        }),
      );
    }
  };

  const puzzleProgress = (room: Room, p: Player, moves: unknown) => {
    const res = replayDone(room, moves);
    if (!res) return;
    p.moves = moves as Move[];
    feedWatchers(room);
    // Best progress counts: a restart doesn't lose what was already reached.
    if (res.done > p.done) {
      p.done = res.done;
      p.doneAt = Date.now() - room.startAt!;
      broadcast(room);
    }
  };

  /** Returns why a finish was refused, or null once it counts. */
  const puzzleFinish = (room: Room, p: Player, moves: unknown): Key | null => {
    const res = replayDone(room, moves);
    if (!res || res.done !== room.puzzle!.total) return 'err.badSolve';
    const timeMs = Date.now() - room.startAt!;
    if (timeMs < res.count * MIN_MS_PER_MOVE) return 'err.badTime';
    p.finishedMs = timeMs;
    p.moves = moves as Move[];
    feedWatchers(room);
    p.done = room.puzzle!.total;
    p.doneAt = timeMs;
    if (alive(room).every((x) => x.finishedMs !== null)) closeRound(room);
    else broadcast(room);
    return null;
  };

  const closeRound = (room: Room) => {
    if (room.state !== 'playing' && room.state !== 'countdown') return;
    clearTimers(room);
    const players = alive(room);
    const isFinal = room.round === room.rounds.length - 1;
    const q = quota(players.length, room.startCount, room.round, room.rounds.length, room.finalists);
    // Never thin the field below the final's size, even with timeouts: the top is always decided in the last round.
    const keep = finalTarget(room.startCount, room.finalists);
    let ranked: string[];
    if (players.some((p) => p.run)) {
      feedBots(room);
      for (const p of players) stepRunner(room, p, Date.now() - room.startAt!);
    }
    if (survival(room)) {
      // Survivors all go through (no quota); runners who fell are out, unless nobody survived.
      ranked = rankOneLife(room, players);
      const survivors = new Set(players.filter((p) => p.deadMs === null).map((p) => p.id));
      // Falling off in a fight is losing, not timing out: only the quota goes.
      room.eliminated = kindOf(room) === 'fight' ? eliminate(ranked, new Set(ranked), q, isFinal, keep) : eliminate(ranked, survivors, survivors.size ? 0 : q, isFinal, keep);
    } else {
      for (const p of players) if (p.finishedMs === null) p.timedOut = true;
      ranked = rankRound(players);
      const finished = new Set(players.filter((p) => p.finishedMs !== null).map((p) => p.id));
      room.eliminated = eliminate(ranked, finished, q, isFinal, keep);
    }
    ranked.forEach((id, i) => (room.players.get(id)!.lastRank = i));
    for (const id of room.eliminated) room.players.get(id)!.out = room.round;

    if (isFinal || alive(room).length <= 1) {
      room.state = 'final';
      room.nextAt = null;
      room.standings = overallStandings([...room.players.values()].map((p) => ({ id: p.id, out: p.out, rank: p.lastRank })));
      tidy(room);
      return;
    }
    room.state = 'result';
    room.nextAt = Date.now() + LIMITS.resultMs;
    later(room, room.nextAt, () => beginRound(room, room.round + 1));
    broadcast(room);
  };

  const leave = (conn: Conn) => {
    const room = conn.code ? rooms.get(conn.code) : undefined;
    const p = room && conn.playerId ? room.players.get(conn.playerId) : undefined;
    if (room && p && room.hostId === p.id) {
      // The host leaving closes the room for everyone, in any state.
      dropRoom(room);
      for (const other of room.players.values()) if (other !== p) send(other.ws, { t: 'closed', key: 'err.hostLeft' });
    } else if (room && p) {
      // Mid-tournament the seat stays (they time out and keep a place in the standings).
      if (room.state === 'lobby') room.players.delete(p.id);
      else p.ws = null;
      tidy(room);
    }
    conn.code = null;
  };

  const roomOf = (conn: Conn) => (conn.code ? rooms.get(conn.code) : undefined);
  const hostRoom = (conn: Conn) => {
    const room = roomOf(conn);
    return room && room.hostId === conn.playerId ? room : undefined;
  };

  /** The sender's player, if they are still in and the round is running. */
  const racer = (conn: Conn): { room: Room; p: Player } | null => {
    const room = roomOf(conn);
    const p = room && conn.playerId ? room.players.get(conn.playerId) : undefined;
    return room && p && !p.bot && racing(room, p) ? { room, p } : null;
  };

  /**
   * Takes a runner's full input log and keeps the new entries. The log only grows and ticks never go back.
   * An input for a tick the server has already judged arrived too late: it takes effect at the judged tick.
   */
  /** False when the log was refused (from the bad entry on). */
  const takeInputs = (room: Room, p: Player, raw: unknown): boolean => {
    if (!Array.isArray(raw) || raw.length > MAX_MOVES) return false;
    const game = timedGame(room);
    const maxAction = game.maxAction(room.rounds[room.round].diff);
    const judged = game.status(p.run!).tick;
    const nowTick = Math.floor((Date.now() - room.startAt!) / TICK_MS);
    let last = p.inputs.length ? p.inputs[p.inputs.length - 1][0] : 0;
    for (const ev of raw.slice(p.inputs.length)) {
      if (!isMove(ev) || ev[1] > maxAction || ev[0] > nowTick + INPUT_AHEAD_TICKS) return false;
      // Clamp before the order check: a late tap stored at `judged` must not make the client's next late tap look out of order.
      const tick = Math.max(ev[0], judged);
      if (tick < last) return false;
      last = tick;
      p.inputs.push(tick === ev[0] ? ev : [tick, ev[1]]);
    }
    return true;
  };

  /** Applies moves to a fresh copy of the round's puzzle; null if any move is illegal. */
  const replayDone = (room: Room, raw: unknown): { done: number; count: number } | null => {
    if (!Array.isArray(raw) || raw.length > MAX_MOVES || !raw.every(isMove)) return null;
    const game = GAMES[room.rounds[room.round].game];
    if (game.kind !== 'puzzle') return null;
    const state = structuredClone(room.puzzle!.state);
    for (const m of raw as Move[]) if (!game.apply(state, m, room.puzzle!.cap)) return null;
    return { done: game.doneCount(state, room.puzzle!.cap), count: raw.length };
  };

  const handlers: Record<string, (conn: Conn, msg: Record<string, unknown>) => void> = {
    ping(conn, msg) {
      send(conn.ws, { t: 'pong', c: Number(msg.c) || 0, s: Date.now() });
    },

    create(conn, msg) {
      const name = cleanName(msg.name);
      const avatar = cleanAvatar(msg.avatar);
      const instance = typeof msg.instance === 'string' && msg.instance.length <= 64 ? msg.instance : '';
      if (!name || !validIds(msg)) return send(conn.ws, { t: 'error', key: 'err.badName' });
      const shared = instance && instances.get(instance);
      if (shared && rooms.has(shared)) return handlers.join(conn, { ...msg, code: shared });
      leave(conn);
      const room: Room = {
        code: newCode(),
        hostId: msg.playerId,
        rounds: [{ game: 'liquid', diff: 'easy', limitSec: LIMITS.defaultLimitSec.easy }],
        round: -1,
        state: 'lobby',
        seed: null,
        puzzle: null,
        goal: 0,
        startAt: null,
        endAt: null,
        nextAt: null,
        startCount: 0,
        finalists: null,
        eliminated: [],
        standings: null,
        players: new Map(),
        timers: [],
        images: new Map(),
        match: null,
        roster: [],
        fightInputs: [],
        events: [],
        go: null,
      };
      room.players.set(msg.playerId, newPlayer(msg.playerId, msg.secret, name, conn.ws, false, avatar));
      rooms.set(room.code, room);
      if (instance) {
        room.instance = instance;
        instances.set(instance, room.code);
      }
      conn.playerId = msg.playerId;
      conn.code = room.code;
      broadcast(room);
    },

    join(conn, msg) {
      const name = cleanName(msg.name);
      const avatar = cleanAvatar(msg.avatar);
      const code = typeof msg.code === 'string' ? msg.code.trim() : '';
      const room = rooms.get(code);
      if (!name || !validIds(msg)) return send(conn.ws, { t: 'error', key: 'err.badName' });
      // 'closed', not 'error': a client reconnecting after a restart must leave the dead room, not stay on it.
      if (!room) return send(conn.ws, code ? { t: 'closed', key: 'err.roomGone', params: { code } } : { t: 'closed', key: 'err.noRoom' });
      const existing = room.players.get(msg.playerId);
      if (existing) {
        // Player ids are public (they are in every room view); only the secret proves it is the same person.
        if (existing.secret !== msg.secret) return send(conn.ws, { t: 'error', key: 'err.nameTaken' });
        // Reconnect: keep progress, swap the socket.
        if (existing.ws && existing.ws !== conn.ws) existing.ws.close(4000, 'replaced');
        existing.ws = conn.ws;
        // A new socket (reload) needs every racer's inputs and the event log from the start.
        existing.ghostSent = new Map();
        existing.eventsSent = 0;
        existing.name = name;
        existing.avatar = avatar;
      } else {
        if (room.state !== 'lobby') return send(conn.ws, { t: 'error', key: 'err.inProgress' });
        if (room.players.size >= LIMITS.maxPlayers) return send(conn.ws, { t: 'error', key: 'err.roomFull', params: { n: LIMITS.maxPlayers } });
        room.players.set(msg.playerId, newPlayer(msg.playerId, msg.secret, name, conn.ws, false, avatar));
      }
      if (conn.code && conn.code !== code) leave(conn);
      conn.playerId = msg.playerId;
      conn.code = code;
      tidy(room);
    },

    leave(conn) {
      leave(conn);
      send(conn.ws, { t: 'left' });
    },

    setRounds(conn, msg) {
      const room = hostRoom(conn);
      const rounds = cleanRounds(msg.rounds, new Set(room?.images.keys()));
      if (!room || room.state !== 'lobby') return;
      if (!rounds) return send(conn.ws, { t: 'error', key: 'err.rounds', params: { n: LIMITS.maxRounds } });
      room.rounds = rounds;
      broadcast(room);
    },

    setFinalists(conn, msg) {
      const room = hostRoom(conn);
      if (!room || room.state !== 'lobby') return;
      const n = msg.n;
      const ok = n === null || (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= LIMITS.maxPlayers);
      if (!ok) return send(conn.ws, { t: 'error', key: 'err.finalists', params: { n: LIMITS.maxPlayers } });
      room.finalists = n;
      broadcast(room);
    },

    addBot(conn) {
      const room = hostRoom(conn);
      if (!room || room.state !== 'lobby') return;
      if (room.players.size >= LIMITS.maxPlayers) return send(conn.ws, { t: 'error', key: 'err.roomFull', params: { n: LIMITS.maxPlayers } });
      const names = new Set([...room.players.values()].map((p) => p.name));
      let n = 1;
      while (names.has(`Bot ${n}`)) n++;
      const id = `bot-${randomUUID()}`;
      room.players.set(id, newPlayer(id, randomUUID(), `Bot ${n}`, null, true));
      broadcast(room);
    },

    removeBot(conn, msg) {
      const room = hostRoom(conn);
      const p = room && typeof msg.id === 'string' ? room.players.get(msg.id) : undefined;
      if (!room || room.state !== 'lobby' || !p?.bot) return;
      room.players.delete(p.id);
      broadcast(room);
    },

    start(conn) {
      const room = hostRoom(conn);
      if (!room || room.state !== 'lobby') return;
      // Players who dropped in the lobby don't take part.
      for (const [id, p] of room.players) if (!p.ws && !p.bot) room.players.delete(id);
      if (room.players.size < LIMITS.minPlayers) return send(conn.ws, { t: 'error', key: 'err.minPlayers' });
      room.startCount = room.players.size;
      room.standings = null;
      for (const p of room.players.values()) Object.assign(p, { out: null, lastRank: 0 });
      beginRound(room, 0);
    },

    progress(conn, msg) {
      const r = racer(conn);
      if (!r) return;
      if (!r.p.run) return puzzleProgress(r.room, r.p, msg.moves);
      if (!takeInputs(r.room, r.p, msg.moves)) return;
      worldIntake(r.room, r.p);
      if (!Number.isInteger(msg.tick) || (msg.tick as number) < 0) return;
      // Display only: lets spectators replay right behind the player instead of behind the judge.
      const nowTick = Math.floor((Date.now() - r.room.startAt!) / TICK_MS);
      r.p.liveTick = Math.max(r.p.liveTick, Math.min(msg.tick as number, nowTick + INPUT_AHEAD_TICKS));
      feedWatchers(r.room, r.p);
      relayWorld(r.room, r.p);
    },

    pointer(conn, msg) {
      const r = racer(conn);
      if (!r || !isPointer(msg.p)) return;
      const { room, p } = r;
      const now = Date.now();
      if (now - p.pointerWindow >= 1000) [p.pointerWindow, p.pointerCount] = [now, 0];
      if (++p.pointerCount > MAX_POINTERS_PER_SEC) return;
      const out: ServerMsg = { t: 'pointer', id: p.id, p: msg.p };
      for (const w of room.players.values()) if (w.watch === p.id) send(w.ws, out);
    },

    watch(conn, msg) {
      const room = roomOf(conn);
      const p = room && conn.playerId ? room.players.get(conn.playerId) : undefined;
      if (!room || !p || racing(room, p)) return;
      if (room.state !== 'playing' && !(room.state === 'countdown' && p.out !== null)) return;
      const target = typeof msg.id === 'string' ? room.players.get(msg.id) : undefined;
      if (!watchable(room.rounds[room.round].game) || !target || target.out !== null || target === p) return;
      p.watch = target.id;
      p.watchSent = 0;
      p.watchRef = null;
      feedWatchers(room);
      broadcast(room);
    },

    finish(conn, msg) {
      const r = racer(conn);
      if (!r) return;
      const { room, p } = r;
      if (p.run) {
        // The runner says it fell: its log is complete, so judge it up to now instead of waiting.
        takeInputs(room, p, msg.moves);
        worldIntake(room, p);
        stepRunner(room, p, Date.now() - room.startAt!);
        feedWatchers(room, p);
        relayWorld(room, p);
        if (p.deadMs === null && p.finishedMs === null) return;
        if (survivalDecided(room)) closeRound(room);
        else broadcast(room);
        return;
      }
      const err = puzzleFinish(room, p, msg.moves);
      if (err) send(conn.ws, { t: 'error', key: err });
    },

    input(conn, msg) {
      const r = racer(conn);
      if (!r || !r.room.match) return;
      const { room, p } = r;
      const i = room.roster.indexOf(p.id);
      const { dir, dash } = msg;
      if (i < 0 || !Number.isInteger(dir) || (dir as number) < IDLE || (dir as number) > 15 || (dash !== 0 && dash !== 1)) return;
      const now = Date.now();
      if (now - p.inputWindow >= 1000) [p.inputWindow, p.inputCount] = [now, 0];
      if (++p.inputCount > MAX_INPUTS_PER_SEC) return;
      // A dash stays pending until the next tick uses it.
      room.fightInputs[i] = { dir: dir as number, dash: room.fightInputs[i].dash || dash === 1 };
    },

    loaded(conn) {
      const room = roomOf(conn);
      const p = room && conn.playerId ? room.players.get(conn.playerId) : undefined;
      if (!room || !p || !room.go || p.out !== null || p.loaded) return;
      p.loaded = true;
      broadcast(room);
      goIfLoaded(room);
    },

    reset(conn) {
      const room = hostRoom(conn);
      if (!room || room.state !== 'final') return;
      clearTimers(room);
      for (const [id, p] of room.players) if (!p.ws && !p.bot) room.players.delete(id);
      Object.assign(room, { state: 'lobby', round: -1, seed: null, puzzle: null, goal: 0, startAt: null, endAt: null, nextAt: null, eliminated: [], standings: null });
      for (const p of room.players.values()) Object.assign(p, { out: null, finishedMs: null, done: 0, doneAt: 0, timedOut: false, lastRank: 0, ...noRun() });
      broadcast(room);
    },
  };

  return {
    handle(ws: WebSocket): void {
      const conn: Conn = { ws, playerId: null, code: null };
      ws.on('message', (raw) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (typeof msg !== 'object' || msg === null) return;
        const fn = typeof msg.t === 'string' && Object.hasOwn(handlers, msg.t) ? handlers[msg.t] : undefined;
        if (fn) fn(conn, msg);
      });
      ws.on('close', () => {
        const room = roomOf(conn);
        const p = room && conn.playerId ? room.players.get(conn.playerId) : undefined;
        if (!room || !p || p.ws !== ws) return;
        // In the lobby a dropped player simply leaves; later they keep their seat until the next reset.
        if (room.state === 'lobby') room.players.delete(p.id);
        else p.ws = null;
        tidy(room);
        goIfLoaded(room);
      });
    },
    roomCount: () => rooms.size,
    /** Whether a room with this code is open (an invite link checks before anyone types a name). */
    hasRoom: (code: string) => rooms.has(code),

    /** Host-only photo upload in the lobby; `status` is the HTTP code for a refusal. */
    addImage(code: string, playerId: string, secret: string, body: Buffer): { id: string } | { error: Key; params?: Params; status: number } {
      const room = rooms.get(code);
      if (!room) return { error: 'err.noRoom', status: 404 };
      const p = room.players.get(playerId);
      if (!p || p.secret !== secret || room.hostId !== playerId) return { error: 'err.hostOnly', status: 403 };
      if (room.state !== 'lobby') return { error: 'err.started', status: 403 };
      if (body.length > LIMITS.maxImageBytes) return { error: 'err.tooBig', status: 413 };
      if (body.length < 4 || body[0] !== 0xff || body[1] !== 0xd8 || body[2] !== 0xff) return { error: 'err.notJpeg', status: 400 };
      const used = new Set(room.rounds.map((r) => r.image));
      for (const old of room.images.keys()) {
        if (room.images.size < LIMITS.maxImages) break;
        if (!used.has(old)) dropImage(room, old);
      }
      if (room.images.size >= LIMITS.maxImages) return { error: 'err.maxImages', params: { n: LIMITS.maxImages }, status: 413 };
      // Every room together: a script opening many rooms must not fill the server's memory.
      if (imageBytes + body.length > imageBudget) return { error: 'err.noSpace', status: 503 };
      const id = randomUUID();
      room.images.set(id, body);
      imageBytes += body.length;
      return { id };
    },

    getImage: (code: string, id: string) => rooms.get(code)?.images.get(id) ?? null,
  };
}
