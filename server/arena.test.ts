import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { solve as solveLiquid } from '../games/liquid/core/solver.ts';
import { solve as solveNut } from '../games/nut/core/solver.ts';
import { GAMES, type Move } from '../games/registry.ts';
import { LIMITS, type RoomView, type RoundSpec, type ServerMsg } from '../src/net/protocol.ts';
import { advance, autoplay, createRun, goalTicks, RESTART, TICK_MS } from '../games/runner/core/sim.ts';
import { autoplay as whackAutoplay, createSession as createWhack, goalFor, holeCount, popsAt, RAT } from '../games/whack/core/sim.ts';
import { BLAST_R, type Snap } from '../games/sumo/core/sim.ts';
import * as stack from '../games/stack/core/sim.ts';
import * as hook from '../games/hook/core/sim.ts';
import * as tower from '../games/tower/core/sim.ts';
import * as drift from '../games/drift/core/sim.ts';
import { isSpace } from '../games/drift/core/track.ts';
import { createArena } from './arena.ts';
import { randomInt } from 'node:crypto';

vi.mock('node:crypto', async (orig) => {
  const m = await orig<typeof import('node:crypto')>();
  return { ...m, randomInt: vi.fn(m.randomInt) };
});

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

function setup(loadWaitMs = 0) {
  const hub = createArena(cleanName, { loadWaitMs });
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
  const p = GAMES[spec.game as 'liquid' | 'nut'].create(spec.diff, v.seed!);
  return (spec.game === 'liquid' ? solveLiquid : solveNut)(p.state, p.cap)!;
}

const easy = (game: 'liquid' | 'nut'): RoundSpec => ({ game, diff: 'easy', limitSec: 120 });

/** Creates a room with the given players (first is host) and rounds, and starts it. */
function room(names: string[], rounds: RoundSpec[], loadWaitMs = 0) {
  const { hub, connect } = setup(loadWaitMs);
  const ps = names.map(connect);
  ps[0].send({ t: 'create', playerId: ps[0].id, secret: ps[0].secret, name: ps[0].name });
  const code = ps[0].view().code;
  for (const p of ps.slice(1)) p.send({ t: 'join', playerId: p.id, secret: p.secret, name: p.name, code });
  ps[0].send({ t: 'setRounds', rounds });
  return { ps, host: ps[0], code, connect, hub };
}

/** Moves the clock to `ms` after the current round's startAt. */
const at = (v: RoomView, ms: number) => vi.advanceTimersByTime(v.startAt! + ms - Date.now());
/** Moves the clock to the round's end. */
const toEnd = (v: RoomView) => at(v, v.endAt! - v.startAt!);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(randomInt).mockRestore();
});

describe('arena', () => {
  it('starts the countdown only once every connected racer has loaded, or at the load limit', () => {
    const { ps, host } = room(['Host', 'Bob', 'Cat'], [easy('liquid'), easy('nut')], LIMITS.loadWaitMs);
    host.send({ t: 'addBot' });
    host.send({ t: 'start' });
    expect(host.view().state).toBe('countdown');
    expect(host.view().startAt).toBeNull();
    host.send({ t: 'loaded' });
    ps[1].send({ t: 'loaded' });
    expect(host.view().startAt).toBeNull();
    expect(host.view().players.filter((p) => p.loaded).map((p) => p.name)).toEqual(['Host', 'Bob']);
    vi.advanceTimersByTime(3000);
    ps[2].close();
    expect(host.view().startAt! - Date.now()).toBe(LIMITS.countdownMs);
    vi.advanceTimersByTime(LIMITS.countdownMs);
    expect(host.view().state).toBe('playing');
    host.send({ t: 'finish', moves: solution(host.view()) });
    vi.advanceTimersByTime(host.view().endAt! - Date.now() + LIMITS.resultMs);
    expect(host.view().round).toBe(1);
    expect(host.view().startAt).toBeNull();
    vi.advanceTimersByTime(LIMITS.loadWaitMs - 1);
    expect(host.view().startAt).toBeNull();
    vi.advanceTimersByTime(1);
    expect(host.view().startAt! - Date.now()).toBe(LIMITS.countdownMs);
  });

  it('needs two players to start and then counts down 5 s with a seed', () => {
    const { ps, host } = room(['Host', 'Bob'], [easy('liquid')]);
    ps[1].close();
    host.send({ t: 'start' });
    expect(host.lastError()).toEqual({ t: 'error', key: 'err.minPlayers' });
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

  it('eliminates players who run out of time, past the quota but never below the final target', () => {
    const { ps, host } = room(['A1', 'B2', 'C3', 'D4', 'E5'], [easy('liquid'), easy('liquid'), easy('liquid')]);
    host.send({ t: 'start' });
    const v = host.view();
    const moves = solution(v);
    at(v, 30_000);
    ps[0].send({ t: 'finish', moves });
    ps[1].send({ t: 'finish', moves });
    ps[4].close(); // gone for good: still timed out at endAt
    toEnd(v); // the full clock runs out
    const r = host.view();
    expect(r.state).toBe('result');
    // Quota is 1, three timed out, but 5 starters aim for 3 finalists: only 2 of the timeouts go.
    expect(r.eliminated).toHaveLength(2);
    for (const id of r.eliminated) expect([ps[2].id, ps[3].id, ps[4].id]).toContain(id);
    expect(r.players.find((p) => p.id === ps[2].id)!.timedOut).toBe(true);
  });

  it('keeps the full clock after the first player finishes', () => {
    const { ps, host } = room(['A1', 'B2', 'C3'], [easy('liquid'), easy('liquid'), easy('liquid')]);
    host.send({ t: 'start' });
    const v = host.view();
    at(v, 30_000);
    ps[0].send({ t: 'finish', moves: solution(v) });
    expect(host.view().endAt).toBe(v.endAt);
    at(v, v.endAt! - v.startAt! - 1);
    expect(host.view().state).toBe('playing');
    vi.advanceTimersByTime(1);
    expect(host.view().state).not.toBe('playing');
  });

  it('sends a finisher who watches a puzzle player their move list, at once and on each change', () => {
    const { ps, host } = room(['A1', 'B2', 'C3'], [easy('liquid'), easy('liquid'), easy('liquid')]);
    host.send({ t: 'start' });
    const v = host.view();
    at(v, 30_000);
    const sol = solution(v);
    ps[1].send({ t: 'progress', moves: sol.slice(0, 2) });
    ps[2].send({ t: 'watch', id: ps[1].id });
    ps[0].send({ t: 'finish', moves: sol });
    ps[0].send({ t: 'watch', id: ps[1].id });
    ps[1].send({ t: 'progress', moves: sol.slice(0, 3) });
    const feeds = ps[0].sent.filter((m): m is Extract<ServerMsg, { t: 'feed' }> => m.t === 'feed');
    expect(feeds.map((f) => f.moves)).toEqual([sol.slice(0, 2), sol.slice(0, 3)]);
    expect(feeds.every((f) => f.id === ps[1].id && f.from === 0)).toBe(true);
    expect(ps[2].sent.some((m) => m.t === 'feed')).toBe(false);
  });

  it('shows whom a player watches while the round is played, and keeps only well-formed Discord pictures', () => {
    const { ps, host, code } = room(['A1', 'B2', 'C3'], [easy('liquid'), easy('liquid'), easy('liquid')]);
    const pic = '123456789012345678/0123456789abcdef0123456789abcdef';
    ps[1].send({ t: 'join', playerId: ps[1].id, secret: ps[1].secret, name: ps[1].name, code, avatar: pic });
    ps[2].send({ t: 'join', playerId: ps[2].id, secret: ps[2].secret, name: ps[2].name, code, avatar: '../x' });
    const pv = (i: number) => host.view().players.find((p) => p.id === ps[i].id)!;
    expect([pv(1).avatar, pv(2).avatar]).toEqual([pic, null]);
    host.send({ t: 'start' });
    const v = host.view();
    at(v, 30_000);
    ps[0].send({ t: 'finish', moves: solution(v) });
    ps[0].send({ t: 'watch', id: ps[1].id });
    expect(pv(0).watch).toBe(ps[1].id);
    expect(pv(2).watch).toBeNull();
  });

  it('lets the host pick how many players reach the final', () => {
    const { ps, host } = room(['A1', 'B2', 'C3', 'D4', 'E5', 'F6'], [easy('liquid'), easy('liquid')]);
    ps[1].send({ t: 'setFinalists', n: 2 }); // not the host: ignored
    expect(host.view().finalists).toBeNull();
    host.send({ t: 'setFinalists', n: 99 });
    expect(host.lastError()).toEqual({ t: 'error', key: 'err.finalists', params: { n: 16 } });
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
    toEnd(v); // five players time out
    const r = host.view();
    expect(r.eliminated).toHaveLength(2);
    expect(r.players.filter((p) => p.out === null)).toHaveLength(4);
  });

  describe('survival rounds (Neon Runner)', () => {
    const runner = (limitSec = 60): RoundSpec => ({ game: 'runner', diff: 'easy', limitSec });
    /** Autopilot inputs for this round's seed, surviving until `untilMs` (then no more inputs). */
    const inputsUntil = (v: RoomView, untilMs: number) =>
      autoplay(createRun('easy', v.seed!), Math.floor(untilMs / TICK_MS));
    /** Plays like a browser: every 500 ms each runner sends the part of its log that has happened by then. */
    const drive = (v: RoomView, runners: [ReturnType<typeof room>['ps'][number], Move[]][], fromMs: number, toMs: number) => {
      for (let ms = fromMs; ms <= toMs; ms += 500) {
        at(v, ms);
        if (host(v)?.state !== 'playing') return;
        for (const [p, log] of runners) p.send({ t: 'progress', moves: log.filter(([t]) => t * TICK_MS <= ms) });
      }
    };
    let host: (v: RoomView) => RoomView | undefined = () => undefined;

    it('counts down longer so players can read the controls', () => {
      const { host: h } = room(['A1', 'B2'], [runner()]);
      h.send({ t: 'start' });
      expect(h.view().startAt! - Date.now()).toBe(LIMITS.survivalCountdownMs);
      expect(LIMITS.survivalCountdownMs).toBe(10_000);
    });

    it('before the final, is a race to one unbroken run of 75% of the limit (orbs shorten it), with restarts after a fall', () => {
      const { ps, host: h } = room(['A1', 'B2', 'C3', 'D4', 'E5'], [runner(), runner(), runner()]);
      host = () => h.view();
      h.send({ t: 'start' });
      const v = h.view();
      expect(v.total).toBe(goalTicks(60));
      const clean = inputsUntil(v, 60_000);
      // C3 falls at once, restarts at 5 s and then runs cleanly: done 5 s after the others.
      const shifted = clean.map(([t, a]) => [t + Math.round(5_000 / TICK_MS), a] as Move);
      const comeback: Move[] = [[Math.round(5_000 / TICK_MS), RESTART], ...shifted];
      // D4 stops playing after 20 s (far from the goal even with orbs) and never restarts; E5 never presses anything.
      drive(v, [[ps[0], clean], [ps[1], clean], [ps[2], comeback], [ps[3], inputsUntil(v, 20_000)]], 500, 61_500);
      // drive stops as soon as the round closes.
      const r = h.view();
      expect(r.state).toBe('result');
      const pl = (i: number) => r.players.find((p) => p.id === ps[i].id)!;
      // Orbs shorten the distance, so a clean run gets there before 45 s; C3 is exactly the 5 s it lost behind.
      expect(pl(0).finishedMs).toBeLessThan(45_000);
      expect(pl(2).finishedMs! - pl(0).finishedMs!).toBeCloseTo(5_000, -1);
      expect(pl(3).finishedMs).toBeNull();
      expect(pl(3).done).toBeGreaterThan(pl(4).done);
      expect(r.ranking.slice(2)).toEqual([ps[2].id, ps[3].id, ps[4].id]);
      // Rule B as in the puzzles: both who did not reach the goal are out.
      expect(r.eliminated).toEqual([ps[3].id, ps[4].id]);
      expect(pl(0).deadMs).toBeNull();
    });

    it('in the final, ends as soon as one runner is left standing and ranks by who fell last', () => {
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [runner(300)]);
      host = () => h.view();
      h.send({ t: 'start' });
      const v = h.view();
      // A1 plays on; B2 stops jumping after 20 s; C3 never jumps.
      drive(v, [[ps[0], inputsUntil(v, 300_000)], [ps[1], inputsUntil(v, 20_000)]], 500, 60_000);
      const f = h.view();
      expect(f.state).toBe('final');
      expect(f.standings).toEqual([ps[0].id, ps[1].id, ps[2].id]);
      const b = f.players.find((p) => p.id === ps[1].id)!;
      expect(b.deadMs).toBeGreaterThan(20_000);
    });

    it('accepts a fall report at once, and ignores one the replay does not confirm', () => {
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [runner()]);
      host = () => h.view();
      h.send({ t: 'start' });
      const v = h.view();
      const log = inputsUntil(v, 60_000);
      // B2 never jumps; report its fall just after it happens, before the periodic judge (1.5 s behind) sees it.
      const idle = createRun('easy', v.seed!);
      advance(idle, [], 0, 1e6);
      const reportAt = Math.ceil((idle.deadTick * TICK_MS + 300) / 500) * 500;
      drive(v, [[ps[0], log]], 500, reportAt);
      const b = () => h.view().players.find((p) => p.id === ps[1].id)!;
      expect(b().deadMs).toBeNull();
      ps[1].send({ t: 'finish', moves: [] });
      ps[0].send({ t: 'finish', moves: log.filter(([t]) => t * TICK_MS <= reportAt) }); // still running per the replay
      const r = h.view();
      expect(r.players.find((p) => p.id === ps[0].id)!.deadMs).toBeNull();
      expect(r.players.find((p) => p.id === ps[1].id)!.deadMs).toBeGreaterThan(0);
    });
  });

  it('keeps the full clock after the first finisher in a goal race (Gold Claw)', () => {
    const { ps, host: h } = room(['A1', 'B2', 'C3'], [{ game: 'hook', diff: 'medium', limitSec: 120, goal: 20 }, { game: 'hook', diff: 'medium', limitSec: 120, goal: 20 }]);
    h.send({ t: 'start' });
    const v = h.view();
    const endAt = v.endAt!;
    const log = hook.autoplay(hook.createRun(v.seed!, v.total), Math.floor(100_000 / TICK_MS));
    for (let ms = 500; h.view().players.find((p) => p.id === ps[0].id)!.finishedMs === null; ms += 500) {
      expect(ms).toBeLessThan(100_000);
      at(v, ms);
      ps[0].send({ t: 'progress', moves: log.filter(([t]) => t * TICK_MS <= ms) });
    }
    expect(h.view().state).toBe('playing');
    expect(h.view().endAt).toBe(endAt);
  });

  describe('Sky Tower rounds (height goal with restarts, one-life final)', () => {
    const towerRound: RoundSpec = { game: 'tower', diff: 'medium', limitSec: 90 };
    const playUntil = (v: RoomView, untilMs: number) => tower.autoplay(tower.createRun('medium', v.seed!, v.total), Math.floor(untilMs / TICK_MS));
    const drive = (h: { view(): RoomView }, v: RoomView, players: [ReturnType<typeof room>['ps'][number], Move[]][], toMs: number, fromMs = 500) => {
      for (let ms = fromMs; ms <= toMs; ms += 500) {
        at(v, ms);
        if (h.view().state !== 'playing' || h.view().round !== v.round) return;
        for (const [p, log] of players) p.send({ t: 'progress', moves: log.filter(([t]) => t * TICK_MS <= ms) });
      }
    };

    it('a one-life final ranks by height: an idle player left standing does not win', () => {
      const { ps, host: h } = room(['A1', 'B2'], [towerRound]);
      h.send({ t: 'start' });
      const v = h.view();
      expect(v.total).toBe(0);
      // A1 places one slab, then drops far off the tower and misses; B2 never taps.
      const r = tower.createRun('medium', v.seed!, 0);
      const log: Move[] = [];
      while (tower.height(r) < 1) {
        if (tower.autopilot(r)) {
          log.push([r.tick, tower.DROP]);
          tower.applyInput(r, tower.DROP);
        }
        tower.step(r);
      }
      while (Math.abs(r.off) < 1100) tower.step(r);
      log.push([r.tick, tower.DROP]);
      drive(h, v, [[ps[0], log]], 5_000);
      expect(h.view().state).toBe('playing');
      drive(h, v, [[ps[0], log]], 30_000, 5_500);
      expect(h.view().state).toBe('final');
      expect(h.view().standings).toEqual([ps[0].id, ps[1].id]);
    });

    it('races to the height goal, keeps a missed player in, then ends the final at the last one standing', () => {
      const { ps, host: h } = room(['A1', 'B2', 'C3', 'D4'], [towerRound, towerRound]);
      h.send({ t: 'start' });
      const v = h.view();
      expect(v.total).toBe(tower.goalFor('medium', 90));
      drive(h, v, [[ps[0], playUntil(v, 90_000)], [ps[1], playUntil(v, 6_000)], [ps[2], playUntil(v, 2_500)]], 95_000);
      const r = h.view();
      expect(r.state).toBe('result');
      const pl = (i: number) => r.players.find((p) => p.id === ps[i].id)!;
      expect(pl(0).finishedMs).toBeLessThan(40_000);
      expect(pl(1).deadMs).toBeNull();
      expect(pl(1).done).toBeGreaterThan(pl(2).done);
      expect(r.ranking).toEqual(ps.map((p) => p.id));
      expect(r.eliminated).toEqual([ps[3].id]);

      while (h.view().state !== 'playing') vi.advanceTimersByTime(500);
      const f = h.view();
      expect(f.total).toBe(0);
      drive(h, f, [[ps[0], playUntil(f, 90_000)], [ps[1], playUntil(f, 5_000)]], 60_000);
      expect(h.view().state).toBe('final');
      expect(h.view().standings).toEqual([ps[0].id, ps[1].id, ps[2].id, ps[3].id]);
    });
  });

  describe('Sunset Drift rounds (lap race, shared event log)', () => {
    const driftRound: RoundSpec = { game: 'drift', diff: 'hard', limitSec: 150 };
    // A seed whose autopilot fires its first missile early (tick 362), on the coast map.
    beforeEach(() => void vi.mocked(randomInt).mockReturnValue(466_662 as never));
    const drive = (h: { view(): RoomView }, v: RoomView, players: [ReturnType<typeof room>['ps'][number], Move[]][], toMs: number, fromMs = 500) => {
      for (let ms = fromMs; ms <= toMs; ms += 500) {
        at(v, ms);
        if (h.view().state !== 'playing' || h.view().round !== v.round) return;
        for (const [p, log] of players) p.send({ t: 'progress', moves: log.filter(([t]) => t * TICK_MS <= ms), tick: Math.floor(ms / TICK_MS) });
      }
    };
    const eventsOf = (p: { sent: ServerMsg[] }) => [...p.sent].reverse().find((m) => m.t === 'events') as { events: number[][] } | undefined;
    /** Autopilot keys of a racer that never uses its items, so a replay of the log takes the same line. */
    const plain = (r: drift.Run, until: number, skill = 1) => {
      const log: Move[] = [];
      while (!drift.runOver(r) && r.tick < until) {
        const k = drift.autopilot(r, skill);
        if (k !== r.keys) {
          log.push([r.tick, k]);
          drift.applyInput(r, k);
        }
        drift.step(r);
      }
      return log;
    };
    const hits = (p: { sent: ServerMsg[] }) => (eventsOf(p)?.events ?? []).filter((e) => e[1] === drift.EV_HIT);
    const msAfter = (tick: number) => Math.ceil(((tick + 2) * TICK_MS) / 500) * 500;
    /** Autopilot log of a racer nobody hits, up to the first missile it fires. */
    const firstMissile = (v: RoomView) => {
      const r = drift.createRun('hard', v.seed!, v.total, 0, []);
      const log = drift.autoplay(r, 7000);
      const use = r.used.find((u) => u.item === drift.MISSILE)!;
      return { log, use };
    };

    it("starts on the host's map: the seed steps on to one that draws space, the coast keeps its seed", () => {
      const coast = room(['A1', 'B2'], [driftRound]);
      coast.host.send({ t: 'start' });
      expect(coast.host.view().seed).toBe(566_662);
      expect(isSpace('hard', 566_662)).toBe(false);
      const space = room(['A1', 'B2'], [{ ...driftRound, map: 'space' }]);
      expect(space.host.view().rounds[0].map).toBe('space');
      space.host.send({ t: 'start' });
      const seed = space.host.view().seed!;
      expect(seed).toBeGreaterThan(566_662);
      expect(isSpace('hard', seed)).toBe(true);
      expect(isSpace('hard', seed - 1)).toBe(false);
    });

    it('judges a lap race: the autopilot finishes, a slower racer is ranked by laps, an idle one is out', () => {
      const { ps, host: h } = room(['A1', 'B2', 'C3', 'D4'], [driftRound, driftRound]);
      h.send({ t: 'start' });
      const v = h.view();
      expect(v.total).toBe(drift.goalFor('hard', v.seed!, 150));
      // Karts are dealt in a seeded order: everyone gets one, not by join order.
      expect([...v.roster!].sort()).toEqual(ps.map((p) => p.id).sort());
      const a = plain(drift.createRun('hard', v.seed!, v.total, 0, []), 9000);
      const b = plain(drift.createRun('hard', v.seed!, v.total, 1, []), Math.floor(40_000 / TICK_MS), 0.3);
      const c = plain(drift.createRun('hard', v.seed!, v.total, 2, []), Math.floor(8_000 / TICK_MS), 0.3);
      drive(h, v, [[ps[0], a], [ps[1], b], [ps[2], c]], 152_000);
      while (h.view().state === 'playing') vi.advanceTimersByTime(500);
      const r = h.view();
      const pl = (i: number) => r.players.find((p) => p.id === ps[i].id)!;
      expect(pl(0).finishedMs).not.toBeNull();
      expect(pl(1).done).toBeGreaterThan(pl(2).done);
      expect(pl(2).done).toBeGreaterThan(0);
      expect(r.ranking).toEqual(ps.map((p) => p.id));
      expect(r.eliminated).toEqual([ps[3].id]);
    });

    it('a missile becomes a hit on the racer ahead 60 ticks later, sent to everyone with the inputs', () => {
      const { ps, host: h } = room(['A1', 'B2'], [driftRound]);
      h.send({ t: 'start' });
      const v = h.view();
      const { log, use } = firstMissile(v);
      const end = msAfter(use.tick);
      drive(h, v, [[ps[0], log]], end);
      expect(hits(ps[1])).toEqual([[use.tick + drift.MISSILE_TICKS, drift.EV_HIT, 0, 1, 0, 0]]);
      expect(eventsOf(ps[0])!.events).toEqual(eventsOf(ps[1])!.events);
      const ghost = ps[1].sent.filter((m) => m.t === 'ghost') as { slot: number; from: number; moves: Move[] }[];
      expect(ghost.every((g) => g.slot === 0)).toBe(true);
      expect(ghost.flatMap((g) => g.moves)).toEqual(log.filter(([t]) => t * TICK_MS <= end));
    });

    it('a swap is warned at once and both places come from the server before it lands', () => {
      const { ps, host: h } = room(['A1', 'B2'], [driftRound]);
      h.send({ t: 'start' });
      const v = h.view();
      // A trails, braking now and then, using its other items, until it holds a swap; then it fires it.
      const ra = drift.createRun('hard', v.seed!, v.total, 0, []);
      const a: Move[] = [];
      while (!(ra.item === drift.SWAP && ra.tick - ra.itemAt > 60) && ra.tick < 8000) {
        const k = drift.autopilot(ra) | (ra.tick % 3 ? 0 : drift.BRAKE);
        if (k !== ra.keys) {
          a.push([ra.tick, k]);
          drift.applyInput(ra, k);
        }
        if (ra.item !== drift.SWAP && drift.wantsItem(ra)) {
          a.push([ra.tick, drift.USE]);
          drift.applyInput(ra, drift.USE);
        }
        drift.step(ra);
      }
      expect(ra.item).toBe(drift.SWAP);
      const U = ra.tick;
      a.push([U, drift.USE]);
      const T = U + drift.PORT_TICKS;
      // B drives ahead, through the hits of A's missiles as the server will log them.
      const hitsOnB = ra.used.map((u) => drift.eventFor(u, 0, 0, [{ slot: 1, standing: 1 }])).filter((e) => e !== null).sort((x, y) => x[0] - y[0]);
      const b = plain(drift.createRun('hard', v.seed!, v.total, 1, hitsOnB), 9000);
      drive(h, v, [[ps[0], a], [ps[1], b]], msAfter(U));
      expect(eventsOf(ps[1])!.events).toContainEqual([T, drift.EV_SWAP, 0, 1, 0, 0]);
      drive(h, v, [[ps[0], a], [ps[1], b]], msAfter(T), msAfter(U) + 500);
      const places = eventsOf(ps[1])!.events.filter((e) => e[1] === drift.EV_PLACE);
      expect(places.map((e) => [e[0], e[2]])).toEqual([[T, 0], [T, 1]]);
    });

    it('a USE without an item makes no event', () => {
      const { ps, host: h } = room(['A1', 'B2'], [driftRound]);
      h.send({ t: 'start' });
      const v = h.view();
      drive(h, v, [[ps[0], [[5, drift.USE], [10, drift.USE]]]], 3_000);
      expect(eventsOf(ps[1])).toBeUndefined();
    });

    it('a late missile still lands on its target as the judge and the target page see it', () => {
      const { ps, host: h } = room(['A1', 'B2'], [{ ...driftRound, limitSec: 40, goal: 9 }]);
      h.send({ t: 'start' });
      const v = h.view();
      const { log } = firstMissile(v);
      const b = plain(drift.createRun('hard', v.seed!, 9, 1, []), Math.floor(40_000 / TICK_MS), 0.5);
      // A's inputs reach the server 1 s late (batched every 0.5 s, still after the judge), B's on time: B's runs are already past some hits.
      for (let ms = 500; ms <= 40_000; ms += 500) {
        at(v, ms);
        ps[0].send({ t: 'progress', moves: log.filter(([t]) => t * TICK_MS <= ms - 1000), tick: Math.floor((ms - 1000) / TICK_MS) });
        ps[1].send({ t: 'progress', moves: b.filter(([t]) => t * TICK_MS <= ms), tick: Math.floor(ms / TICK_MS) });
      }
      expect(hits(ps[1]).length).toBeGreaterThan(0);
      while (h.view().state === 'playing') vi.advanceTimersByTime(500);
      const expected = drift.createRun('hard', v.seed!, 9, 1, eventsOf(ps[1])!.events);
      drift.advance(expected, b, 0, Math.floor(40_000 / TICK_MS));
      expect(expected.hitAt).toBeGreaterThan(0);
      expect(h.view().players.find((p) => p.id === ps[1].id)!.done).toBe(drift.progress(expected));
    });

    it('a reconnecting racer gets every input and the event log from the start', () => {
      const { ps, host: h, connect, code } = room(['A1', 'B2'], [driftRound]);
      h.send({ t: 'start' });
      const v = h.view();
      const { log, use } = firstMissile(v);
      const end = msAfter(use.tick);
      drive(h, v, [[ps[0], log]], end);
      ps[1].close();
      const again = connect('B2');
      again.send({ t: 'join', playerId: ps[1].id, secret: ps[1].secret, name: 'B2', code });
      at(v, end + 500);
      const ghost = again.sent.filter((m) => m.t === 'ghost') as { from: number; moves: Move[] }[];
      expect(ghost[0].from).toBe(0);
      expect(ghost.flatMap((g) => g.moves)).toEqual(log.filter(([t]) => t * TICK_MS <= end));
      expect(eventsOf(again)!.events).toEqual(eventsOf(ps[0])!.events);
      expect(hits(again)).toHaveLength(1);
    });
  });

  describe('Block Drop rounds (race to the points goal, one life)', () => {
    const stackRound = (limitSec = 90): RoundSpec => ({ game: 'stack', diff: 'hard', limitSec, goal: 40 });
    /** Autopilot inputs for this round's seed until `untilMs`, then nothing (the stack tops out on its own). */
    const playUntil = (v: RoomView, untilMs: number) => stack.autoplay(stack.createRun('hard', v.seed!, v.total), Math.floor(untilMs / TICK_MS));
    const drive = (h: { view(): RoomView }, v: RoomView, players: [ReturnType<typeof room>['ps'][number], Move[]][], toMs: number, fromMs = 500) => {
      for (let ms = fromMs; ms <= toMs; ms += 500) {
        at(v, ms);
        if (h.view().state !== 'playing') return;
        for (const [p, log] of players) p.send({ t: 'progress', moves: log.filter(([t]) => t * TICK_MS <= ms) });
      }
    };

    it('ranks finishers by time, then the topped out with the first to top out last', () => {
      // Seed 100003: the autopilot reaches 40 points at ~27 s; stopping at 6 s tops out at ~22 s, never playing at ~19 s.
      vi.mocked(randomInt).mockReturnValue(3 as never);
      const { ps, host: h } = room(['A1', 'B2', 'C3', 'D4', 'E5'], [stackRound(), stackRound(), stackRound()]);
      h.send({ t: 'start' });
      const v = h.view();
      expect(v.seed).toBe(100_003);
      expect(v.total).toBe(40);
      const full = playUntil(v, 90_000);
      const spam: Move[] = Array.from({ length: 60 }, (_, t) => [t, stack.HARD]);
      drive(h, v, [[ps[0], full], [ps[1], full], [ps[2], playUntil(v, 6_000)], [ps[4], spam]], 40_000);
      const r = h.view();
      expect(r.state).toBe('result');
      const pl = (i: number) => r.players.find((p) => p.id === ps[i].id)!;
      expect(pl(0).finishedMs).toBeLessThan(30_000);
      expect(pl(2).deadMs).toBeGreaterThan(pl(3).deadMs!);
      expect(pl(3).deadMs).toBeGreaterThan(pl(4).deadMs!);
      expect(r.ranking.slice(2)).toEqual([ps[2].id, ps[3].id, ps[4].id]);
      // Three missed the goal, but the final keeps three: the two who topped out first go.
      expect(r.eliminated).toEqual([ps[3].id, ps[4].id]);
    });

    it('the final is a goal race too, closed once everyone has finished or topped out', () => {
      vi.mocked(randomInt).mockReturnValue(3 as never);
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [stackRound(300)]);
      h.send({ t: 'start' });
      const v = h.view();
      expect(v.total).toBe(40);
      drive(h, v, [[ps[0], playUntil(v, 300_000)], [ps[1], playUntil(v, 6_000)]], 40_000);
      const f = h.view();
      expect(f.state).toBe('final');
      expect(f.standings).toEqual([ps[0].id, ps[1].id, ps[2].id]);
    });

    it('relays a player\'s inputs to someone who topped out and watches them, but not to a racer', () => {
      vi.mocked(randomInt).mockReturnValue(3 as never);
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [stackRound(300), stackRound(300)]);
      h.send({ t: 'start' });
      const v = h.view();
      const full = playUntil(v, 300_000);
      const spam: Move[] = Array.from({ length: 60 }, (_, t) => [t, stack.HARD]);
      const feeds = (p: (typeof ps)[number]) => p.sent.filter((m): m is Extract<ServerMsg, { t: 'feed' }> => m.t === 'feed');
      drive(h, v, [[ps[0], full], [ps[2], spam]], 1_000);
      ps[1].send({ t: 'watch', id: ps[0].id });
      ps[2].send({ t: 'watch', id: ps[0].id });
      drive(h, v, [[ps[0], full]], 4_000, 1_500);
      expect(h.view().players.find((p) => p.id === ps[2].id)!.deadMs).not.toBeNull();
      ps[2].send({ t: 'watch', id: ps[0].id });
      drive(h, v, [[ps[0], full]], 10_000, 4_500);
      expect(feeds(ps[1])).toEqual([]);
      const got = feeds(ps[2]);
      expect(got.length).toBeGreaterThan(10);
      const moves = got.reduce<Move[]>((all, f) => [...all.slice(0, f.from), ...f.moves], []);
      expect(moves.length).toBeGreaterThan(0);
      expect(moves).toEqual(full.slice(0, moves.length));
      expect(got.at(-1)!.tick).toBeGreaterThan(got[0].tick);
    });

    it('feeds a spectator at once up to the tick the player reports, never back and never far ahead', () => {
      vi.mocked(randomInt).mockReturnValue(3 as never);
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [stackRound(300), stackRound(300)]);
      h.send({ t: 'start' });
      const v = h.view();
      const full = playUntil(v, 300_000);
      const spam: Move[] = Array.from({ length: 60 }, (_, t) => [t, stack.HARD]);
      drive(h, v, [[ps[2], spam]], 4_000);
      ps[2].send({ t: 'watch', id: ps[0].id });
      const last = () => ps[2].sent.filter((m): m is Extract<ServerMsg, { t: 'feed' }> => m.t === 'feed').at(-1)!;
      const log = (ms: number) => full.filter(([t]) => t * TICK_MS < ms);
      ps[0].send({ t: 'progress', moves: log(3_000), tick: 230 });
      expect(last().tick).toBe(230);
      expect(last().moves.length).toBe(log(3_000).length);
      ps[0].send({ t: 'progress', moves: log(3_000), tick: 200 });
      expect(last().tick).toBe(230);
      // The page's clock may run a little ahead of the server's, not far.
      ps[0].send({ t: 'progress', moves: log(3_000), tick: 9_999 });
      expect(last().tick).toBeLessThanOrEqual(Math.floor((Date.now() - v.startAt!) / TICK_MS) + 30);
      const before = last().tick;
      ps[0].send({ t: 'progress', moves: [...log(3_000), [0, 99]], tick: before + 500 });
      expect(last().tick).toBe(before);
    });

    it('relays pointer samples only to the racer\'s spectators, well-formed and at most 20 a second', () => {
      vi.mocked(randomInt).mockReturnValue(3 as never);
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [stackRound(300), stackRound(300)]);
      h.send({ t: 'start' });
      const v = h.view();
      const spam: Move[] = Array.from({ length: 60 }, (_, t) => [t, stack.HARD]);
      drive(h, v, [[ps[2], spam]], 4_000);
      ps[2].send({ t: 'watch', id: ps[0].id });
      const ptrs = (p: (typeof ps)[number]) => p.sent.filter((m) => m.t === 'pointer');
      ps[0].send({ t: 'pointer', p: [0.5, 1.5, -1, 120] });
      ps[0].send({ t: 'pointer', p: 'x' });
      ps[0].send({ t: 'pointer', p: [1, 2, 3, 4, 5] });
      ps[2].send({ t: 'pointer', p: [1] });
      expect(ptrs(ps[2])).toEqual([{ t: 'pointer', id: ps[0].id, p: [0.5, 1.5, -1, 120] }]);
      expect(ptrs(ps[1])).toEqual([]);
      for (let i = 0; i < 40; i++) ps[0].send({ t: 'pointer', p: [i] });
      expect(ptrs(ps[2]).length).toBe(20);
    });
  });

  describe('fight rounds (Neon Bumpers)', () => {
    const sumo = (limitSec = 60): RoundSpec => ({ game: 'sumo', diff: 'easy', limitSec });
    type P = ReturnType<typeof room>['ps'][number];
    const states = (sent: ServerMsg[]) => sent.filter((m): m is { t: 'state'; s: Snap } => m.t === 'state');
    const snap = (p: P) => states(p.sent).at(-1)!.s;
    const blob = (s: Snap, v: RoomView, p: P) => {
      const i = v.roster!.indexOf(p.id);
      return { x: s.b[i * 4] / 10, y: s.b[i * 4 + 1] / 10, dead: (s.b[i * 4 + 3] & 1) === 1 };
    };
    const dirOf = (x: number, y: number) => ((Math.round(Math.atan2(y, x) / (Math.PI / 8)) % 16) + 16) % 16;
    const steer = (v: RoomView, p: P, inward: boolean) => {
      const s = snap(p);
      const b = blob(s, v, p);
      let dir = inward ? dirOf(-b.x, -b.y) : dirOf(b.x, b.y);
      for (let j = 0; inward && j < s.k.length; j += 6) {
        const [bx, by] = [s.k[j + 1] / 10, s.k[j + 2] / 10];
        if (Math.hypot(b.x - bx, b.y - by) < BLAST_R + 8) dir = dirOf(b.x - bx, b.y - by);
      }
      p.send({ t: 'input', dir, dash: 0 });
    };
    const dist = (b: { x: number; y: number }) => Math.hypot(b.x, b.y);
    const started = (names: string[], rounds: RoundSpec[], finalists?: number) => {
      const r = room(names, rounds);
      if (finalists) r.host.send({ t: 'setFinalists', n: finalists });
      r.host.send({ t: 'start' });
      const v = r.host.view();
      at(v, 100);
      return { ...r, v: r.host.view() };
    };

    it('counts down 10 s and sends the roster', () => {
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [sumo()]);
      h.send({ t: 'start' });
      const v = h.view();
      expect(v.state).toBe('countdown');
      expect(v.startAt! - Date.now()).toBe(LIMITS.survivalCountdownMs);
      expect([...v.roster!].sort()).toEqual(ps.map((p) => p.id).sort());
    });

    it('streams state at 15 Hz to everyone in the room, eliminated players too', () => {
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [easy('liquid'), sumo(), sumo()]);
      h.send({ t: 'setFinalists', n: 2 });
      h.send({ t: 'start' });
      const v = h.view();
      const moves = solution(v);
      at(v, 30_000);
      ps[0].send({ t: 'finish', moves });
      ps[1].send({ t: 'finish', moves });
      toEnd(v);
      expect(h.view().eliminated).toEqual([ps[2].id]);
      vi.advanceTimersByTime(LIMITS.resultMs);
      const s = h.view();
      expect(s.rounds[s.round].game).toBe('sumo');
      at(s, 0);
      const before = ps.map((p) => states(p.sent).length);
      at(s, 1000);
      ps.forEach((p, i) => expect(states(p.sent).length - before[i]).toBeGreaterThanOrEqual(14));
      ps.forEach((p, i) => expect(states(p.sent).length - before[i]).toBeLessThanOrEqual(16));
    });

    it("an input steers that player's blob", () => {
      const { ps, v } = started(['A1', 'B2', 'C3'], [sumo()]);
      const d0 = dist(blob(snap(ps[0]), v, ps[0]));
      steer(v, ps[0], true);
      at(v, 600);
      expect(dist(blob(snap(ps[0]), v, ps[0]))).toBeLessThan(d0 - 10);
      expect(dist(blob(snap(ps[0]), v, ps[1]))).toBeCloseTo(d0, 0);
    });

    it('ignores bad inputs and floods', () => {
      const { ps, v } = started(['A1', 'B2', 'C3'], [sumo()]);
      const start = snap(ps[0]);
      for (const bad of [{ dir: 99, dash: 0 }, { dir: 'a', dash: 0 }, { dir: 0, dash: 5 }, { dir: 1.5, dash: 0 }]) ps[0].send({ t: 'input', ...bad });
      for (let i = 0; i < 40; i++) ps[1].send({ t: 'input', dir: -1, dash: 0 });
      steer(v, ps[1], true);
      at(v, 600);
      expect(blob(snap(ps[0]), v, ps[0])).toEqual(blob(start, v, ps[0]));
      expect(blob(snap(ps[0]), v, ps[1])).toEqual(blob(start, v, ps[1]));
      at(v, 1200);
      steer(v, ps[1], true);
      at(v, 1800);
      expect(dist(blob(snap(ps[0]), v, ps[1]))).toBeLessThan(dist(blob(start, v, ps[1])) - 10);
    });

    it('a fall sets deadMs and the ranking updates', () => {
      const { ps, host: h, v } = started(['A1', 'B2', 'C3'], [sumo()]);
      steer(v, ps[1], false);
      at(v, 3000);
      const r = h.view();
      expect(r.state).toBe('playing');
      const b = r.players.find((p) => p.id === ps[1].id)!;
      expect(b.deadMs).toBeGreaterThan(300);
      expect(b.deadMs).toBeLessThan(3000);
      expect(r.ranking.at(-1)).toBe(ps[1].id);
      expect(blob(snap(ps[0]), v, ps[1]).dead).toBe(true);
    });

    it('closes at one left and eliminates only the quota', () => {
      const { ps, host: h, v } = started(['A1', 'B2', 'C3', 'D4', 'E5'], [sumo(), easy('liquid')]);
      for (const p of ps.slice(1)) steer(v, p, false);
      at(v, 4000);
      const r = h.view();
      expect(r.state).toBe('result');
      expect(r.ranking[0]).toBe(ps[0].id);
      expect(r.eliminated).toHaveLength(2);
    });

    it('shows the last fall in a playing view before the result, so the frame linger has a current ranking', () => {
      const { ps, host: h, v } = started(['A1', 'B2', 'C3'], [sumo(), easy('liquid')]);
      for (const p of ps.slice(1)) steer(v, p, false);
      at(v, 4000);
      expect(h.view().state).toBe('result');
      const views = ps[0].sent.filter((m): m is { t: 'room'; room: RoomView } => m.t === 'room').map((m) => m.room);
      const last = views[views.findIndex((r) => r.state === 'result') - 1];
      expect(last.state).toBe('playing');
      expect(last.players.filter((p) => p.deadMs !== null)).toHaveLength(2);
    });

    it('closes once when everyone falls at once', () => {
      const { ps, host: h, v } = started(['A1', 'B2', 'C3'], [sumo(), sumo()], 2);
      for (const p of ps) steer(v, p, false);
      at(v, 4000);
      const r = h.view();
      expect(r.state).toBe('result');
      expect(r.round).toBe(0);
      expect(r.ranking).toHaveLength(3);
      expect(r.eliminated).toHaveLength(1);
      expect(r.players.every((p) => p.deadMs !== null)).toBe(true);
    });

    it('at the limit, ranks survivors above the fallen', () => {
      // A seed whose bombs miss both huddlers: on a shrunk floor a blast near the centre throws everyone off.
      vi.mocked(randomInt).mockReturnValue(66_376 as never);
      const { ps, host: h, v } = started(['A1', 'B2', 'C3'], [sumo(30), sumo(30)], 2);
      for (let ms = 500; ms <= 29_000; ms += 500) {
        steer(v, ps[0], true);
        steer(v, ps[1], true);
        at(v, ms);
      }
      expect(h.view().state).toBe('playing');
      at(v, 30_000);
      const r = h.view();
      expect(r.state).toBe('result');
      expect(r.ranking.at(-1)).toBe(ps[2].id);
      expect(r.eliminated).toEqual([ps[2].id]);
    });

    it('reconnect keeps the blob', () => {
      const { ps, v, hub, code } = started(['A1', 'B2', 'C3'], [sumo()]);
      ps[1].close();
      const s = fakeSocket();
      hub.handle(s.ws as never);
      s.handlers.message!(JSON.stringify({ t: 'join', playerId: ps[1].id, secret: ps[1].secret, name: ps[1].name, code }));
      at(v, 400);
      const b = blob(states(s.sent).at(-1)!.s, v, ps[1]);
      s.handlers.message!(JSON.stringify({ t: 'input', dir: dirOf(-b.x, -b.y), dash: 0 }));
      at(v, 1000);
      expect(dist(blob(states(s.sent).at(-1)!.s, v, ps[1]))).toBeLessThan(dist(b) - 10);
    });

    it('keeps the match on wall-clock time when the timer fires late', () => {
      const { ps, v } = started(['A1', 'B2', 'C3'], [sumo()]);
      const t0 = snap(ps[0]).tick;
      // A coarse OS timer: a whole second passes but the interval fires only once.
      vi.setSystemTime(Date.now() + 1000);
      vi.advanceTimersByTime(40);
      expect(snap(ps[0]).tick - t0).toBeGreaterThanOrEqual(29);
      at(v, 10_000);
      expect(snap(ps[0]).tick).toBeGreaterThanOrEqual(299);
    });

    it('closing the room stops the match', () => {
      const { ps, host: h, v } = started(['A1', 'B2', 'C3'], [sumo()]);
      h.send({ t: 'leave' });
      const n = states(ps[1].sent).length;
      at(v, 5000);
      expect(states(ps[1].sent).length).toBe(n);
    });
  });

  describe('timed rounds (Rat Smash)', () => {
    const whack = (limitSec = 60): RoundSpec => ({ game: 'whack', diff: 'easy', limitSec });
    /** Autopilot taps for this round's seed, reacting `react` ticks after each rat pops. */
    const taps = (v: RoomView, react: number) =>
      whackAutoplay(createWhack('easy', v.seed!, v.total), Math.round((v.endAt! - v.startAt!) / TICK_MS), react);
    const drive = (h: { view: () => RoomView }, v: RoomView, players: [ReturnType<typeof room>['ps'][number], Move[]][], toMs: number) => {
      for (let ms = 500; ms <= toMs; ms += 500) {
        at(v, ms);
        if (h.view().state !== 'playing') return;
        for (const [p, log] of players) p.send({ t: 'progress', moves: log.filter(([t]) => t * TICK_MS <= ms) });
      }
    };

    it('counts down 10 s and sets the goal from the seed, also in the final', () => {
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [whack(), whack()]);
      h.send({ t: 'start' });
      let v = h.view();
      expect(v.startAt! - Date.now()).toBe(10_000);
      expect(v.total).toBe(goalFor('easy', v.seed!, 60));
      drive(h, v, [[ps[0], taps(v, 15)], [ps[1], taps(v, 20)]], 62_000);
      vi.advanceTimersByTime(10_000);
      v = h.view();
      expect(v.round).toBe(1);
      expect(v.total).toBe(goalFor('easy', v.seed!, 60));
      expect(v.total).toBeGreaterThan(0);
    });

    it('uses the goal the host set instead of the computed one', () => {
      const { ps, host: h } = room(['A1', 'B2'], [{ ...whack(), goal: 7 }]);
      h.send({ t: 'start' });
      const v = h.view();
      expect(v.total).toBe(7);
      drive(h, v, [[ps[0], taps(v, 15)]], 62_000);
      const a1 = h.view().players.find((p) => p.id === ps[0].id)!;
      expect(a1.finishedMs).not.toBeNull();
      expect(a1.done).toBe(7);
    });

    it('finishes players who reach the goal and eliminates the one who timed out', () => {
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [whack(), whack()]);
      h.send({ t: 'setFinalists', n: 2 }); // default top 3 would keep all three
      h.send({ t: 'start' });
      const v = h.view();
      // B2 reacts a little slower, so it reaches the goal after A1. drive stops when the round closes.
      drive(h, v, [[ps[0], taps(v, 12)], [ps[1], taps(v, 14)]], 62_000);
      const r = h.view();
      expect(r.state).toBe('result');
      const pl = (i: number) => r.players.find((p) => p.id === ps[i].id)!;
      expect(pl(0).finishedMs).not.toBeNull();
      expect(pl(1).finishedMs).not.toBeNull();
      expect(pl(0).finishedMs!).toBeLessThanOrEqual(pl(1).finishedMs!);
      expect(pl(2).finishedMs).toBeNull();
      expect(r.eliminated).toEqual([ps[2].id]);
    });

    it('runs the final as a goal race', () => {
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [whack()]);
      h.send({ t: 'start' });
      const v = h.view();
      expect(v.total).toBeGreaterThan(0);
      drive(h, v, [[ps[0], taps(v, 12)], [ps[1], taps(v, 30)]], 62_000);
      at(v, 62_000);
      const f = h.view();
      expect(f.state).toBe('final');
      expect(f.standings).toEqual([ps[0].id, ps[1].id, ps[2].id]);
    });

    it('keeps taking taps after a lag spike delivered late taps in more than one message', () => {
      const { ps, host: h } = room(['A1', 'B2'], [whack()]);
      h.send({ t: 'start' });
      const v = h.view();
      const log = taps(v, 15);
      const a1 = () => h.view().players.find((p) => p.id === ps[0].id)!;
      at(v, 20_000);
      ps[0].send({ t: 'progress', moves: log.filter(([t]) => t * TICK_MS <= 10_000) });
      at(v, 20_500);
      ps[0].send({ t: 'progress', moves: log.filter(([t]) => t * TICK_MS <= 20_500) });
      at(v, 23_000);
      const afterLag = a1().done;
      for (let ms = 23_500; ms <= 62_000 && h.view().state === 'playing'; ms += 500) {
        at(v, ms);
        ps[0].send({ t: 'progress', moves: log.filter(([t]) => t * TICK_MS <= ms) });
      }
      expect(a1().done).toBeGreaterThan(afterLag + 5);
    });

    it('ignores taps on holes past the board and out-of-order ticks', () => {
      const { ps, host: h } = room(['A1', 'B2', 'C3'], [whack()]);
      h.send({ t: 'start' });
      const v = h.view();
      const s = createWhack('easy', v.seed!, v.total);
      popsAt(s, 600);
      const rat = s.pops.find((p) => p.kind === RAT)!;
      at(v, 1_000);
      // Easy has one pop at a time, so the neighbouring hole is empty: the first tap misses at 0 points.
      // B2's second tap goes back in time; C3 makes the same hit in order, which counts.
      const holes = holeCount('easy');
      const miss: Move = [rat.up + 1, (rat.hole + 1) % holes];
      ps[0].send({ t: 'progress', moves: [[rat.up + 1, holes]] });
      ps[1].send({ t: 'progress', moves: [miss, [rat.up, rat.hole]] });
      ps[2].send({ t: 'progress', moves: [miss, [rat.up + 2, rat.hole]] });
      at(v, 8_000);
      const r = h.view();
      expect(r.state).toBe('playing');
      expect(r.players.map((p) => p.done)).toEqual([0, 0, 1]);
    });
  });

  it('ranks by progress when nobody finishes and only applies the quota', () => {
    const { ps, host } = room(['Ann', 'Bob', 'Cat'], [easy('liquid'), easy('liquid')]);
    host.send({ t: 'setFinalists', n: 2 }); // default top 3 would keep all three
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
    toEnd(v); // Dan times out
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

  it('closes the room for everyone when the host leaves, even mid-tournament', () => {
    const { ps, host, code, connect, hub } = room(['Ann', 'Bob', 'Cat'], [easy('liquid'), easy('nut')]);
    host.send({ t: 'start' });
    expect(hub.hasRoom(code)).toBe(true);
    host.send({ t: 'leave' });
    // An invite link to it now says so before anyone types a name.
    expect(hub.hasRoom(code)).toBe(false);
    for (const p of ps.slice(1)) expect(p.sent[p.sent.length - 1]).toEqual({ t: 'closed', key: 'err.hostLeft' });
    // The room is gone: its code no longer works and nothing fires later.
    const late = connect('Dan');
    late.send({ t: 'join', playerId: late.id, secret: late.secret, name: late.name, code });
    // 'closed', not 'error': a client reconnecting into it goes home instead of staying on a dead screen.
    expect(late.sent[late.sent.length - 1]).toEqual({ t: 'closed', key: 'err.roomGone', params: { code } });
    late.send({ t: 'join', playerId: late.id, secret: late.secret, name: 'Late', code: '' });
    expect(late.sent[late.sent.length - 1]).toEqual({ t: 'closed', key: 'err.noRoom' });
    const before = ps[1].sent.length;
    vi.advanceTimersByTime(300_000);
    expect(ps[1].sent.length).toBe(before);
  });

  it('keeps running when the host drops and hands the host role on', () => {
    const { ps, host } = room(['Ann', 'Bob', 'Cat'], [easy('liquid')]);
    host.send({ t: 'start' });
    const v = host.view();
    host.close();
    const moves = solution(v);
    at(v, 30_000);
    ps[1].send({ t: 'finish', moves });
    toEnd(v); // the full clock runs out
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
    toEnd(v); // the host never finishes and times out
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
    // A points goal is kept only for Rat Smash, as a whole number from 1 to 9999.
    host.send({ t: 'setRounds', rounds: [{ game: 'whack', diff: 'hard', limitSec: 120, goal: 200.4 }, { game: 'nut', diff: 'easy', limitSec: 60, goal: 5 }, { game: 'whack', diff: 'easy', limitSec: 60, goal: 0 }, { game: 'whack', diff: 'easy', limitSec: 60, goal: 1e6 }] });
    expect(host.view().rounds).toEqual([
      { game: 'whack', diff: 'hard', limitSec: 120, goal: 200 },
      { game: 'nut', diff: 'easy', limitSec: 60 },
      { game: 'whack', diff: 'easy', limitSec: 60 },
      { game: 'whack', diff: 'easy', limitSec: 60, goal: 9999 },
    ]);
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
    expect(eve.lastError()).toMatchObject({ key: 'err.inProgress' });
  });

  it('refuses to hand a seat to someone who only knows the public player id', () => {
    const { ps, code, connect } = room(['Ann', 'Bob'], [easy('liquid')]);
    const thief = connect('Eve');
    thief.send({ t: 'join', playerId: ps[1].id, secret: 'guess', name: 'Eve', code });
    expect(thief.lastError()).toMatchObject({ t: 'error' });
    expect(ps[0].view().players.find((p) => p.id === ps[1].id)!.name).toBe('Bob');
    expect(ps[1].view().players.find((p) => p.id === ps[1].id)!.connected).toBe(true);
  });
});

describe('jigsaw photos', () => {
  const jpeg = (n = 64) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n)]);
  const jigsaw = (image?: string): RoundSpec => ({ game: 'jigsaw', diff: 'easy', limitSec: 180, ...(image ? { image } : {}) });
  const upload = (r: ReturnType<typeof room>, who = r.host, body = jpeg()) => r.hub.addImage(r.code, who.id, who.secret, body);

  it('stores a JPEG from the host and serves it back', () => {
    const r = room(['Host', 'Bob'], [jigsaw()]);
    const res = upload(r);
    expect(res).toHaveProperty('id');
    expect(r.hub.getImage(r.code, (res as { id: string }).id)).toEqual(jpeg());
  });

  it('refuses guests, wrong secrets, non-JPEGs, big files, unknown rooms and started rooms', () => {
    const r = room(['Host', 'Bob'], [jigsaw()]);
    const status = (x: ReturnType<typeof upload>) => ('status' in x ? x.status : 201);
    expect(upload(r, r.ps[1])).toEqual({ status: 403, error: 'err.hostOnly' });
    expect(status(r.hub.addImage(r.code, r.host.id, 'secret-wrong', jpeg()))).toBe(403);
    expect(status(upload(r, r.host, Buffer.from([0x89, 0x50, 0x4e, 0x47])))).toBe(400);
    expect(status(upload(r, r.host, jpeg(LIMITS.maxImageBytes)))).toBe(413);
    expect(status(r.hub.addImage('nope', r.host.id, r.host.secret, jpeg()))).toBe(404);
    r.host.send({ t: 'start' });
    expect(status(upload(r))).toBe(403);
  });

  it('keeps a round photo only for jigsaw rounds and only if it was uploaded to this room', () => {
    const r = room(['Host', 'Bob'], [jigsaw()]);
    const { id } = upload(r) as { id: string };
    r.host.send({ t: 'setRounds', rounds: [jigsaw(id), jigsaw('made-up'), { ...easy('liquid'), image: id }] });
    const v = r.host.view().rounds;
    expect(v[0]).toEqual({ game: 'jigsaw', diff: 'medium', limitSec: 180, image: id });
    expect(v[1].image).toBeUndefined();
    expect(v[2].image).toBeUndefined();
  });

  it('stores every Sunset Drift round as hard, its one mode, with at most maxLaps laps and a known map', () => {
    const r = room(['Host', 'Bob'], [easy('liquid')]);
    r.host.send({ t: 'setRounds', rounds: [{ game: 'drift', diff: 'easy', limitSec: 150, goal: 99, map: 'space' }, { game: 'drift', diff: 'medium', limitSec: 150, goal: 2, map: 'moon' }, { game: 'nut', diff: 'easy', limitSec: 60, map: 'space' }] });
    expect(r.host.view().rounds.map((s) => [s.diff, s.goal, s.map])).toEqual([['hard', LIMITS.maxLaps, 'space'], ['hard', 2, undefined], ['easy', undefined, undefined]]);
  });

  it('evicts unused photos so a host can keep replacing them', () => {
    const r = room(['Host', 'Bob'], [jigsaw()]);
    const { id } = upload(r) as { id: string };
    r.host.send({ t: 'setRounds', rounds: [jigsaw(id)] });
    for (let i = 0; i < LIMITS.maxImages + 3; i++) expect(upload(r)).toHaveProperty('id');
    expect(r.hub.getImage(r.code, id)).toEqual(jpeg());
  });
});

describe('jigsaw photos: server-wide budget', () => {
  it('refuses uploads once all rooms together hold the budget, and frees it when a room goes', () => {
    const hub = createArena(cleanName, { imageBudget: 250, loadWaitMs: 0 });
    const s = fakeSocket();
    hub.handle(s.ws as never);
    const send = (m: object) => s.handlers.message!(JSON.stringify(m));
    const id = '00000000-0000-4000-8000-000000000999', secret = 'secret-budget-1';
    send({ t: 'create', playerId: id, secret, name: 'Host' });
    const code = (s.sent.find((m) => m.t === 'room') as { room: RoomView }).room.code;
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(96)]);
    expect(hub.addImage(code, id, secret, jpeg)).toHaveProperty('id');
    expect(hub.addImage(code, id, secret, jpeg)).toHaveProperty('id');
    expect(hub.addImage(code, id, secret, jpeg)).toEqual({ status: 503, error: 'err.noSpace' });
    s.ws.close();
    vi.advanceTimersByTime(24 * 3600_000);
    const s2 = fakeSocket();
    hub.handle(s2.ws as never);
    s2.handlers.message!(JSON.stringify({ t: 'create', playerId: id, secret, name: 'Host' }));
    const code2 = (s2.sent.find((m) => m.t === 'room') as { room: RoomView }).room.code;
    expect(hub.addImage(code2, id, secret, jpeg)).toHaveProperty('id');
  });
});

describe('discord instance', () => {
  const make = (inst: unknown) => {
    const { hub, connect } = setup();
    const create = (p: ReturnType<typeof connect>, instance = inst) =>
      p.send({ t: 'create', playerId: p.id, secret: p.secret, name: p.name, instance });
    return { hub, connect, create };
  };

  it('first create with an instance makes a room, second joins it', () => {
    const { connect, create } = make('i1');
    const a = connect('Anna'), b = connect('Binh');
    create(a);
    create(b);
    expect(b.view().code).toBe(a.view().code);
    expect(b.view().players).toHaveLength(2);
    expect(b.view().hostId).toBe(a.id);
  });

  it('different instances get different rooms', () => {
    const { hub, connect, create } = make('i1');
    const a = connect('Anna'), b = connect('Binh');
    create(a);
    create(b, 'i2');
    expect(b.view().code).not.toBe(a.view().code);
    expect(hub.roomCount()).toBe(2);
  });

  it('instance room past the lobby refuses a newcomer', () => {
    const { hub, connect, create } = make('i1');
    const a = connect('Anna'), b = connect('Binh'), c = connect('Chi');
    create(a);
    create(b);
    a.send({ t: 'start' });
    create(c);
    expect(c.lastError()).toMatchObject({ key: 'err.inProgress' });
    expect(hub.roomCount()).toBe(1);
  });

  it('host leaving frees the instance', () => {
    const { connect, create } = make('i1');
    const a = connect('Anna'), b = connect('Binh'), c = connect('Chi');
    create(a);
    create(b);
    const old = a.view().code;
    a.send({ t: 'leave' });
    create(c);
    expect(c.view().code).not.toBe(old);
    expect(c.view().hostId).toBe(c.id);
  });

  it('junk instance is a plain create', () => {
    for (const junk of [5, '', 'x'.repeat(65)]) {
      const { hub, connect, create } = make(junk);
      create(connect('Anna'));
      create(connect('Binh'));
      expect(hub.roomCount()).toBe(2);
    }
  });
});

describe('top N is decided in the last round', () => {
  for (const finalists of [3, null]) {
    it(`3 players, 3 rounds, finalists ${finalists ?? 'auto'}: two time out in round 1, the tournament goes on`, () => {
      const { ps, host } = room(['A1', 'B2', 'C3'], [easy('liquid'), easy('nut'), easy('liquid')]);
      if (finalists) host.send({ t: 'setFinalists', n: finalists });
      host.send({ t: 'start' });
      const v = host.view();
      at(v, 30_000);
      ps[0].send({ t: 'finish', moves: solution(v) });
      toEnd(v); // B2 and C3 time out
      const r = host.view();
      expect(r.state).toBe('result');
      expect(r.players.filter((p) => p.out === null).length).toBeGreaterThanOrEqual(finalists ?? 2);
    });
  }
});

describe('prizes above the player count', () => {
  for (const finalists of [3, 5]) {
    it(`2 players, ${finalists} prizes: round 2 plays out after round 1`, () => {
      const { ps, host } = room(['A1', 'B2'], [easy('liquid'), easy('nut')]);
      host.send({ t: 'setFinalists', n: finalists });
      host.send({ t: 'start' });
      const v = host.view();
      at(v, 30_000);
      ps[0].send({ t: 'finish', moves: solution(v) });
      toEnd(v); // B2 times out
      expect(host.view().state).toBe('result');
      vi.advanceTimersByTime(LIMITS.resultMs + 100);
      expect(host.view().state).toBe('countdown');
      vi.advanceTimersByTime(LIMITS.countdownMs + 2_000);
      const r = host.view();
      expect(r.state).toBe('playing');
      expect(r.players.filter((p) => p.out === null)).toHaveLength(2);
    });
  }
});

describe('bots', () => {
  const bots = (v: RoomView) => v.players.filter((p) => p.bot);
  const withBots = (rounds: RoundSpec[], n: number) => {
    const r = room(['A1'], rounds);
    for (let i = 0; i < n; i++) r.host.send({ t: 'addBot' });
    return r;
  };

  it('lets only the host add and remove bots in the lobby, up to a full room', () => {
    const { ps, host } = room(['A1', 'B2'], [easy('liquid')]);
    host.send({ t: 'addBot' });
    host.send({ t: 'addBot' });
    ps[1].send({ t: 'addBot' });
    expect(bots(host.view()).map((p) => [p.name, p.connected])).toEqual([['Bot 1', true], ['Bot 2', true]]);
    const [b1] = bots(host.view());
    ps[1].send({ t: 'removeBot', id: b1.id });
    host.send({ t: 'removeBot', id: ps[1].id });
    expect(host.view().players).toHaveLength(4);
    host.send({ t: 'removeBot', id: b1.id });
    host.send({ t: 'addBot' });
    expect(bots(host.view()).map((p) => p.name)).toEqual(['Bot 2', 'Bot 1']);
    for (let i = 0; i < 20; i++) host.send({ t: 'addBot' });
    expect(host.view().players).toHaveLength(LIMITS.maxPlayers);
    expect(host.lastError()).toMatchObject({ key: 'err.roomFull' });
  });

  it('keeps bots through start and reset, and a host alone with a bot can start', () => {
    const { host } = withBots([easy('liquid')], 1);
    host.send({ t: 'start' });
    expect(host.view().state).toBe('countdown');
    expect(bots(host.view())).toHaveLength(1);
  });

  it('solves a puzzle round move by move', () => {
    const { host } = withBots([{ game: 'liquid', diff: 'easy', limitSec: 120 }], 2);
    host.send({ t: 'start' });
    const v = host.view();
    at(v, 60_000);
    const mid = bots(host.view());
    at(v, 119_000);
    const end = bots(host.view());
    expect(end.some((p) => p.finishedMs !== null)).toBe(true);
    expect(mid.some((p) => p.done > 0 || p.finishedMs !== null)).toBe(true);
  });

  it('glues a jigsaw together', () => {
    const { host } = withBots([{ game: 'jigsaw', diff: 'medium', limitSec: 240 }], 1);
    host.send({ t: 'start' });
    at(host.view(), 239_000);
    expect(bots(host.view())[0].finishedMs).not.toBeNull();
  });

  it('plays timed rounds through the same judge: rats smashed, runner progress', () => {
    for (const game of ['whack', 'runner'] as const) {
      const { host } = withBots([{ game, diff: 'easy', limitSec: 60 }, { game, diff: 'easy', limitSec: 60 }], 1);
      host.send({ t: 'start' });
      at(host.view(), 20_000);
      const b = bots(host.view())[0];
      expect(b.done, game).toBeGreaterThan(0);
    }
  });

  it('stacks pieces and clears lines in Block Drop', () => {
    const { host } = withBots([{ game: 'stack', diff: 'easy', limitSec: 60 }, { game: 'stack', diff: 'easy', limitSec: 60 }], 1);
    host.send({ t: 'start' });
    at(host.view(), 40_000);
    const b = bots(host.view())[0];
    expect(b.score).toBeGreaterThan(0);
    expect(b.deadMs).toBeNull();
  });

  it('stacks slabs in Sky Tower', () => {
    const { host } = withBots([{ game: 'tower', diff: 'easy', limitSec: 60 }, { game: 'tower', diff: 'easy', limitSec: 60 }], 1);
    host.send({ t: 'start' });
    at(host.view(), 30_000);
    expect(bots(host.view())[0].done).toBeGreaterThan(3);
  });

  it('drives Sunset Drift laps and fires items into the shared event log', () => {
    vi.mocked(randomInt).mockReturnValue(466_662 as never);
    const { host } = withBots([{ game: 'drift', diff: 'hard', limitSec: 90 }, { game: 'drift', diff: 'hard', limitSec: 90 }], 2);
    host.send({ t: 'start' });
    at(host.view(), 60_000);
    for (const b of bots(host.view())) expect(b.done).toBeGreaterThan(0.5);
    const ev = [...host.sent].reverse().find((m) => m.t === 'events') as { events: number[][] } | undefined;
    expect(ev?.events.length).toBeGreaterThan(0);
  });

  it('hooks gold in Gold Claw, stored as one mode', () => {
    const { host } = withBots([{ game: 'hook', diff: 'hard', limitSec: 60 }, { game: 'hook', diff: 'easy', limitSec: 60 }], 1);
    expect(host.view().rounds.map((s) => s.diff)).toEqual(['medium', 'medium']);
    host.send({ t: 'start' });
    at(host.view(), 30_000);
    expect(bots(host.view())[0].score).toBeGreaterThan(0);
  });

  it('steers its blob in a fight', () => {
    const { host } = withBots([{ game: 'sumo', diff: 'easy', limitSec: 60 }], 1);
    host.send({ t: 'start' });
    const v = host.view();
    at(v, 2_000);
    const snaps = host.sent.filter((m): m is { t: 'state'; s: Snap } => m.t === 'state');
    const i = host.view().roster!.indexOf(bots(v)[0].id);
    const [first, last] = [snaps[0].s, snaps.at(-1)!.s];
    expect(Math.hypot(last.b[i * 4] - first.b[i * 4], last.b[i * 4 + 1] - first.b[i * 4 + 1])).toBeGreaterThan(50);
  });
});
