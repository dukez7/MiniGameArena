// The holes and what pops out of them. Rats and bombs move by the sim's ticks, so every screen shows
// the same thing at the same moment; taps are resolved by grid cell, which is larger than the hole.
import { Application, Container, Graphics } from 'pixi.js';
import gsap from 'gsap';
import { sfx } from '../audio/sfx.ts';
import { BOMB, popsAt, type Session, type TapResult } from '../core/sim.ts';
import { dizzyStars, drawBomb, drawClosedEyes, drawDizzyEyes, drawHole, drawRat, NEON } from './art.ts';
import type { Fx } from './Fx.ts';

/** Ticks a pop takes to rise out of (or sink into) its hole. */
const RISE = 8;
/** Units the body travels from hidden to fully up. */
const DEPTH = 96;
/** A hole is drawn 100 units wide in a cell of 125 units, 30 units below the cell's centre. */
const CELL_UNITS = 125;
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

  /** Lays out `count` holes in the canvas (CSS pixels): 2×3 or 3×2 for six, 3×3 for nine. */
  layout(count: number): void {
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
    [this.cols, this.rows] = count === 6 ? (w < h ? [2, 3] : [3, 2]) : [3, 3];
    this.cell = Math.min(w / this.cols, h / this.rows, 260);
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
        if (s.tick - p.up < RISE) this.onPopUp(p.hole);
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
    else drawRat(shape);
    body.addChild(shape, eyes);
    body.y = DEPTH;
    root.addChild(body);
    return { root, body, shape, eyes, kind, struck: false };
  }

  private onPopUp(hole: number): void {
    const p = this.holePoint(hole);
    this.fx?.dust(p.x, p.y + this.cell * 0.04, 6);
    sfx.pop();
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
        if (blink) drawClosedEyes(v.eyes);
        else v.eyes.clear();
      }
      v.shape.x = Math.sin(age * 0.12 + i) * 3;
      v.eyes.x = v.shape.x;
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
    if (r.kind === 'hit') {
      sfx.hit();
      const head = { x: at.x, y: at.y - this.cell * 0.35 };
      fx?.burst(head.x, head.y, [NEON.magenta, NEON.yellow, 0xffffff, NEON.cyan], 22, 1.2);
      fx?.dust(at.x, at.y + this.cell * 0.04, 10);
      fx?.shock(head.x, head.y + this.cell * 0.1, NEON.yellow, this.cell * 0.55, 0.3);
      fx?.popText(head.x, head.y - this.cell * 0.15, '+1', NEON.green);
      fx?.shake(6);
      if (!v) return;
      v.body.x = 0;
      drawDizzyEyes(v.eyes);
      v.eyes.label = 'dizzy';
      const stars = dizzyStars();
      stars.position.set(0, -84);
      v.body.addChild(stars);
      gsap.to(v.body.scale, { y: 0.45, x: 1.3, duration: 0.07, ease: 'power3.out' });
      gsap.to(v.body.scale, { y: 0.8, x: 1.1, duration: 0.25, delay: 0.07, ease: 'elastic.out(1, 0.4)' });
      gsap.to(stars.children[0], { rotation: Math.PI * 2, duration: 0.7, repeat: -1, ease: 'none' });
      gsap.to(v.body, { y: DEPTH, duration: 0.3, delay: 0.55, ease: 'power2.in', onComplete: () => this.remove(r.pop) });
    } else {
      sfx.boom();
      const c = { x: at.x, y: at.y - this.cell * 0.25 };
      fx?.flash(this.app.screen.width, this.app.screen.height, 0xffffff, 0.6);
      fx?.shock(c.x, c.y, 0xff8a1f, this.cell * 1.4, 0.5);
      fx?.shock(c.x, c.y, 0xffffff, this.cell * 0.9, 0.3);
      fx?.ring(c.x, c.y, [0xff2d55, 0xff8a1f, NEON.yellow, 0xffffff], 48, 1.3, 1.4);
      if (r.delta < 0) fx?.popText(c.x, c.y - this.cell * 0.2, `−${-r.delta}`, NEON.red, true);
      fx?.shake(18);
      if (!v) return;
      gsap.to(v.body.scale, { x: 1.6, y: 1.6, duration: 0.08 });
      gsap.to(v.body, { alpha: 0, duration: 0.12, delay: 0.04, onComplete: () => this.remove(r.pop) });
    }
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
    gsap.killTweensOf([v.body, v.body.scale]);
    for (const c of v.body.children) if (c.children.length) gsap.killTweensOf(c.children);
    v.root.destroy({ children: true });
    this.views.delete(i);
  }

  clear(): void {
    for (const i of [...this.views.keys()]) this.remove(i);
  }
}
