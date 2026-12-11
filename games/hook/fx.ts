// Gold Claw page effects that the sim does not need: particles, items flying to the score, shake, the operator's mood.
// Wall-clock ms only; the page feeds it from what changed in the run, so spectators get the same show.
import { BIG, DIAMOND, MOUSE, ROCK, SMALL, type Item } from './core/sim.ts';

/** Where flying items land: the coin in the score panel (view units). */
export const HUD_X = 34;
export const HUD_Y = 36;
const GRAVITY = 0.0012;

interface Part { at: number; life: number; x: number; y: number; vx: number; vy: number; g: number; size: number; color: string; spin: number; shape: 0 | 1 | 2 | 3 }
interface Flyer { at: number; life: number; x: number; y: number; item: Item; pts: number }
interface Drop { at: number; x: number; y: number; vx: number; spin: number; item: Item }
/** Ms between links of a TNT chain going off (8 ticks). */
export const CHAIN_MS = 133;

export type Mood = 'cheer' | 'shock' | null;

export class Fx {
  parts: Part[] = [];
  flyers: Flyer[] = [];
  drops: Drop[] = [];
  /** When the last-seconds speed-up started (for its banner). */
  fasterAt = -1e9;
  shakeAt = -1e9;
  shakeAmp = 0;
  mood: Mood = null;
  moodAt = -1e9;
  /** Points still flying towards the score, so the number ticks up when they land. */
  pending = 0;
  bumpAt = -1e9;
  /** Claw opening, eased towards the target each frame. */
  open = 0.6;

  reset(): void {
    this.parts = [];
    this.flyers = [];
    this.drops = [];
    this.fasterAt = -1e9;
    this.pending = 0;
    this.mood = null;
  }

  private burst(now: number, x: number, y: number, n: number, colors: string[], speed: number, opts: Partial<Part> = {}): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.8);
      this.parts.push({
        at: now, life: 500 + Math.random() * 400, x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.4,
        g: GRAVITY, size: 2 + Math.random() * 3, color: colors[i % colors.length], spin: Math.random() * 6, shape: 0, ...opts,
      });
    }
  }

  shake(now: number, amp: number): void {
    if (now - this.shakeAt < 200 && amp < this.shakeAmp) return;
    this.shakeAt = now;
    this.shakeAmp = amp;
  }

  /** The claw closes on an item: dirt (and glitter for treasure) bursts from the hollow. */
  grab(now: number, it: Item, x: number, y: number): void {
    const dirt = ['#5a4a90', '#3d3575', '#7c76b0'];
    this.burst(now, x, y, 14, dirt, 0.14);
    if (it.kind === SMALL || it.kind === BIG) this.burst(now, x, y, 8, ['#ffe23d', '#fff3a8'], 0.16, { shape: 1 });
    if (it.kind === DIAMOND || it.kind === MOUSE) this.burst(now, x, y, 8, ['#3ef0ff', '#e9fdff'], 0.16, { shape: 1 });
    if (it.kind === BIG || it.kind === ROCK) this.shake(now, 4);
  }

  /** A puff of dust behind a heavy load dragged through the dirt. */
  trail(now: number, x: number, y: number): void {
    this.parts.push({ at: now, life: 600, x: x + (Math.random() - 0.5) * 16, y, vx: (Math.random() - 0.5) * 0.03, vy: 0.01, g: 0, size: 5 + Math.random() * 5, color: 'rgba(141,134,196,0.35)', spin: 0, shape: 2 });
  }

  /** The claw reaches the top with treasure: it flies into the score. */
  score(now: number, it: Item, pts: number, x: number, y: number): void {
    this.flyers.push({ at: now, life: 650, x, y, item: it, pts });
    this.pending += pts;
    this.mood = 'cheer';
    this.moodAt = now;
  }

  /** The claw came back with a rock: a dull thump, the operator shrugs it off. */
  dud(now: number, x: number, y: number): void {
    this.burst(now, x, y, 8, ['#7c76b0', '#4a4480'], 0.1);
  }

  /** A TNT blast and the chain it sets off: each link bursts CHAIN_MS after the one that lit it. */
  boom(now: number, chain: [number, number, number][]): void {
    this.shake(now, Math.min(22, 10 + chain.length * 4));
    for (const [x, y, depth] of chain) {
      const at = now + depth * CHAIN_MS;
      this.burst(at, x, y, depth ? 18 : 26, ['#fff3b0', '#ffb13d', '#ff2d55', '#7c76b0'], 0.32, { shape: 1 });
      for (let i = 0; i < 5; i++) {
        this.parts.push({ at: at + 80, life: 1100, x: x + (Math.random() - 0.5) * 40, y, vx: (Math.random() - 0.5) * 0.04, vy: -0.03, g: 0, size: 10 + Math.random() * 8, color: 'rgba(70,60,110,0.55)', spin: 0, shape: 2 });
      }
      if (depth) this.later(at, 8);
    }
    this.mood = 'shock';
    this.moodAt = now;
  }

  /** A shake that starts later (a chained blast). */
  private later(at: number, amp: number): void {
    this.parts.push({ at, life: 1, x: -99, y: -99, vx: 0, vy: 0, g: 0, size: 0, color: 'transparent', spin: amp, shape: 3 });
  }

  /** The line is cut: sparks at the claw, and the load tumbles back into the mine. */
  cut(now: number, it: Item | null, x: number, y: number): void {
    this.burst(now, x, y, 12, ['#3ef0ff', '#ffffff', '#ffb13d'], 0.2, { shape: 1, g: 0.0004 });
    this.shake(now, 3);
    if (it) this.drops.push({ at: now, x, y, vx: (Math.random() - 0.5) * 0.08, spin: (Math.random() - 0.5) * 0.012, item: it });
  }

  /** A chest opens at the top: jewels burst out, or a skull and a cloud of ghostly smoke. */
  reveal(now: number, good: boolean, x: number, y: number): void {
    if (good) {
      this.burst(now, x, y, 30, ['#ffe23d', '#fff3a8', '#3ef0ff', '#ff4fd8', '#8affc1'], 0.3, { shape: 1 });
      this.mood = 'cheer';
      this.bumpAt = now + 300;
    } else {
      for (let i = 0; i < 12; i++) {
        this.parts.push({ at: now + i * 30, life: 1300, x: x + (Math.random() - 0.5) * 30, y, vx: (Math.random() - 0.5) * 0.05, vy: -0.05 - Math.random() * 0.03, g: 0, size: 8 + Math.random() * 8, color: 'rgba(160,110,220,0.45)', spin: 0, shape: 2 });
      }
      this.shake(now, 5);
      this.mood = 'shock';
    }
    this.moodAt = now;
  }

  /** Smoke from an overloaded winch. */
  smoke(now: number, x: number, y: number): void {
    this.parts.push({ at: now, life: 1000, x: x + (Math.random() - 0.5) * 10, y, vx: 0.01 + Math.random() * 0.02, vy: -0.04, g: 0, size: 4 + Math.random() * 4, color: 'rgba(120,110,150,0.5)', spin: 0, shape: 2 });
    if (Math.random() < 0.4) this.burst(now, x, y, 2, ['#ffb13d', '#ff2d55'], 0.08, { shape: 1, g: 0.0008 });
  }

  faster(now: number): void {
    this.fasterAt = now;
  }

  /** Loads cut loose, falling; the caller draws the item. */
  dropping(now: number): { item: Item; x: number; y: number; rot: number; alpha: number }[] {
    this.drops = this.drops.filter((d) => now - d.at < 900);
    return this.drops.map((d) => {
      const age = now - d.at;
      return { item: d.item, x: d.x + d.vx * age, y: d.y + 0.0009 * age * age, rot: d.spin * age, alpha: 1 - age / 900 };
    });
  }

  /** Goal reached: gold rains over the mine. */
  goal(now: number, w: number): void {
    for (let i = 0; i < 70; i++) {
      this.parts.push({
        at: now + Math.random() * 900, life: 1800, x: Math.random() * w, y: -20, vx: (Math.random() - 0.5) * 0.05, vy: 0.12 + Math.random() * 0.12,
        g: 0.00005, size: 4 + Math.random() * 4, color: ['#ffe23d', '#ffc93c', '#3ef0ff', '#ff4fd8'][i % 4], spin: Math.random() * 6, shape: 0,
      });
    }
    this.mood = 'cheer';
    this.moodAt = now;
  }

  /** Camera shake offset for this frame. */
  offset(now: number): [number, number] {
    const k = Math.max(0, 1 - (now - this.shakeAt) / 350);
    if (!k) return [0, 0];
    const a = this.shakeAmp * k * k;
    return [Math.sin(now / 17) * a, Math.cos(now / 23) * a];
  }

  moodNow(now: number): Mood {
    return now - this.moodAt < (this.mood === 'shock' ? 1400 : 900) ? this.mood : null;
  }

  /** Steps flyers; returns those still in the air with their position (the caller draws the item). */
  flying(now: number): { item: Item; x: number; y: number; scale: number }[] {
    const out: { item: Item; x: number; y: number; scale: number }[] = [];
    this.flyers = this.flyers.filter((f) => {
      const k = (now - f.at) / f.life;
      if (k >= 1) {
        this.pending -= f.pts;
        this.bumpAt = now;
        this.burst(now, HUD_X, HUD_Y, 10, ['#ffe23d', '#fff3a8'], 0.12, { shape: 1, g: 0 });
        return false;
      }
      // An arc up and over to the coin, easing in.
      const e = k * k * (3 - 2 * k);
      const x = f.x + (HUD_X - f.x) * e;
      const y = f.y + (HUD_Y - f.y) * e - Math.sin(k * Math.PI) * 60;
      out.push({ item: f.item, x, y, scale: 1 - k * 0.55 });
      return true;
    });
    return out;
  }

  drawParts(ctx: CanvasRenderingContext2D, now: number): void {
    for (const p of this.parts) if (p.shape === 3 && now >= p.at) this.shake(p.at, p.spin);
    this.parts = this.parts.filter((p) => now - p.at < p.life && !(p.shape === 3 && now >= p.at));
    for (const p of this.parts) {
      const age = now - p.at;
      if (age < 0 || p.shape === 3) continue;
      const k = age / p.life;
      const x = p.x + p.vx * age;
      const y = p.y + p.vy * age + p.g * age * age;
      ctx.globalAlpha = 1 - k;
      ctx.fillStyle = p.color;
      if (p.shape === 2) {
        ctx.beginPath();
        ctx.arc(x, y - age * 0.02, p.size * (1 + k), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.shape === 1) {
        const s = p.size * (1 - k * 0.5);
        ctx.beginPath();
        ctx.moveTo(x, y - s);
        ctx.lineTo(x + s * 0.4, y);
        ctx.lineTo(x, y + s);
        ctx.lineTo(x - s * 0.4, y);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(p.spin + age / 200);
        ctx.fillRect(-p.size / 2, -p.size / 3, p.size, (p.size * 2) / 3);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }
}
