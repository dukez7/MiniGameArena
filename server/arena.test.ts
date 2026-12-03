import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { solve as solveLiquid } from '../games/liquid/core/solver.ts';
import { solve as solveNut } from '../games/nut/core/solver.ts';
import { GAMES, type Move } from '../games/registry.ts';
import type { RoomView, RoundSpec, ServerMsg } from '../src/net/protocol.ts';
import { createArena } from './arena.ts';

type Handler = (data?: unknown) => void;

function fakeSocket() {
  const handlers: Record<string, Handler> = {};
  const sent: ServerMsg[] = [];
  const ws = {
    OPEN: 1,
    readyState: 1,
    send: (s: string) => sent.push(JSON.parse(s)),
    on: (ev: string, fn: Handler) => (handlers[ev] = fn),
    close: () => {
      ws.readyState = 3;
      handlers.close?.();
    },
  };
  return { ws, handlers, sent };
}

const cleanName = (raw: unknown) => (typeof raw === 'string' && raw.length >= 2 ? raw : null);

function setup() {
  const hub = createArena(cleanName);
  let n = 0;
  const connect = (name: string) => {
    const s = fakeSocket();
    hub.handle(s.ws as never);
    const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
    const send = (msg: object) => s.handlers.message!(JSON.stringify(msg));
    const view = (): RoomView => {
      const rooms = s.sent.filter((m) => m.t === 'room');
      return (rooms[rooms.length - 1] as { room: RoomView }).room;
    };
    const lastError = () => [...s.sent].reverse().find((m) => m.t === 'error');
    const secret = `secret-${id}`;
    return { id, secret, name, send, view, lastError, close: () => s.ws.close(), sent: s.sent };
  };
  return { hub, connect };
}

function solution(v: RoomView): Move[] {
  const spec = v.rounds[v.round];
  const p = GAMES[spec.game].create(spec.diff, v.seed!);
  return (spec.game === 'liquid' ? solveLiquid : solveNut)(p.state, p.cap)!;
}

const easy = (game: 'liquid' | 'nut'): RoundSpec => ({ game, diff: 'easy', limitSec: 120 });

/** Creates a room with the given players (first is host) and rounds, and starts it. */
function room(names: string[], rounds: RoundSpec[]) {
  const { connect } = setup();
  const ps = names.map(connect);
  ps[0].send({ t: 'create', playerId: ps[0].id, secret: ps[0].secret, name: ps[0].name });
  const code = ps[0].view().code;
  for (const p of ps.slice(1)) p.send({ t: 'join', playerId: p.id, secret: p.secret, name: p.name, code });
  ps[0].send({ t: 'setRounds', rounds });
  return { ps, host: ps[0], code, connect };
}

/** Moves the clock to `ms` after the current round's startAt. */
const at = (v: RoomView, ms: number) => vi.advanceTimersByTime(v.startAt! + ms - Date.now());

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => vi.useRealTimers());

describe('arena', () => {
  it('needs two players to start and then counts down 5 s with a seed', () => {
    const { ps, host } = room(['Host', 'Bob'], [easy('liquid')]);
    ps[1].close();
    host.send({ t: 'start' });
    expect(host.lastError()).toBeTruthy();
    const r = room(['Ann', 'Ben'], [easy('liquid')]);
    r.host.send({ t: 'start' });
    const v = r.host.view();
    expect(v.state).toBe('countdown');
    expect(v.seed).not.toBeNull();
    expect(v.startAt! - Date.now()).toBe(5000);
    expect(v.endAt! - v.startAt!).toBe(120_000);
    vi.advanceTimersByTime(5000);
    expect(r.host.view().state).toBe('playing');
  });

  it('eliminates the slowest of five when everyone finishes, then starts the next round', () => {
    const { ps, host } = room(['A1', 'B2', 'C3', 'D4', 'E5'], [easy('liquid'), easy('nut'), easy('liquid')]);
    host.send({ t: 'start' });
    const v = host.view();
    const moves = solution(v);
    ps.forEach((p, i) => {
      at(v, 30_000 + i * 1000);
      p.send({ t: 'finish', moves });
    });
    const r = host.view();
    expect(r.state).toBe('result');
    expect(r.eliminated).toEqual([ps[4].id]);
    expect(r.ranking).toEqual(ps.map((p) => p.id));
    vi.advanceTimersByTime(10_000);
    const n = host.view();
    expect(n.state).toBe('countdown');
    expect(n.round).toBe(1);
    expect(n.players.filter((p) => p.out === null)).toHaveLength(4);
  });

  it('eliminates everyone who runs out of time, even past the quota', () => {
    const { ps, host } = room(['A1', 'B2', 'C3', 'D4', 'E5'], [easy('liquid'), easy('liquid'), easy('liquid')]);
    host.send({ t: 'start' });
    const v = host.view();
    const moves = solution(v);
    at(v, 30_000);
    ps[0].send({ t: 'finish', moves });
    ps[1].send({ t: 'finish', moves });
    ps[4].close(); // gone for good: still timed out at endAt
    at(v, 120_000);
    const r = host.view();
    expect(r.state).toBe('result');
    expect(new Set(r.eliminated)).toEqual(new Set([ps[2].id, ps[3].id, ps[4].id]));
    expect(r.players.find((p) => p.id === ps[2].id)!.timedOut).toBe(true);
  });

  it('lets the host pick how many players reach the final', () => {
    const { ps, host } = room(['A1', 'B2', 'C3', 'D4', 'E5', 'F6'], [easy('liquid'), easy('liquid')]);
    ps[1].send({ t: 'setFinalists', n: 2 }); // not the host: ignored
    expect(host.view().finalists).toBeNull();
    host.send({ t: 'setFinalists', n: 99 });
    expect(host.lastError()).toBeTruthy();
    host.send({ t: 'setFinalists', n: 5 });
    expect(host.view().finalists).toBe(5);
    host.send({ t: 'start' });
    const v = host.view();
    const moves = solution(v);
    ps.forEach((p, i) => {
      at(v, 30_000 + i * 1000);
      p.send({ t: 'finish', moves });
    });
    expect(host.view().eliminated).toEqual([ps[5].id]); // 6 players → 5 finalists
    host.send({ t: 'setFinalists', n: 2 }); // only in the lobby
    expect(host.view().finalists).toBe(5);
  });

  it('guarantees the chosen prize winners reach the final even when most time out', () => {
    const { ps, host } = room(['A1', 'B2', 'C3', 'D4', 'E5', 'F6'], [easy('liquid'), easy('liquid')]);
    host.send({ t: 'setFinalists', n: 4 });
    host.send({ t: 'start' });
    const v = host.view();
    const moves = solution(v);
    at(v, 30_000);
    ps[0].send({ t: 'finish', moves });
    at(v, 120_000); // five players time out
    const r = host.view();
    expect(r.eliminated).toHaveLength(2);
    expect(r.players.filter((p) => p.out === null)).toHaveLength(4);
  });

  it('ranks by progress when nobody finishes and only applies the quota', () => {
    const { ps, host } = room(['Ann', 'Bob', 'Cat'], [easy('liquid'), easy('liquid')]);
    host.send({ t: 'start' });
    const v = host.view();
    const moves = solution(v);
    // Progress = prefix of the solution until 1 or 2 tubes are done.
    const p = GAMES.liquid.create('easy', v.seed!);
    const prefixFor = (target: number) => {
      const s = GAMES.liquid.create('easy', v.seed!).state;
      for (let i = 0; i < moves.length; i++) {
        GAMES.liquid.apply(s, moves[i], p.cap);
        if (GAMES.liquid.doneCount(s, p.cap) >= target) return moves.slice(0, i + 1);
      }
      throw new Error('no prefix');
    };
    at(v, 10_000);
    ps[1].send({ t: 'progress', moves: prefixFor(2) });
    at(v, 20_000);
    ps[0].send({ t: 'progress', moves: prefixFor(2) });
    ps[2].send({ t: 'progress', moves: prefixFor(1) });
    at(v, 120_000);
    const r = host.view();
    expect(r.ranking).toEqual([ps[1].id, ps[0].id, ps[2].id]);
    expect(r.eliminated).toEqual([ps[2].id]); // quota(3,3,0,2) = 1
    expect(r.state).toBe('result');
  });

  it('ignores illegal progress, progress from eliminated players and late finishes', () => {
    const { ps, host } = room(['Ann', 'Bob', 'Cat', 'Dan'], [easy('liquid'), easy('liquid'), easy('liquid')]);
    host.send({ t: 'start' });
    let v = host.view();
    at(v, 10_000);
    ps[0].send({ t: 'progress', moves: [[0, 0]] });
    expect(host.view().players[0].done).toBe(0);
    const moves = solution(v);
    at(v, 30_000);
    for (const p of ps.slice(0, 3)) p.send({ t: 'finish', moves });
    at(v, 120_000); // Dan times out
    expect(host.view().eliminated).toEqual([ps[3].id]);
    vi.advanceTimersByTime(10_000);
    v = host.view();
    at(v, 30_000);
    ps[3].send({ t: 'progress', moves: solution(v).slice(0, 3) });
    expect(host.view().players.find((p) => p.id === ps[3].id)!.done).toBe(0);
    // A finish after endAt is rejected even before the round timer has fired.
    vi.setSystemTime(v.endAt! + 1);
    ps[0].send({ t: 'finish', moves: solution(v) });
    expect(host.view().players[0].finishedMs).toBeNull();
  });

  it('keeps running when the host drops and hands the host role on', () => {
    const { ps, host } = room(['Ann', 'Bob', 'Cat'], [easy('liquid')]);
    host.send({ t: 'start' });
    const v = host.view();
    host.close();
    const moves = solution(v);
    at(v, 30_000);
    ps[1].send({ t: 'finish', moves });
    at(v, 120_000);
    const f = ps[1].view();
    expect(f.state).toBe('final');
    expect(f.hostId).not.toBe(host.id);
    expect(f.standings![0]).toBe(ps[1].id);
  });

  it('keeps the tournament going when the host is eliminated', () => {
    const { ps, host } = room(['Host', 'Bob', 'Cat', 'Dan'], [easy('liquid'), easy('nut'), easy('liquid')]);
    host.send({ t: 'start' });
    let v = host.view();
    let moves = solution(v);
    at(v, 30_000);
    for (const p of ps.slice(1)) p.send({ t: 'finish', moves });
    at(v, 120_000); // the host never finishes and times out
    expect(host.view().eliminated).toEqual([host.id]);
    vi.advanceTimersByTime(10_000);
    v = host.view();
    expect(v.state).toBe('countdown');
    expect(v.round).toBe(1);
    // The eliminated host can no longer race...
    vi.advanceTimersByTime(5000);
    moves = solution(v);
    at(v, 30_000);
    host.send({ t: 'finish', moves });
    expect(host.view().players.find((p) => p.id === host.id)!.finishedMs).toBeNull();
    // ...but still watches every round through to the final, and keeps the host role for the next event.
    ps.slice(1).forEach((p, i) => {
      at(v, 31_000 + i * 1000);
      p.send({ t: 'finish', moves });
    });
    expect(host.view().state).toBe('result');
    vi.advanceTimersByTime(10_000);
    v = host.view();
    expect(v.round).toBe(2);
    moves = solution(v);
    const left = v.players.filter((p) => p.out === null);
    left.forEach((p, i) => {
      at(v, 30_000 + i * 1000);
      ps.find((x) => x.id === p.id)!.send({ t: 'finish', moves });
    });
    const f = host.view();
    expect(f.state).toBe('final');
    expect(f.hostId).toBe(host.id);
    expect(f.standings![f.standings!.length - 1]).toBe(host.id);
    host.send({ t: 'reset' });
    expect(host.view().state).toBe('lobby');
  });

  it('builds overall standings at the final and resets to the lobby', () => {
    const { ps, host } = room(['Ann', 'Bob', 'Cat', 'Dan'], [easy('liquid'), easy('nut')]);
    host.send({ t: 'start' });
    let v = host.view();
    let moves = solution(v);
    ps.forEach((p, i) => {
      at(v, 30_000 + i * 1000);
      p.send({ t: 'finish', moves });
    });
    expect(host.view().eliminated).toEqual([ps[3].id]); // quota(4,4,0,2) = 1
    vi.advanceTimersByTime(10_000);
    v = host.view();
    moves = solution(v);
    [2, 0, 1].forEach((i, k) => {
      at(v, 30_000 + k * 1000);
      ps[i].send({ t: 'finish', moves });
    });
    const f = host.view();
    expect(f.state).toBe('final');
    expect(f.standings).toEqual([ps[2].id, ps[0].id, ps[1].id, ps[3].id]);
    host.send({ t: 'reset' });
    const l = host.view();
    expect(l.state).toBe('lobby');
    expect(l.rounds).toHaveLength(2);
    expect(l.players.every((p) => p.out === null)).toBe(true);
  });

  it('validates setRounds', () => {
    const { ps, host } = room(['Ann', 'Bob'], [easy('liquid')]);
    ps[1].send({ t: 'setRounds', rounds: [easy('nut'), easy('nut')] });
    expect(host.view().rounds).toHaveLength(1);
    host.send({ t: 'setRounds', rounds: Array(11).fill(easy('nut')) });
    expect(host.view().rounds).toHaveLength(1);
    host.send({ t: 'setRounds', rounds: [{ game: 'nut', diff: 'hard', limitSec: 5 }] });
    expect(host.view().rounds[0]).toEqual({ game: 'nut', diff: 'hard', limitSec: 30 });
    host.send({ t: 'setRounds', rounds: [{ game: 'chess', diff: 'hard', limitSec: 60 }] });
    expect(host.view().rounds[0].game).toBe('nut');
  });

  it('lets only known players back in once the tournament has started', () => {
    const { ps, host, code, connect } = room(['Ann', 'Bob'], [easy('liquid')]);
    host.send({ t: 'start' });
    ps[1].close();
    const bob = connect('Bob');
    bob.send({ t: 'join', playerId: ps[1].id, secret: ps[1].secret, name: 'Bob', code });
    expect(bob.lastError()).toBeUndefined();
    expect(bob.view().players.find((p) => p.id === ps[1].id)!.connected).toBe(true);
    const eve = connect('Eve');
    eve.send({ t: 'join', playerId: eve.id, secret: eve.secret, name: 'Eve', code });
    expect(eve.lastError()).toBeTruthy();
  });

  it('refuses to hand a seat to someone who only knows the public player id', () => {
    const { ps, code, connect } = room(['Ann', 'Bob'], [easy('liquid')]);
    const thief = connect('Eve');
    thief.send({ t: 'join', playerId: ps[1].id, secret: 'guess', name: 'Eve', code });
    expect(thief.lastError()).toBeTruthy();
    expect(ps[0].view().players.find((p) => p.id === ps[1].id)!.name).toBe('Bob');
    expect(ps[1].view().players.find((p) => p.id === ps[1].id)!.connected).toBe(true);
  });
});
