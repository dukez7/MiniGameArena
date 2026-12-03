// Room hub and tournament state machine. Adapted from Cyber Liquid Tubes' rooms.ts.
import { randomInt } from 'node:crypto';
import type { WebSocket } from 'ws';
import { GAMES, isDiffKey, isGameId, isMove, type Move, type Puzzle } from '../games/registry.ts';
import { LIMITS, type PlayerView, type RoomState, type RoomView, type RoundSpec, type ServerMsg } from '../src/net/protocol.ts';
import { eliminate, finalTarget, overallStandings, quota, rankRound } from './rules.ts';

const MIN_MS_PER_MOVE = 120;
const MAX_MOVES = 3000;
/** A room whose players have all dropped is kept this long so they can reconnect. */
const EMPTY_ROOM_TTL_MS = 60_000;

interface Player {
  id: string;
  /** Known only to the player's own browser; required to take the seat back over. */
  secret: string;
  name: string;
  ws: WebSocket | null;
  out: number | null;
  finishedMs: number | null;
  done: number;
  doneAt: number;
  timedOut: boolean;
  /** Place in the last round this player played (0-based). */
  lastRank: number;
}

interface Room {
  code: string;
  hostId: string;
  rounds: RoundSpec[];
  /** Finalists the host asked for; null = automatic (3, or 2 if fewer than 4 start). */
  finalists: number | null;
  round: number;
  state: RoomState;
  seed: number | null;
  puzzle: Puzzle | null;
  startAt: number | null;
  endAt: number | null;
  nextAt: number | null;
  startCount: number;
  eliminated: string[];
  standings: string[] | null;
  players: Map<string, Player>;
  timers: NodeJS.Timeout[];
}

interface Conn {
  ws: WebSocket;
  playerId: string | null;
  code: string | null;
}

const newPlayer = (id: string, secret: string, name: string, ws: WebSocket): Player => ({
  id,
  secret,
  name,
  ws,
  out: null,
  finishedMs: null,
  done: 0,
  doneAt: 0,
  timedOut: false,
  lastRank: 0,
});

/** Validates a host's round list; null if unusable. */
export function cleanRounds(raw: unknown): RoundSpec[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > LIMITS.maxRounds) return null;
  const out: RoundSpec[] = [];
  for (const r of raw as Record<string, unknown>[]) {
    if (typeof r !== 'object' || r === null || !isGameId(r.game) || !isDiffKey(r.diff)) return null;
    const sec = Number.isFinite(r.limitSec) ? Math.round(r.limitSec as number) : LIMITS.defaultLimitSec[r.diff];
    out.push({ game: r.game, diff: r.diff, limitSec: Math.min(LIMITS.maxLimitSec, Math.max(LIMITS.minLimitSec, sec)) });
  }
  return out;
}

const validIds = (msg: Record<string, unknown>): msg is { playerId: string; secret: string } =>
  typeof msg.playerId === 'string' && msg.playerId.length >= 8 && msg.playerId.length <= 64 &&
  typeof msg.secret === 'string' && msg.secret.length >= 8 && msg.secret.length <= 128;

export function createArena(cleanName: (raw: unknown) => string | null) {
  const rooms = new Map<string, Room>();

  const send = (ws: WebSocket | null, msg: ServerMsg) => {
    if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };

  const alive = (room: Room) => [...room.players.values()].filter((p) => p.out === null);
  const connected = (room: Room) => [...room.players.values()].filter((p) => p.ws);
  const liveRanking = (room: Room) => rankRound(alive(room));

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
    total: room.puzzle?.total ?? 0,
    ranking: room.state === 'playing' || room.state === 'countdown' ? liveRanking(room) : roundRanking(room),
    eliminated: room.eliminated,
    standings: room.standings,
    players: [...room.players.values()].map(
      (p): PlayerView => ({
        id: p.id,
        name: p.name,
        connected: !!p.ws,
        out: p.out,
        finishedMs: p.finishedMs,
        done: p.done,
        doneAt: p.doneAt,
        timedOut: p.timedOut,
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
  };

  const later = (room: Room, at: number, fn: () => void) => {
    room.timers.push(setTimeout(fn, Math.max(0, at - Date.now())));
  };

  /** Hands the host role on if needed and drops the room once nobody is left. */
  const tidy = (room: Room) => {
    if (room.players.size === 0) {
      clearTimers(room);
      rooms.delete(room.code);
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
          clearTimers(room);
          rooms.delete(room.code);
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
    room.puzzle = GAMES[spec.game].create(spec.diff, room.seed);
    room.state = 'countdown';
    room.startAt = Date.now() + LIMITS.countdownMs;
    room.endAt = room.startAt + spec.limitSec * 1000;
    room.nextAt = null;
    room.eliminated = [];
    for (const p of alive(room)) Object.assign(p, { finishedMs: null, done: 0, doneAt: 0, timedOut: false });
    later(room, room.startAt, () => {
      room.state = 'playing';
      broadcast(room);
    });
    later(room, room.endAt, () => closeRound(room));
    broadcast(room);
  };

  const closeRound = (room: Room) => {
    if (room.state !== 'playing' && room.state !== 'countdown') return;
    clearTimers(room);
    const players = alive(room);
    for (const p of players) if (p.finishedMs === null) p.timedOut = true;
    const ranked = rankRound(players);
    ranked.forEach((id, i) => (room.players.get(id)!.lastRank = i));
    const finished = new Set(players.filter((p) => p.finishedMs !== null).map((p) => p.id));
    const isFinal = room.round === room.rounds.length - 1;
    const q = quota(players.length, room.startCount, room.round, room.rounds.length, room.finalists);
    const keep = room.finalists === null ? 1 : finalTarget(room.startCount, room.finalists);
    room.eliminated = eliminate(ranked, finished, q, isFinal, keep);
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
    if (room && p) {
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
    if (!room || !p || room.state !== 'playing' || p.out !== null || p.finishedMs !== null) return null;
    if (Date.now() >= room.endAt!) return null;
    return { room, p };
  };

  /** Applies moves to a fresh copy of the round's puzzle; null if any move is illegal. */
  const replayDone = (room: Room, raw: unknown): { done: number; count: number } | null => {
    if (!Array.isArray(raw) || raw.length > MAX_MOVES || !raw.every(isMove)) return null;
    const game = GAMES[room.rounds[room.round].game];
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
      if (!name || !validIds(msg)) return send(conn.ws, { t: 'error', msg: 'Tên không hợp lệ' });
      leave(conn);
      const room: Room = {
        code: newCode(),
        hostId: msg.playerId,
        rounds: [{ game: 'liquid', diff: 'easy', limitSec: LIMITS.defaultLimitSec.easy }],
        round: -1,
        state: 'lobby',
        seed: null,
        puzzle: null,
        startAt: null,
        endAt: null,
        nextAt: null,
        startCount: 0,
        finalists: null,
        eliminated: [],
        standings: null,
        players: new Map(),
        timers: [],
      };
      room.players.set(msg.playerId, newPlayer(msg.playerId, msg.secret, name, conn.ws));
      rooms.set(room.code, room);
      conn.playerId = msg.playerId;
      conn.code = room.code;
      broadcast(room);
    },

    join(conn, msg) {
      const name = cleanName(msg.name);
      const code = typeof msg.code === 'string' ? msg.code.trim() : '';
      const room = rooms.get(code);
      if (!name || !validIds(msg)) return send(conn.ws, { t: 'error', msg: 'Tên không hợp lệ' });
      if (!room) return send(conn.ws, { t: 'error', msg: `Không có phòng ${code || 'này'}. Kiểm tra lại mã.` });
      const existing = room.players.get(msg.playerId);
      if (existing) {
        // Player ids are public (they are in every room view); only the secret proves it is the same person.
        if (existing.secret !== msg.secret) return send(conn.ws, { t: 'error', msg: 'Tên người chơi này đang được dùng trong phòng.' });
        // Reconnect: keep progress, swap the socket.
        if (existing.ws && existing.ws !== conn.ws) existing.ws.close(4000, 'replaced');
        existing.ws = conn.ws;
        existing.name = name;
      } else {
        if (room.state !== 'lobby') return send(conn.ws, { t: 'error', msg: 'Giải đấu đang diễn ra, chờ giải sau nhé.' });
        if (room.players.size >= LIMITS.maxPlayers) return send(conn.ws, { t: 'error', msg: `Phòng đã đủ ${LIMITS.maxPlayers} người.` });
        room.players.set(msg.playerId, newPlayer(msg.playerId, msg.secret, name, conn.ws));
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
      const rounds = cleanRounds(msg.rounds);
      if (!room || room.state !== 'lobby') return;
      if (!rounds) return send(conn.ws, { t: 'error', msg: `Giải cần từ 1 đến ${LIMITS.maxRounds} màn hợp lệ.` });
      room.rounds = rounds;
      broadcast(room);
    },

    setFinalists(conn, msg) {
      const room = hostRoom(conn);
      if (!room || room.state !== 'lobby') return;
      const n = msg.n;
      const ok = n === null || (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= LIMITS.maxPlayers);
      if (!ok) return send(conn.ws, { t: 'error', msg: `Số người vào chung kết phải từ 1 đến ${LIMITS.maxPlayers}.` });
      room.finalists = n;
      broadcast(room);
    },

    start(conn) {
      const room = hostRoom(conn);
      if (!room || room.state !== 'lobby') return;
      // Players who dropped in the lobby don't take part.
      for (const [id, p] of room.players) if (!p.ws) room.players.delete(id);
      if (room.players.size < LIMITS.minPlayers) return send(conn.ws, { t: 'error', msg: 'Cần ít nhất 2 người để bắt đầu.' });
      room.startCount = room.players.size;
      room.standings = null;
      for (const p of room.players.values()) Object.assign(p, { out: null, lastRank: 0 });
      beginRound(room, 0);
    },

    progress(conn, msg) {
      const r = racer(conn);
      if (!r) return;
      const res = replayDone(r.room, msg.moves);
      if (!res) return;
      // Best progress counts: a restart doesn't lose what was already reached.
      if (res.done > r.p.done) {
        r.p.done = res.done;
        r.p.doneAt = Date.now() - r.room.startAt!;
        broadcast(r.room);
      }
    },

    finish(conn, msg) {
      const r = racer(conn);
      if (!r) return;
      const { room, p } = r;
      const res = replayDone(room, msg.moves);
      if (!res || res.done !== room.puzzle!.total) return send(conn.ws, { t: 'error', msg: 'Máy chủ không xác nhận được lời giải.' });
      const timeMs = Date.now() - room.startAt!;
      if (timeMs < res.count * MIN_MS_PER_MOVE) return send(conn.ws, { t: 'error', msg: 'Thời gian không hợp lệ.' });
      p.finishedMs = timeMs;
      p.done = room.puzzle!.total;
      p.doneAt = timeMs;
      if (alive(room).every((x) => x.finishedMs !== null)) closeRound(room);
      else broadcast(room);
    },

    reset(conn) {
      const room = hostRoom(conn);
      if (!room || room.state !== 'final') return;
      clearTimers(room);
      for (const [id, p] of room.players) if (!p.ws) room.players.delete(id);
      Object.assign(room, { state: 'lobby', round: -1, seed: null, puzzle: null, startAt: null, endAt: null, nextAt: null, eliminated: [], standings: null });
      for (const p of room.players.values()) Object.assign(p, { out: null, finishedMs: null, done: 0, doneAt: 0, timedOut: false, lastRank: 0 });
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
      });
    },
    roomCount: () => rooms.size,
  };
}
