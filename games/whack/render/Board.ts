// The holes and what pops out of them. Rats and bombs move by the sim's ticks, so every screen shows
// the same thing at the same moment; taps are resolved by grid cell, which is larger than the hole.
import { Application, Container, Graphics } from 'pixi.js';
import gsap from 'gsap';
import { sfx } from '../audio/sfx.ts';
import { BOMB, GOLD, popsAt, type Session, type TapResult } from '../core/sim.ts';
import { dizzyStars, drawBeam, drawBomb, drawClosedEyes, drawDizzyEyes, drawGolden, drawHole, drawRat, GOLD_SKIN, NEON } from './art.ts';
import type { Fx } from './Fx.ts';
import { t } from '../../shared/i18n.ts';

/** Ticks a pop takes to rise out of (or sink into) its hole. */
const RISE = 8;
/** Units the body travels from hidden to fully up. */
const DEPTH = 96;
/** A hole is drawn 100 units wide in a cell of 140 units (room between holes), a little below the cell's centre. */
const CELL_UNITS = 140;
/** Largest cell in CSS pixels, so big screens do not get giant rats. */
const MAX_CELL = 200;
const HOLE_DROP = 0.24;

const backOut = (x: number) => 1 + 2.70158 * (x - 1) ** 3 + 1.70158 * (x - 1) ** 2;

interface HoleView {
  root: Container;
  pops: Container;
  /** Red cell flash on a miss. */
  flash: Graphics;
}

export interface PopView {
  root: Container;
  body: Container;
  shape: Graphics;
  eyes: Graphics;
  kind: number;
  /** Smashed or set off: the sim no longer moves it, its own animation does. */
  struck: boolean;
}

export class Board {
  readonly layer = new Container();
  private holes: HoleView[] = [];
  private views = new Map<number, PopView>();
  private cols = 3;
  private rows = 3;
  private cell = 100;
  private left = 0;
  private top = 0;

  private readonly app: Application;
  /** Effects layer, set by the page once it exists. */
  fx: Fx | null = null;

  constructor(app: Application) {
    this.app = app;
  }

  /**
   * Lays out `count` holes in the canvas (CSS pixels), in whichever full grid (cols × rows) gives the biggest cells,
   * or in `fixedCols` columns when the sim scores neighbours (hard: bombs chain), so everyone sees the same grid.
   */
  layout(count: number, fixedCols = 0): void {
    const { width: w, height: h } = this.app.screen;
    if (this.holes.length !== count) {
      this.clear();
      for (const hv of this.holes) hv.root.destroy({ children: true });
      this.holes = Array.from({ length: count }, () => {
        const root = new Container();
        const back = new Graphics();
        const rim = new Graphics();
        const pops = new Container();
        const half = CELL_UNITS / 2;
        const drop = CELL_UNITS * HOLE_DROP;
        const flash = new Graphics().roundRect(-half + 4, -half - drop + 4, CELL_UNITS - 8, CELL_UNITS - 8, 18).fill({ color: NEON.red, alpha: 0.35 });
        flash.alpha = 0;
        // Everything below the hole's centre line is hidden: pops come up out of the ground.
        const mask = new Graphics().rect(-70, -170, 140, 170).fill(0xffffff);
        pops.addChild(mask);
        pops.mask = mask;
        drawHole(back, rim);
        root.addChild(flash, back, pops, rim);
        this.layer.addChild(root);
        return { root, pops, flash };
      });
    }
    // 9 is always 3×3, 12 is 4×3 or 3×4, 16 is 4×4 (or 8×2 on a very wide strip).
    let best = 0;
    for (let cols = 1; cols <= count; cols++) {
      if (count % cols || (fixedCols && cols !== fixedCols)) continue;
      const size = Math.min(w / cols, h / (count / cols));
      if (size > best) [best, this.cols, this.rows] = [size, cols, count / cols];
    }
    this.cell = Math.min(best, MAX_CELL);
    this.left = (w - this.cell * this.cols) / 2;
    this.top = (h - this.cell * this.rows) / 2;
    const k = this.cell / CELL_UNITS;
    if (this.fx) this.fx.unit = this.cell / 100;
    this.holes.forEach((hv, i) => {
      const c = this.cellCenter(i);
      hv.root.position.set(c.x, c.y + this.cell * HOLE_DROP);
      hv.root.scale.set(k);
    });
  }

  private cellCenter(i: number): { x: number; y: number } {
    return { x: this.left + ((i % this.cols) + 0.5) * this.cell, y: this.top + (Math.floor(i / this.cols) + 0.5) * this.cell };
  }

  /** The hole's centre line in canvas pixels: where effects for that hole start. */
  holePoint(i: number): { x: number; y: number } {
    const p = this.holes[i].root.position;
    return { x: p.x, y: p.y - this.cell * 0.2 };
  }

  /** A point to tap for hole `i`, in canvas pixels. */
  tapPoint(i: number): { x: number; y: number } {
    return this.holePoint(i);
  }

  get cellSize(): number {
    return this.cell;
  }

  /** The hole whose grid cell contains (x, y) in canvas pixels, or -1. */
  holeAt(x: number, y: number): number {
    const c = Math.floor((x - this.left) / this.cell);
    const r = Math.floor((y - this.top) / this.cell);
    if (c < 0 || c >= this.cols || r < 0 || r >= this.rows) return -1;
    const i = r * this.cols + c;
    return i < this.holes.length ? i : -1;
  }

  /** Shows the pops visible at the session's tick; `frac` (0..1) is how far into the next tick the frame is. */
  sync(s: Session, frac: number): void {
    const now = s.tick + frac;
    const visible = new Set(popsAt(s, s.tick));
    for (const i of visible) {
      let v = this.views.get(i);
      const p = s.pops[i];
      if (!v) {
        v = this.makeView(p.kind);
        this.holes[p.hole].pops.addChild(v.root);
        this.views.set(i, v);
        if (s.tick - p.up < RISE) this.onPopUp(p.hole, p.kind);
      }
      if (v.struck) continue;
      const rising = (now - p.up) / RISE;
      const sinking = (p.down - now) / RISE;
      // Rising overshoots (back-out), sinking is a straight drop.
      const up = rising < 1 && rising < sinking ? backOut(Math.max(0, rising)) : Math.min(1, Math.max(0, sinking));
      v.body.y = DEPTH * (1 - up);
      this.idle(v, i, now - p.up, (p.down - now) / (p.down - p.up));
    }
    for (const [i, v] of this.views) {
      if (!visible.has(i) && !v.struck) this.remove(i);
    }
  }

  private makeView(kind: number): PopView {
    const root = new Container();
    const body = new Container();
    const shape = new Graphics();
    const eyes = new Graphics();
    if (kind === BOMB) drawBomb(shape);
    else if (kind === GOLD) drawGolden(shape);
    else drawRat(shape);
    body.addChild(shape, eyes);
    body.y = DEPTH;
    root.addChild(body);
    return { root, body, shape, eyes, kind, struck: false };
  }

  private onPopUp(hole: number, kind: number): void {
    const p = this.holePoint(hole);
    this.fx?.dust(p.x, p.y + this.cell * 0.04, 6);
    sfx.pop();
    if (kind !== GOLD) return;
    // Juejue arrives in a column of light, a ring of sparkles and her name.
    sfx.chime();
    const beam = new Graphics();
    drawBeam(beam);
    this.holes[hole].root.addChildAt(beam, 1);
    beam.scale.y = 0.3;
    beam.alpha = 0;
    gsap.to(beam.scale, { y: 1, duration: 0.25, ease: 'power2.out' });
    gsap.to(beam, { alpha: 1, duration: 0.1 });
    gsap.to(beam, { alpha: 0, duration: 0.8, delay: 0.3, onComplete: () => beam.destroyed || beam.destroy() });
    const head = { x: p.x, y: p.y - this.cell * 0.35 };
    this.fx?.ring(head.x, head.y, [NEON.yellow, 0xffffff, NEON.magenta, GOLD_SKIN], 36, 1.1, 1.1);
    this.fx?.shock(p.x, p.y, NEON.yellow, this.cell * 0.6, 0.6);
    this.fx?.popText(head.x, head.y - this.cell * 0.45, 'Juejue!', NEON.yellow, true);
  }

  /** Motion while up: rats blink and look around, everything trembles before sinking, bombs spark. */
  private idle(v: PopView, i: number, age: number, left: number): void {
    if (v.kind === BOMB) {
      if (this.fx && Math.random() < 0.6) {
        const tip = this.fx.layer.toLocal(v.shape.toGlobal({ x: 18, y: -76 }));
        this.fx.burst(tip.x, tip.y, [NEON.yellow, 0xff8a1f], 1, 0.35, 0.6);
      }
    } else {
      const blink = (Math.floor(age) + i * 13) % 55 < 4;
      if (blink !== (v.eyes.label === 'blink')) {
        v.eyes.label = blink ? 'blink' : '';
        if (blink) drawClosedEyes(v.eyes, v.kind === GOLD ? GOLD_SKIN : undefined);
        else v.eyes.clear();
      }
      v.shape.x = Math.sin(age * 0.12 + i) * 3;
      v.eyes.x = v.shape.x;
      // Juejue glitters while she is up.
      if (v.kind === GOLD && this.fx && Math.random() < 0.3) {
        const at = this.fx.layer.toLocal(v.shape.toGlobal({ x: (Math.random() - 0.5) * 84, y: -Math.random() * 90 }));
        this.fx.burst(at.x, at.y, [NEON.yellow, 0xffffff, NEON.magenta], 1, 0.25, 0.5);
      }
    }
    // Last 15% of its time up: shake to warn it is about to go.
    v.body.x = left < 0.15 ? (Math.random() - 0.5) * 6 : 0;
  }

  /** Reacts to a tap the sim has judged on `hole`. */
  onResult(r: TapResult, hole: number): void {
    const at = this.holePoint(hole);
    const fx = this.fx;
    if (r.kind === 'miss') {
      sfx.miss();
      fx?.dust(at.x, at.y + this.cell * 0.04, 12);
      if (r.delta < 0) fx?.popText(at.x, at.y - this.cell * 0.25, `−${-r.delta}`, NEON.red);
      const f = this.holes[hole].flash;
      gsap.killTweensOf(f);
      f.alpha = 0.5;
      gsap.to(f, { alpha: 0, duration: 0.35 });
      return;
    }
    const v = this.views.get(r.pop);
    if (v) v.struck = true;
    if (r.kind === 'hit' || r.kind === 'gold') {
      const gold = r.kind === 'gold';
      if (gold) sfx.gold();
      else sfx.hit();
      const head = { x: at.x, y: at.y - this.cell * 0.35 };
      fx?.burst(head.x, head.y, gold ? [NEON.yellow, GOLD_SKIN, 0xffffff, NEON.magenta] : [NEON.magenta, NEON.yellow, 0xffffff, NEON.cyan], gold ? 44 : 22, gold ? 1.5 : 1.2);
      fx?.dust(at.x, at.y + this.cell * 0.04, 10);
      fx?.shock(head.x, head.y + this.cell * 0.1, NEON.yellow, this.cell * (gold ? 0.9 : 0.55), 0.3);
      if (gold) fx?.ring(head.x, head.y, [NEON.yellow, 0xffffff], 28, 1.3, 1.1);
      fx?.popText(head.x, head.y - this.cell * 0.15, `+${r.delta}`, gold ? NEON.yellow : NEON.green, gold);
      fx?.shake(gold ? 10 : 6);
      if (!v) return;
      v.body.x = 0;
      drawDizzyEyes(v.eyes);
      v.eyes.label = 'dizzy';
      // Flattened like a pancake: squashed onto the ground, wobbling while flat, then sinking that way.
      // The stars ride on the head but undo the squash so they keep their shape.
      const stars = dizzyStars();
      const halo = new Container();
      halo.position.set(0, -84);
      halo.addChild(stars);
      v.body.addChild(halo);
      const unsquash = () => halo.scale.set(1 / v.body.scale.x, 1 / v.body.scale.y);
      fx?.dust(at.x - this.cell * 0.2, at.y, 8);
      fx?.dust(at.x + this.cell * 0.2, at.y, 8);
      gsap.to(v.body.scale, { y: 0.24, x: 1.55, duration: 0.06, ease: 'power4.out', onUpdate: unsquash });
      gsap.to(v.body.scale, { y: 0.34, x: 1.42, duration: 0.45, delay: 0.06, ease: 'elastic.out(1.2, 0.25)', onUpdate: unsquash });
      gsap.to(stars.children[0], { rotation: Math.PI * 2, duration: 0.7, repeat: -1, ease: 'none' });
      gsap.to(v.body, { y: DEPTH, duration: 0.3, delay: 0.55, ease: 'power2.in', onComplete: () => this.remove(r.pop) });
    } else {
      // The smashed bomb blows first, then each bomb it set off, one after another.
      const blasts = [{ pop: r.pop, hole }, ...(r.chain ?? []).map((pop) => ({ pop, hole: this.holeOf(pop) }))];
      for (const b of blasts.slice(1)) {
        const cv = this.views.get(b.pop);
        if (cv) cv.struck = true;
      }
      blasts.forEach((b, k) => gsap.delayedCall(k * 0.16, () => this.blast(b.pop, b.hole, k, blasts.length)));
      const c = { x: at.x, y: at.y - this.cell * 0.25 };
      const n = blasts.length;
      // Kept clear of the board edges so the label is never cut off.
      const lx = Math.min(Math.max(c.x, this.cell * 0.9), this.app.screen.width - this.cell * 0.9);
      if (n > 1) fx?.popText(lx, c.y + this.cell * 0.45, t('whack.chain', { n }), 0xff8a1f, true);
      if (r.delta < 0) fx?.popText(c.x, c.y - this.cell * 0.2, `−${-r.delta}`, NEON.red, true);
    }
  }

  /** The hole a pop on screen sits in, or -1. */
  private holeOf(pop: number): number {
    const parent = this.views.get(pop)?.root.parent;
    return parent ? this.holes.findIndex((h) => h.pops === parent) : -1;
  }

  /** One bomb going off in `hole`: fireball, smoke, debris and a scorch mark; `k` > 0 for bombs set off by another. */
  private blast(pop: number, hole: number, k: number, n: number): void {
    const v = this.views.get(pop);
    if (hole >= 0) {
      const at = this.holePoint(hole);
      // A lone bomb has its own sound; a chain opens with a bigger one, then a crackle per bomb.
      if (n === 1) sfx.boom();
      else if (k === 0) sfx.bigBoom();
      else sfx.chainBoom(k);
      this.fx?.flash(this.app.screen.width, this.app.screen.height, 0xffe0a0, k ? 0.35 : 0.55);
      this.fx?.explode(at.x, at.y - this.cell * 0.25, this.cell);
      this.fx?.shake(k ? 14 : 20);
      const scorch = new Graphics().ellipse(0, -CELL_UNITS * 0.05, CELL_UNITS * 0.38, CELL_UNITS * 0.12).fill({ color: 0x120608, alpha: 0.75 });
      this.holes[hole].root.addChildAt(scorch, 2);
      gsap.to(scorch, { alpha: 0, duration: 1.2, delay: 0.6, onComplete: () => scorch.destroyed || scorch.destroy() });
    }
    if (!v) return;
    gsap.to(v.body.scale, { x: 1.7, y: 1.7, duration: 0.07 });
    gsap.to(v.body, { alpha: 0, duration: 0.1, delay: 0.04, onComplete: () => this.remove(pop) });
  }

  /** Fireworks over the board when the goal is reached. */
  celebrate(): void {
    const { width: w, height: h } = this.app.screen;
    sfx.win();
    for (let k = 0; k < 5; k++) {
      gsap.delayedCall(k * 0.18, () =>
        this.fx?.ring(w * (0.2 + Math.random() * 0.6), h * (0.2 + Math.random() * 0.4), [NEON.cyan, NEON.magenta, NEON.yellow, NEON.green], 36, 1.4, 1.2));
    }
  }

  private remove(i: number): void {
    const v = this.views.get(i);
    if (!v) return;
    // Every tween in the pop's tree (body, squash, stars spinning) stops before it is destroyed.
    const kill = (c: Container) => {
      gsap.killTweensOf(c);
      gsap.killTweensOf(c.scale);
      for (const k of c.children) kill(k as Container);
    };
    kill(v.root);
    v.root.destroy({ children: true });
    this.views.delete(i);
  }

  clear(): void {
    for (const i of [...this.views.keys()]) this.remove(i);
  }
}
