// The holes and what pops out of them. Rats and bombs move by the sim's ticks, so every screen shows
// the same thing at the same moment; taps are resolved by grid cell, which is larger than the hole.
import { Application, Container, Graphics } from 'pixi.js';
import gsap from 'gsap';
import { BOMB, popsAt, type Session, type TapResult } from '../core/sim.ts';
import { drawBomb, drawDizzyEyes, drawHole, drawRat } from './art.ts';

/** Ticks a pop takes to rise out of (or sink into) its hole. */
const RISE = 8;
/** Units the body travels from hidden to fully up. */
const DEPTH = 96;

interface HoleView {
  root: Container;
  pops: Container;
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
        // Everything below the hole's centre line is hidden: pops come up out of the ground.
        const mask = new Graphics().rect(-70, -170, 140, 170).fill(0xffffff);
        pops.mask = mask;
        drawHole(back, rim);
        root.addChild(back, pops, mask, rim);
        this.layer.addChild(root);
        return { root, pops };
      });
    }
    [this.cols, this.rows] = count === 6 ? (w < h ? [2, 3] : [3, 2]) : [3, 3];
    this.cell = Math.min(w / this.cols, h / this.rows, 260);
    this.left = (w - this.cell * this.cols) / 2;
    this.top = (h - this.cell * this.rows) / 2;
    const k = (this.cell * 0.8) / 100;
    this.holes.forEach((hv, i) => {
      const c = this.cellCenter(i);
      hv.root.position.set(c.x, c.y + this.cell * 0.24);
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
      if (!v) {
        v = this.makeView(s.pops[i].kind);
        this.holes[s.pops[i].hole].pops.addChild(v.root);
        this.views.set(i, v);
        this.onPopUp(v, i);
      }
      if (v.struck) continue;
      const p = s.pops[i];
      const rise = Math.min(1, (now - p.up) / RISE, (p.down - now) / RISE);
      v.body.y = DEPTH * (1 - Math.max(0, rise));
      this.animateUp(v, now - p.up, p.down - now);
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

  /** Hook for effects when a pop appears. */
  protected onPopUp(_v: PopView, _i: number): void {}

  /** Hook for idle motion while a pop is up: `age` ticks since it rose, `left` ticks until it sinks. */
  protected animateUp(_v: PopView, _age: number, _left: number): void {}

  /** Reacts to a tap the sim has judged. */
  onResult(r: TapResult): void {
    if (r.pop < 0) return;
    const v = this.views.get(r.pop);
    if (!v) return;
    v.struck = true;
    if (r.kind === 'hit') {
      drawDizzyEyes(v.eyes);
      gsap.to(v.body.scale, { y: 0.45, x: 1.3, duration: 0.08, ease: 'power2.out' });
      gsap.to(v.body, { y: DEPTH, duration: 0.35, delay: 0.35, ease: 'power2.in', onComplete: () => this.remove(r.pop) });
    } else {
      gsap.to(v.body.scale, { x: 1.4, y: 1.4, duration: 0.1 });
      gsap.to(v.body, { alpha: 0, duration: 0.15, delay: 0.05, onComplete: () => this.remove(r.pop) });
    }
  }

  private remove(i: number): void {
    const v = this.views.get(i);
    if (!v) return;
    gsap.killTweensOf([v.body, v.body.scale]);
    v.root.destroy({ children: true });
    this.views.delete(i);
  }

  clear(): void {
    for (const i of [...this.views.keys()]) this.remove(i);
  }
}
