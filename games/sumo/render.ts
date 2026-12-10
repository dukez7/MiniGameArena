// Neon Bumpers drawing: starry backdrop, the shrinking floor, puff-animal blobs and their effects. Canvas 2D.
import { BLAST_R, BLOB_R, BOMB_R, FLOOR_R, PULL_R } from './core/sim.ts';

export const COLORS = ['#3de8ff', '#ff4fd8', '#ffc23d', '#7dff8a', '#a98bff', '#ff8a4f', '#4fa8ff', '#ff5d7a', '#c6ff4f', '#4fffe0', '#ffd9f4', '#ffe14f', '#b0ff9e', '#ff9ecb', '#9ee7ff', '#d4a8ff'];
const DARK = '#120d33';
const CONFETTI = ['#3de8ff', '#ff4fd8', '#ffc23d', '#7dff8a', '#a98bff', '#fff'];

/** A sonic bomb at the drawn instant: `lift` 1 → 0 while it falls, `fuse` 0 → 1 while it rests, `hot` near the end. */
export interface BombView {
  x: number;
  y: number;
  lift: number;
  fuse: number;
  hot: boolean;
  kicker: number;
  vac: boolean;
}

/** What the page knows about one blob at the drawn instant. */
export interface BlobView {
  x: number;
  y: number;
  vx: number;
  vy: number;
  dashing: boolean;
  dead: boolean;
}

interface Look {
  squash: number;
  sqAng: number;
  trail: [number, number][];
  fallAt: number;
  fx: number;
  fy: number;
  lastX: number;
  lastY: number;
}

type Effect = { t0: number; life: number; draw: (k: number) => void };
type Bit = { x: number; y: number; vx: number; vy: number; rot: number; vr: number; c: string; w: number; h: number; sway: number };

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const easeOutBounce = (t: number) => {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};

export class Stage {
  private g: CanvasRenderingContext2D;
  private sky = document.createElement('canvas');
  private twinkles: { x: number; y: number; r: number; p: number; c: string }[] = [];
  private W = 0;
  private H = 0;
  private S = 1;
  private cx = 0;
  private cy = 0;
  private looks: Look[] = [];
  private effects: Effect[] = [];
  private bits: Bit[] = [];
  private shake = 0;
  private winner = -1;
  private wonAt = 0;
  names: string[] = [];
  me = -1;
  /** Joystick origin and knob in CSS px, while a finger or the mouse steers. */
  stick: { ox: number; oy: number; x: number; y: number } | null = null;
  /** Text lines under KO pops etc. come from the page (translated). */
  label = { ko: 'KO!', fell: 'OUT!', knocked: (a: string, b: string) => `${a} › ${b}`, wins: (n: string) => n };

  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d')!;
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  reset(n: number): void {
    this.looks = Array.from({ length: n }, () => ({ squash: 0, sqAng: 0, trail: [], fallAt: 0, fx: 0, fy: 0, lastX: 0, lastY: 0 }));
    this.effects = [];
    this.bits = [];
    this.winner = -1;
  }

  private resize(): void {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.W = this.canvas.clientWidth;
    this.H = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.W * dpr);
    this.canvas.height = Math.round(this.H * dpr);
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.S = Math.min(this.W, this.H) / 2 / (FLOOR_R + 8);
    this.cx = this.W / 2;
    this.cy = this.H / 2;
    this.paintSky(dpr);
  }

  /** Dark space with star dust, painted once per size; a few stars twinkle live. */
  private paintSky(dpr: number): void {
    const { W, H } = this;
    this.sky.width = Math.max(1, Math.round(W * dpr));
    this.sky.height = Math.max(1, Math.round(H * dpr));
    const k = this.sky.getContext('2d')!;
    k.setTransform(dpr, 0, 0, dpr, 0, 0);
    const r = rng(2026);
    const bg = k.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.75);
    bg.addColorStop(0, '#0b0824');
    bg.addColorStop(1, '#030209');
    k.fillStyle = bg;
    k.fillRect(0, 0, W, H);
    for (let j = 0; j < (W * H) / 900; j++) {
      k.fillStyle = `rgba(255,255,255,${0.1 + r() * 0.45})`;
      const s = r() < 0.9 ? 1 : 1.6;
      k.fillRect(r() * W, r() * H, s, s);
    }
    this.twinkles = Array.from({ length: 45 }, () => ({ x: r() * W, y: r() * H, r: 0.8 + r() * 1.6, p: r() * 6, c: r() < 0.8 ? '#ffffff' : '#cfe9ff' }));
  }

  private P(x: number, y: number): [number, number] {
    return [this.cx + x * this.S, this.cy + y * this.S];
  }

  private add(life: number, draw: (k: number) => void): void {
    this.effects.push({ t0: performance.now(), life, draw });
  }

  private ring(x: number, y: number, col: string, from: number, to: number, life: number, width = 3): void {
    this.add(life, (k) => {
      const g = this.g;
      const [sx, sy] = this.P(x, y);
      g.globalAlpha = (1 - k) * 0.9;
      g.strokeStyle = col;
      g.lineWidth = width * (1 - k) + 0.5;
      g.beginPath();
      g.arc(sx, sy, (from + (to - from) * (1 - (1 - k) ** 2)) * this.S, 0, Math.PI * 2);
      g.stroke();
      g.globalAlpha = 1;
    });
  }

  private sparks(x: number, y: number, cols: string[], count: number, speed: number): void {
    const parts = Array.from({ length: count }, (_, i) => ({ a: Math.random() * Math.PI * 2, v: speed * (0.4 + Math.random() * 0.8), c: cols[i % cols.length], r: 1.5 + Math.random() * 2 }));
    this.add(450, (k) => {
      const g = this.g;
      const [sx, sy] = this.P(x, y);
      g.globalAlpha = 1 - k;
      for (const p of parts) {
        const d = p.v * (1 - (1 - k) ** 3);
        g.fillStyle = p.c;
        g.beginPath();
        g.arc(sx + Math.cos(p.a) * d, sy + Math.sin(p.a) * d, p.r * (1 - k * 0.6), 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
    });
  }

  private popText(x: number, y: number, big: string, small: string, col: string): void {
    this.add(1300, (k) => {
      const g = this.g;
      const [sx, sy] = this.P(x, y);
      const s = k < 0.15 ? 0.4 + (k / 0.15) * 0.8 : k < 0.25 ? 1.2 - ((k - 0.15) / 0.1) * 0.2 : 1;
      g.save();
      g.translate(sx, sy - 22 - k * 18);
      g.scale(s, s);
      g.globalAlpha = k > 0.75 ? (1 - k) / 0.25 : 1;
      g.textAlign = 'center';
      g.font = '800 30px "Be Vietnam Pro", sans-serif';
      g.shadowColor = col;
      g.shadowBlur = 20;
      g.fillStyle = col;
      g.fillText(big, 0, 0);
      g.shadowBlur = 0;
      g.font = '700 13px "Be Vietnam Pro", sans-serif';
      g.fillStyle = '#fff';
      g.fillText(small, 0, 18);
      g.restore();
    });
  }

  dash(i: number, b: BlobView): void {
    this.ring(b.x, b.y, COLORS[i % COLORS.length], BLOB_R, BLOB_R * 2.6, 300, 4);
    const a = Math.atan2(b.vy, b.vx) + Math.PI;
    this.add(260, (k) => {
      const g = this.g;
      const [sx, sy] = this.P(b.x, b.y);
      g.strokeStyle = COLORS[i % COLORS.length];
      g.lineCap = 'round';
      g.lineWidth = 2.5;
      g.globalAlpha = (1 - k) * 0.8;
      for (const o of [-0.5, 0, 0.5]) {
        const r0 = (BLOB_R + 2 + k * 10) * this.S;
        const r1 = r0 + (10 - k * 6) * this.S;
        g.beginPath();
        g.moveTo(sx + Math.cos(a + o) * r0, sy + Math.sin(a + o) * r0);
        g.lineTo(sx + Math.cos(a + o) * r1, sy + Math.sin(a + o) * r1);
        g.stroke();
      }
      g.globalAlpha = 1;
    });
  }

  hit(i: number, j: number, x: number, y: number, ang: number, strong: boolean): void {
    this.add(120, (k) => {
      const g = this.g;
      const [sx, sy] = this.P(x, y);
      g.globalAlpha = 1 - k;
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(sx, sy, (strong ? 7 : 4) * this.S * (1 + k), 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 1;
    });
    this.sparks(x, y, ['#fff', COLORS[i % COLORS.length], COLORS[j % COLORS.length]], strong ? 16 : 7, strong ? 55 : 28);
    this.ring(x, y, '#fff', 2, strong ? 16 : 9, strong ? 350 : 250, strong ? 3 : 2);
    for (const n of [i, j]) {
      const l = this.looks[n];
      if (l) [l.squash, l.sqAng] = [strong ? 1 : 0.6, ang];
    }
    if (strong) this.shake = Math.max(this.shake, 5);
  }

  fall(i: number, b: BlobView, r: number, by: number): void {
    const l = this.looks[i];
    if (l) [l.fallAt, l.fx, l.fy] = [performance.now(), b.vx, b.vy];
    const a = Math.atan2(b.y, b.x);
    const ex = Math.cos(a) * r;
    const ey = Math.sin(a) * r;
    this.ring(ex, ey, '#ff5d7a', 2, 26, 600, 5);
    this.sparks(ex, ey, ['#ff5d7a', COLORS[i % COLORS.length], '#fff'], 18, 60);
    this.shake = Math.max(this.shake, 8);
    const name = this.names[i] ?? '';
    if (by >= 0) this.popText(ex * 0.8, ey * 0.8, this.label.ko, this.label.knocked(this.names[by] ?? '', name), '#ffc23d');
    else this.popText(ex * 0.8, ey * 0.8, this.label.fell, name, '#ff5d7a');
  }

  celebrate(i: number, b: BlobView): void {
    if (this.winner >= 0) return;
    this.winner = i;
    this.wonAt = performance.now();
    const [sx, sy] = this.P(b.x, b.y);
    const piece = (x: number, y: number, vx: number, vy: number): Bit => ({ x, y, vx, vy, rot: Math.random() * 6, vr: (Math.random() - 0.5) * 0.4, c: CONFETTI[Math.floor(Math.random() * CONFETTI.length)], w: 5 + Math.random() * 5, h: 3 + Math.random() * 3, sway: Math.random() * 6 });
    for (let j = 0; j < 140; j++) this.bits.push(piece(Math.random() * this.W, -20 - Math.random() * this.H * 0.6, (Math.random() - 0.5) * 1.5, 1.5 + Math.random() * 2));
    for (let j = 0; j < 50; j++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.2;
      const sp = 5 + Math.random() * 7;
      this.bits.push(piece(sx, sy, Math.cos(a) * sp, Math.sin(a) * sp));
    }
    this.ring(b.x, b.y, '#ffc23d', BLOB_R, BLOB_R * 5, 900, 5);
    this.ring(b.x, b.y, '#fff', BLOB_R, BLOB_R * 3.5, 600, 3);
  }

  /** The blast: white flash, three shock rings, sparks, a hard shake. */
  boom(x: number, y: number): void {
    this.add(380, (k) => {
      const g = this.g;
      const [sx, sy] = this.P(x, y);
      const R = BLAST_R * this.S * (0.5 + 0.5 * k);
      const f = g.createRadialGradient(sx, sy, 0, sx, sy, R);
      f.addColorStop(0, `rgba(255,255,255,${0.95 * (1 - k)})`);
      f.addColorStop(0.3, `rgba(180,139,255,${0.6 * (1 - k)})`);
      f.addColorStop(1, 'rgba(180,139,255,0)');
      g.fillStyle = f;
      g.beginPath();
      g.arc(sx, sy, R, 0, Math.PI * 2);
      g.fill();
    });
    this.ring(x, y, '#fff', BOMB_R, BLAST_R, 520, 6);
    this.ring(x, y, '#b48bff', BOMB_R, BLAST_R * 0.8, 600, 5);
    this.ring(x, y, '#3de8ff', BOMB_R, BLAST_R * 0.58, 680, 4);
    this.sparks(x, y, ['#ffe14f', '#fff', '#b48bff'], 22, BLAST_R * this.S);
    this.shake = Math.max(this.shake, 12);
  }

  /** A bomb touching down. */
  land(x: number, y: number): void {
    this.ring(x, y, '#b48bff', BOMB_R, BOMB_R * 2.4, 320, 3);
  }

  /** A resting vacuum bomb's pull: a faint disc, rings closing in and six swirl streaks. */
  private drawPull(now: number, b: BombView): void {
    const g = this.g;
    const { S } = this;
    const [sx, sy] = this.P(b.x, b.y);
    const phase = (now / 900) % 1;
    g.fillStyle = 'rgba(61,255,200,0.06)';
    g.beginPath();
    g.arc(sx, sy, PULL_R * S, 0, Math.PI * 2);
    g.fill();
    g.setLineDash([3, 9]);
    g.strokeStyle = 'rgba(61,255,200,.55)';
    g.lineWidth = 2;
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = '#3dffc8';
    for (let k = 0; k < 3; k++) {
      const t = (phase + k / 3) % 1;
      g.globalAlpha = 0.15 + 0.5 * t;
      g.beginPath();
      g.arc(sx, sy, (PULL_R - (PULL_R - BLAST_R * 0.4) * t) * S, 0, Math.PI * 2);
      g.stroke();
    }
    g.globalAlpha = 0.5;
    g.lineWidth = 2.5;
    g.lineCap = 'round';
    for (let a = 0; a < 6; a++) {
      g.beginPath();
      for (let s = 0; s <= 1.001; s += 0.05) {
        const r = (0.25 + 0.6 * s) * PULL_R * S;
        const th = (a * Math.PI) / 3 + phase * Math.PI * 2 + s * 2.2;
        if (s === 0) g.moveTo(sx + Math.cos(th) * r, sy + Math.sin(th) * r);
        else g.lineTo(sx + Math.cos(th) * r, sy + Math.sin(th) * r);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  private drawBlast(b: BombView): void {
    const g = this.g;
    const [sx, sy] = this.P(b.x, b.y);
    const a = b.fuse < 0 ? 0.45 : 1;
    const c = b.hot ? '255,79,106' : '255,194,61';
    g.fillStyle = `rgba(${c},${0.1 * a})`;
    g.beginPath();
    g.arc(sx, sy, BLAST_R * this.S, 0, Math.PI * 2);
    g.fill();
    g.setLineDash([7, 6]);
    g.strokeStyle = `rgba(${c},${0.8 * a})`;
    g.lineWidth = 2;
    g.stroke();
    g.setLineDash([]);
  }

  /** A dark sphere with a speaker face; resting bombs get a fuse arc and sound waves, kicked ones the kicker's colour. */
  private drawBomb(now: number, b: BombView): void {
    const g = this.g;
    const { S } = this;
    const [sx, sy0] = this.P(b.x, b.y);
    const lift = b.lift * 42 * S;
    const sy = sy0 - lift;
    const pulse = b.hot ? 1 + 0.08 * Math.sin(now / 45) : 1;
    const R = BOMB_R * S * pulse;
    g.fillStyle = `rgba(0,0,0,${0.45 - b.lift * 0.3})`;
    g.beginPath();
    g.ellipse(sx, sy0 + R * 0.55, R * (1 - b.lift * 0.5), R * 0.4, 0, 0, Math.PI * 2);
    g.fill();
    const core = b.hot ? '#ff4f6a' : b.vac ? '#3dffc8' : '#b48bff';
    g.shadowColor = core;
    g.shadowBlur = b.hot ? 34 : 14;
    const body = g.createRadialGradient(sx - R * 0.35, sy - R * 0.4, R * 0.1, sx, sy, R);
    body.addColorStop(0, b.vac ? '#2a8a78' : '#5a4a9a');
    body.addColorStop(1, b.vac ? '#06231f' : '#16102e');
    g.fillStyle = body;
    g.beginPath();
    g.arc(sx, sy, R, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.strokeStyle = core;
    g.fillStyle = core;
    g.lineWidth = 2;
    if (b.vac) {
      const spin = -now / 100;
      g.beginPath();
      g.moveTo(sx, sy);
      for (let s = 0.04; s <= 1.001; s += 0.04) g.lineTo(sx + Math.cos(spin + s * 9) * R * 0.8 * s, sy + Math.sin(spin + s * 9) * R * 0.8 * s);
      g.stroke();
    } else {
      for (const k of [0.72, 0.48]) {
        g.beginPath();
        g.arc(sx, sy, R * k, 0, Math.PI * 2);
        g.stroke();
      }
      g.beginPath();
      g.arc(sx, sy, R * 0.22, 0, Math.PI * 2);
      g.fill();
    }
    g.strokeStyle = '#d9d2ff';
    g.beginPath();
    g.arc(sx, sy - R * 1.05, R * 0.3, Math.PI, 0);
    g.stroke();
    if (b.kicker >= 0) {
      g.strokeStyle = COLORS[b.kicker % COLORS.length];
      g.lineWidth = 3;
      g.beginPath();
      g.arc(sx, sy, R * 1.25, 0, Math.PI * 2);
      g.stroke();
    }
    if (b.fuse < 0) return;
    g.strokeStyle = b.hot ? '#ff4f6a' : '#ffc23d';
    g.lineWidth = 3.5;
    g.lineCap = 'round';
    g.beginPath();
    g.arc(sx, sy, R * 1.55, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * b.fuse);
    g.stroke();
    if (b.vac) return;
    const wave = (now / 400) % 1;
    g.strokeStyle = core;
    g.lineWidth = 2;
    for (const s of [0, Math.PI]) {
      for (let k = 0; k < 3; k++) {
        g.globalAlpha = Math.max(0, 0.9 - (k + wave) * 0.28);
        g.beginPath();
        g.arc(sx, sy, R * (1.6 + (k + wave) * 0.6), s - 0.5, s + 0.5);
        g.stroke();
      }
    }
    g.globalAlpha = 1;
  }

  draw(now: number, blobs: BlobView[], r: number, bombs: BombView[] = []): void {
    const g = this.g;
    const { W, H } = this;
    g.drawImage(this.sky, 0, 0, W, H);
    for (const s of this.twinkles) {
      g.globalAlpha = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(now / 700 + s.p * 3));
      g.fillStyle = s.c;
      g.beginPath();
      g.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      g.fill();
      if (s.r > 1.8) {
        g.fillRect(s.x - s.r * 3, s.y - 0.4, s.r * 6, 0.8);
        g.fillRect(s.x - 0.4, s.y - s.r * 3, 0.8, s.r * 6);
      }
    }
    g.globalAlpha = 1;
    g.save();
    if (this.shake > 0.2) {
      g.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake);
      this.shake *= 0.85;
    }
    if (this.winner >= 0 && blobs[this.winner]) {
      const f = Math.min((now - this.wonAt) / 700, 1);
      const z = 1 + 0.6 * f ** 0.5;
      const [wx, wy] = this.P(blobs[this.winner].x, blobs[this.winner].y);
      g.translate(W / 2, H / 2);
      g.scale(z, z);
      g.translate(-(W / 2 + (wx - W / 2) * f), -(H / 2 + (wy - H / 2) * f));
    }
    this.drawFloor(now, r);
    for (const b of bombs) if (b.vac && b.fuse >= 0) this.drawPull(now, b);
    for (const b of bombs) this.drawBlast(b);
    for (const b of bombs) if (b.lift === 0) this.drawBomb(now, b);
    blobs.forEach((b, i) => this.drawBlob(i, b, now));
    for (const b of bombs) if (b.lift > 0) this.drawBomb(now, b);
    for (let j = this.effects.length - 1; j >= 0; j--) {
      const e = this.effects[j];
      // `now` is the frame's rAF time, which can be earlier than the performance.now() an effect was added at.
      const t = Math.max(0, (now - e.t0) / e.life);
      if (t >= 1) this.effects.splice(j, 1);
      else e.draw(t);
    }
    if (this.winner >= 0 && blobs[this.winner]) this.drawCrown(now, blobs[this.winner]);
    g.restore();
    this.drawConfetti(now);
    if (this.stick) this.drawStick();
  }

  private drawFloor(now: number, r: number): void {
    const g = this.g;
    const { cx: x, cy: y, S } = this;
    g.setLineDash([6, 8]);
    g.strokeStyle = 'rgba(255,93,122,.3)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x, y, FLOOR_R * S, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    const R = r * S;
    const fl = g.createRadialGradient(x, y, 0, x, y, R);
    fl.addColorStop(0, '#2a1f66');
    fl.addColorStop(0.85, '#1a1446');
    fl.addColorStop(1, '#120d33');
    g.fillStyle = fl;
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.fill();
    g.save();
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.clip();
    g.strokeStyle = 'rgba(157,146,255,.12)';
    g.lineWidth = 1;
    for (let k = -10; k <= 10; k++) {
      g.beginPath();
      g.moveTo(x + k * 12 * S, y - R);
      g.lineTo(x + k * 12 * S, y + R);
      g.stroke();
      g.beginPath();
      g.moveTo(x - R, y + k * 12 * S);
      g.lineTo(x + R, y + k * 12 * S);
      g.stroke();
    }
    g.restore();
    const pulse = r < FLOOR_R - 0.5 ? 0.5 + 0.5 * Math.sin(now / 160) : 0;
    g.shadowColor = '#ff4fd8';
    g.shadowBlur = 18 + pulse * 18;
    g.strokeStyle = '#ff4fd8';
    g.lineWidth = 4 + pulse * 2;
    g.beginPath();
    g.arc(x, y, R, 0, Math.PI * 2);
    g.stroke();
    g.shadowBlur = 0;
  }

  private eyes(R: number, st: 'idle' | 'dash' | 'dead' | 'win', lx: number, ly: number): void {
    const g = this.g;
    for (const s of [-1, 1]) {
      const ox = s * R * 0.32;
      const oy = -R * 0.12;
      g.strokeStyle = DARK;
      g.lineWidth = Math.max(1.5, R * 0.1);
      if (st === 'dead') {
        const e = R * 0.14;
        g.beginPath();
        g.moveTo(ox - e, oy - e);
        g.lineTo(ox + e, oy + e);
        g.moveTo(ox + e, oy - e);
        g.lineTo(ox - e, oy + e);
        g.stroke();
      } else if (st === 'dash') {
        g.beginPath();
        g.moveTo(ox - R * 0.17, oy - s * R * 0.06);
        g.lineTo(ox + R * 0.17, oy + s * R * 0.06);
        g.stroke();
      } else if (st === 'win') {
        g.beginPath();
        g.arc(ox, oy + R * 0.07, R * 0.15, Math.PI * 1.15, Math.PI * 1.85);
        g.stroke();
      } else {
        g.fillStyle = '#fff';
        g.beginPath();
        g.ellipse(ox, oy, R * 0.2, R * 0.25, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = DARK;
        g.beginPath();
        g.arc(ox + lx, oy + ly, R * 0.11, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = '#fff';
        g.beginPath();
        g.arc(ox + lx + R * 0.04, oy + ly - R * 0.05, R * 0.035, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  /** A puff animal: ears by blob (cat, bear, bunny, fox), round body, belly, blush, nose. Drawn at the origin. */
  private puff(i: number, R: number, st: 'idle' | 'dash' | 'dead' | 'win', lx: number, ly: number, glow: number): void {
    const g = this.g;
    const col = COLORS[i % COLORS.length];
    const kind = i % 4;
    g.shadowColor = col;
    g.shadowBlur = glow;
    g.fillStyle = col;
    for (const s of [-1, 1]) {
      g.beginPath();
      if (kind === 0) {
        g.moveTo(s * R * 0.75, -R * 0.45);
        g.lineTo(s * R * 0.6, -R * 1.15);
        g.lineTo(s * R * 0.15, -R * 0.8);
      } else if (kind === 1) g.arc(s * R * 0.62, -R * 0.72, R * 0.3, 0, Math.PI * 2);
      else if (kind === 2) g.ellipse(s * R * 0.32, -R * 1.1, R * 0.17, R * 0.5, s * 0.15, 0, Math.PI * 2);
      else {
        g.moveTo(s * R * 0.85, -R * 0.3);
        g.lineTo(s * R * 0.85, -R * 1.15);
        g.lineTo(s * R * 0.2, -R * 0.8);
      }
      g.fill();
    }
    const bg = g.createRadialGradient(-R * 0.35, -R * 0.4, R * 0.1, 0, 0, R);
    bg.addColorStop(0, '#fff');
    bg.addColorStop(0.25, col);
    bg.addColorStop(1, shade(col, 0.8));
    g.fillStyle = bg;
    g.beginPath();
    g.arc(0, 0, R, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(255,255,255,.28)';
    g.beginPath();
    g.ellipse(0, R * 0.45, R * 0.5, R * 0.38, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,120,160,.45)';
    for (const s of [-1, 1]) {
      g.beginPath();
      g.ellipse(s * R * 0.55, R * 0.12, R * 0.12, R * 0.07, 0, 0, Math.PI * 2);
      g.fill();
    }
    this.eyes(R, st, lx, ly);
    g.fillStyle = DARK;
    g.beginPath();
    g.moveTo(-R * 0.06, R * 0.06);
    g.lineTo(R * 0.06, R * 0.06);
    g.lineTo(0, R * 0.13);
    g.fill();
  }

  private drawBlob(i: number, b: BlobView, now: number): void {
    const g = this.g;
    const l = this.looks[i];
    if (!l) return;
    let { x, y } = b;
    let scale = 1;
    let alpha = 1;
    let spin = 0;
    if (b.dead) {
      if (!l.fallAt) return;
      const t = (now - l.fallAt) / 700;
      if (t >= 1) return;
      // Slides on outward while shrinking and spinning into the void.
      x += l.fx * t * 14;
      y += l.fy * t * 14;
      scale = 1 - t * t;
      alpha = 1 - t * 0.6;
      spin = t * 5;
    }
    const [sx, sy] = this.P(x, y);
    const R = BLOB_R * this.S * scale;
    const col = COLORS[i % COLORS.length];
    const won = i === this.winner;
    if (!b.dead) {
      l.trail.unshift([x, y]);
      l.trail.length = Math.min(l.trail.length, b.dashing ? 7 : 0);
      l.trail.forEach(([tx, ty], j) => {
        if (j === 0) return;
        const [px, py] = this.P(tx, ty);
        g.globalAlpha = 0.35 * (1 - j / 7);
        g.fillStyle = col;
        g.beginPath();
        g.arc(px, py, R * (1 - j * 0.07), 0, Math.PI * 2);
        g.fill();
      });
      g.globalAlpha = 1;
      g.fillStyle = 'rgba(0,0,0,.35)';
      g.beginPath();
      g.ellipse(sx, sy + R * 0.85, R * 0.9, R * 0.32, 0, 0, Math.PI * 2);
      g.fill();
    }
    if (won) {
      g.save();
      g.globalAlpha = 0.35 + 0.15 * Math.sin(now / 250);
      const gl = g.createRadialGradient(sx, sy, R * 0.5, sx, sy, R * 3);
      gl.addColorStop(0, '#ffc23d');
      gl.addColorStop(1, 'rgba(255,194,61,0)');
      g.fillStyle = gl;
      g.beginPath();
      g.arc(sx, sy, R * 3, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    const sp = won ? 0 : Math.hypot(b.vx, b.vy);
    const stretch = 1 + Math.min(sp * 0.07, 0.3);
    l.squash *= 0.86;
    g.save();
    g.translate(sx, sy);
    // The server stops stepping once the fight closes; survivors hop so the lingering frame doesn't look frozen.
    if (this.winner >= 0 && !b.dead) {
      const hop = Math.abs(Math.sin(now / (won ? 160 : 230) + i * 1.7));
      g.translate(0, -hop * R * (won ? 0.5 : 0.25));
      g.scale(1 + (1 - hop) * 0.08, 1 - (1 - hop) * 0.08);
    }
    g.globalAlpha = alpha;
    g.rotate(spin);
    if (l.squash > 0.05) {
      g.rotate(l.sqAng);
      g.scale(1 - l.squash * 0.3, 1 + l.squash * 0.2);
      g.rotate(-l.sqAng);
    } else if (sp > 0.3) {
      const a = Math.atan2(b.vy, b.vx);
      g.rotate(a);
      g.scale(stretch, 1 / stretch);
      g.rotate(-a);
    }
    const la = Math.atan2(b.vy, b.vx);
    const look = sp > 0.2 ? R * 0.08 : 0;
    this.puff(i, R, b.dead ? 'dead' : won ? 'win' : b.dashing ? 'dash' : 'idle', Math.cos(la) * look, Math.sin(la) * look, b.dashing ? 26 : 14);
    g.restore();
    if (b.dead || won) return;
    if (i === this.me) {
      g.strokeStyle = '#fff';
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(sx, sy, R + 5, 0, Math.PI * 2);
      g.stroke();
      g.fillStyle = '#fff';
      g.beginPath();
      g.moveTo(sx, sy - R * 1.2 - 8);
      g.lineTo(sx - 6, sy - R * 1.2 - 16);
      g.lineTo(sx + 6, sy - R * 1.2 - 16);
      g.fill();
    }
    const name = this.names[i] ?? '';
    if (!name) return;
    g.font = `${i === this.me ? 800 : 600} 12px "Be Vietnam Pro", sans-serif`;
    g.textAlign = 'center';
    const tw = g.measureText(name).width + 10;
    const ny = sy - R * 1.2 - (i === this.me ? 24 : 8);
    g.fillStyle = 'rgba(9,7,28,.7)';
    g.beginPath();
    g.roundRect(sx - tw / 2, ny - 12, tw, 16, 8);
    g.fill();
    g.fillStyle = i === this.me ? '#fff' : col;
    g.fillText(name, sx, ny);
  }

  private drawCrown(now: number, b: BlobView): void {
    const g = this.g;
    const [sx, sy] = this.P(b.x, b.y);
    const R = BLOB_R * this.S;
    const t = Math.min((now - this.wonAt) / 750, 1);
    const top = sy - R * 0.75;
    const y = top - (1 - easeOutBounce(t)) * 160;
    const wob = t < 1 ? 0 : Math.sin((now - this.wonAt) / 380) * 0.08;
    const cw = R * 2;
    const ch = R * 1.3;
    g.save();
    g.translate(sx, y);
    g.rotate(-0.12 + wob);
    g.shadowColor = '#ffc23d';
    g.shadowBlur = 18;
    const gold = g.createLinearGradient(0, -ch, 0, 0);
    gold.addColorStop(0, '#fff1a8');
    gold.addColorStop(0.5, '#ffc23d');
    gold.addColorStop(1, '#e08a00');
    g.fillStyle = gold;
    g.beginPath();
    g.moveTo(-cw / 2, 0);
    g.lineTo(-cw / 2, -ch * 0.55);
    g.lineTo(-cw / 4, -ch * 0.25);
    g.lineTo(0, -ch);
    g.lineTo(cw / 4, -ch * 0.25);
    g.lineTo(cw / 2, -ch * 0.55);
    g.lineTo(cw / 2, 0);
    g.closePath();
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = '#e08a00';
    g.fillRect(-cw / 2, -ch * 0.12, cw, ch * 0.12);
    for (const [gx, gy, c] of [[-cw / 2, -ch * 0.55, '#ff4fd8'], [0, -ch, '#3de8ff'], [cw / 2, -ch * 0.55, '#ff4fd8']] as const) {
      g.fillStyle = c;
      g.beginPath();
      g.arc(gx, gy, R * 0.13, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
    if (t < 1) return;
    for (let j = 0; j < 4; j++) {
      const a = (now / 900 + j * 1.6) % (Math.PI * 2);
      const d = R * (1.6 + 0.3 * Math.sin(now / 200 + j));
      const px = sx + Math.cos(a) * d;
      const py = top - ch * 0.5 + Math.sin(a) * d * 0.6;
      g.fillStyle = `rgba(255,241,168,${0.5 + 0.5 * Math.sin(now / 150 + j * 2)})`;
      g.beginPath();
      g.moveTo(px, py - 5);
      g.lineTo(px + 1.5, py - 1.5);
      g.lineTo(px + 5, py);
      g.lineTo(px + 1.5, py + 1.5);
      g.lineTo(px, py + 5);
      g.lineTo(px - 1.5, py + 1.5);
      g.lineTo(px - 5, py);
      g.lineTo(px - 1.5, py - 1.5);
      g.fill();
    }
    const k = Math.min((now - this.wonAt - 750) / 300, 1);
    g.save();
    g.translate(sx, top - ch - 22);
    g.scale(0.6 + 0.4 * k, 0.6 + 0.4 * k);
    g.globalAlpha = k;
    g.textAlign = 'center';
    g.font = '800 24px "Be Vietnam Pro", sans-serif';
    g.shadowColor = '#ffc23d';
    g.shadowBlur = 20;
    g.fillStyle = '#ffc23d';
    g.fillText(this.label.wins(this.names[this.winner] ?? ''), 0, 0);
    g.restore();
  }

  private drawConfetti(now: number): void {
    const g = this.g;
    for (let j = this.bits.length - 1; j >= 0; j--) {
      const b = this.bits[j];
      b.vy = Math.min(b.vy + 0.15, 3.2);
      b.vx *= 0.98;
      b.x += b.vx + Math.sin(now / 300 + b.sway) * 0.6;
      b.y += b.vy;
      b.rot += b.vr;
      if (b.y > this.H + 20) {
        this.bits.splice(j, 1);
        continue;
      }
      g.save();
      g.translate(b.x, b.y);
      g.rotate(b.rot);
      g.scale(1, Math.abs(Math.cos(b.rot * 1.7)) + 0.15);
      g.fillStyle = b.c;
      g.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
      g.restore();
    }
  }

  private drawStick(): void {
    const g = this.g;
    const s = this.stick!;
    g.strokeStyle = 'rgba(61,232,255,.45)';
    g.lineWidth = 2;
    g.fillStyle = 'rgba(61,232,255,.12)';
    g.beginPath();
    g.arc(s.ox, s.oy, 48, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = 'rgba(61,232,255,.55)';
    g.beginPath();
    g.arc(s.x, s.y, 20, 0, Math.PI * 2);
    g.fill();
  }
}
