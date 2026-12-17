import type { Snap } from '../../games/sumo/core/sim.ts';
import type { ClientMsg, Params, RoomView, ServerMsg } from './protocol.ts';

/**
 * WebSocket client for arena rooms. Keeps an estimate of the server clock
 * (offset from the lowest-latency ping) so every device counts down to the same instant.
 */
export class RoomClient {
  room: RoomView | null = null;
  onRoom: (room: RoomView | null) => void = () => {};
  /** Fight rounds: the live match, without re-rendering the arena. */
  onState: (s: Snap) => void = () => {};
  onFeed: (m: Extract<ServerMsg, { t: 'feed' }>) => void = () => {};
  onPointer: (m: Extract<ServerMsg, { t: 'pointer' }>) => void = () => {};
  onGhost: (m: Extract<ServerMsg, { t: 'ghost' }>) => void = () => {};
  onEvents: (events: number[][]) => void = () => {};
  /** A dictionary key (see `tr` in games/shared/i18n.ts) and its params. */
  onError: (key: string | undefined, params?: Params) => void = () => {};

  private ws: WebSocket | null = null;
  private opening: Promise<void> | null = null;
  private offset = 0;
  private bestRtt = Infinity;
  private rejoin: { playerId: string; secret: string; name: string; code: string; avatar?: string } | null = null;
  private retry = 0;

  /** Current time on the server's clock, in ms since epoch. */
  serverNow(): number {
    return Date.now() + this.offset;
  }

  private open(): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.opening) return this.opening;
    this.opening = new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/api/ws`);
      this.ws = ws;
      ws.onopen = () => {
        this.opening = null;
        this.retry = 0;
        this.syncClock();
        resolve();
      };
      ws.onerror = () => {
        this.opening = null;
        reject(new Error('err.connect')); // a dictionary key: the page translates it
      };
      ws.onmessage = (e) => this.receive(JSON.parse(String(e.data)) as ServerMsg);
      ws.onclose = (e) => {
        this.opening = null;
        if (this.ws !== ws) return;
        this.ws = null;
        // 4000: the same player joined from another tab; rejoining would kick it back out, forever.
        if (e.code === 4000) return this.receive({ t: 'closed', key: 'err.otherTab' });
        if (this.rejoin) this.reconnect();
      };
    });
    return this.opening;
  }

  private reconnect(): void {
    const delay = Math.min(5000, 500 * 2 ** this.retry++);
    setTimeout(() => {
      if (!this.rejoin) return;
      this.open()
        .then(() => this.rejoin && this.send({ t: 'join', ...this.rejoin }))
        // A failed attempt also fires onclose, which schedules the next one.
        .catch(() => {});
    }, delay);
  }

  /** Several pings; the one with the smallest round trip gives the best offset. */
  private syncClock(): void {
    this.bestRtt = Infinity;
    for (let i = 0; i < 6; i++) setTimeout(() => this.send({ t: 'ping', c: performance.now() }), i * 150);
  }

  private receive(msg: ServerMsg): void {
    switch (msg.t) {
      case 'pong': {
        const now = performance.now();
        const rtt = now - msg.c;
        if (rtt < this.bestRtt) {
          this.bestRtt = rtt;
          this.offset = msg.s + rtt / 2 - Date.now();
        }
        break;
      }
      case 'room':
        this.room = msg.room;
        if (this.rejoin) this.rejoin.code = msg.room.code;
        this.onRoom(msg.room);
        break;
      case 'state':
        this.onState(msg.s);
        break;
      case 'feed':
        this.onFeed(msg);
        break;
      case 'pointer':
        this.onPointer(msg);
        break;
      case 'ghost':
        this.onGhost(msg);
        break;
      case 'events':
        this.onEvents(msg.events);
        break;
      case 'left':
        this.room = null;
        this.onRoom(null);
        break;
      case 'closed':
        // The host closed the room: stop rejoining it, go home and say why.
        this.rejoin = null;
        this.room = null;
        this.onRoom(null);
        this.onError(msg.key ?? (msg as { msg?: string }).msg, msg.params); // `msg`: a server older than this page
        break;
      case 'error':
        if (!this.room) this.rejoin = null; // a failed create/join must not keep retrying
        this.onError(msg.key ?? (msg as { msg?: string }).msg, msg.params); // `msg`: a server older than this page
        break;
    }
  }

  send(msg: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  async create(playerId: string, secret: string, name: string, instance?: string, avatar?: string): Promise<void> {
    await this.open();
    this.rejoin = { playerId, secret, name, code: '', avatar };
    this.send({ t: 'create', playerId, secret, name, instance, avatar });
  }

  async join(playerId: string, secret: string, name: string, code: string, avatar?: string): Promise<void> {
    await this.open();
    this.rejoin = { playerId, secret, name, code, avatar };
    this.send({ t: 'join', playerId, secret, name, code, avatar });
  }

  leave(): void {
    this.rejoin = null;
    this.send({ t: 'leave' });
    this.room = null;
    this.onRoom(null);
  }
}
