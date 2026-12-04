// Effects for Rat Smash: pooled additive particles, floating score text, shock rings, screen shake and flash.
// Effects never touch scoring; they only read what the sim decided.
import { Container, Graphics, Sprite, Text, type Renderer, type Texture } from 'pixi.js';
import gsap from 'gsap';

interface Particle {
  s: Sprite;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  gravity: number;
  drag: number;
}

/** Live particles are capped so a busy hard round still runs at 60 fps on a phone. */
const MAX_PARTICLES = 300;

export class Fx {
  /** Shaken with the board; `top` holds what must not shake (the flash). */
  readonly layer = new Container();
  readonly top = new Container();
  private readonly parts = new Container();
  /** Smoke is drawn with normal blending, under the glowing particles. */
  private readonly smoke = new Container();
  private readonly rings = new Container();
  private readonly texts = new Container();
  private readonly flashG = new Graphics();
  private readonly tex: Texture;
  private readonly live: Particle[] = [];
  private readonly pool: Sprite[] = [];
  private shakePower = 0;
  /** The container that shakes (the board and effects). */
  shakeTarget: Container | null = null;
  /** Pixels per unit of effect size: the board's cell size / 100. */
  unit = 1;

  constructor(renderer: Renderer) {
    const dot = new Graphics();
    dot.circle(16, 16, 16).fill({ color: 0xffffff, alpha: 0.25 });
    dot.circle(16, 16, 9).fill({ color: 0xffffff, alpha: 0.6 });
    dot.circle(16, 16, 5).fill({ color: 0xffffff, alpha: 1 });
    this.tex = renderer.generateTexture(dot);
    dot.destroy();
    this.parts.blendMode = 'add';
    this.rings.blendMode = 'add';
    this.layer.addChild(this.smoke, this.rings, this.parts, this.texts);
    this.flashG.alpha = 0;
    this.top.addChild(this.flashG);
  }

  private spawn(x: number, y: number, color: number, vx: number, vy: number, life: number, size: number, gravity: number, drag = 0): void {
    if (this.live.length >= MAX_PARTICLES) return;
    const s = this.pool.pop() ?? new Sprite(this.tex);
    s.anchor.set(0.5);
    s.tint = color;
    s.position.set(x, y);
    s.alpha = 1;
    this.parts.addChild(s);
    this.live.push({ s, vx, vy, life, max: life, size, gravity, drag });
  }

  /** Particles thrown upward in a fan; `speed` and `size` scale with the board. */
  burst(x: number, y: number, colors: number[], count: number, speed = 1, size = 1): void {
    for (let i = 0; i < count; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.4;
      const v = (90 + Math.random() * 220) * speed * this.unit;
      const c = colors[i % colors.length];
      this.spawn(x, y, c, Math.cos(a) * v, Math.sin(a) * v, 0.45 + Math.random() * 0.5, (0.12 + Math.random() * 0.2) * size * this.unit, 700 * this.unit);
    }
  }

  /** Particles all around, slowing down: explosions and fireworks. */
  ring(x: number, y: number, colors: number[], count: number, speed = 1, size = 1): void {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.3;
      const v = (160 + Math.random() * 200) * speed * this.unit;
      this.spawn(x, y, colors[i % colors.length], Math.cos(a) * v, Math.sin(a) * v, 0.5 + Math.random() * 0.5, (0.15 + Math.random() * 0.25) * size * this.unit, 120 * this.unit, 2.5);
    }
  }

  /** Low dust puff along the ground. */
  dust(x: number, y: number, count = 10): void {
    for (let i = 0; i < count; i++) {
      const dir = i % 2 ? 1 : -1;
      const v = (60 + Math.random() * 140) * this.unit;
      this.spawn(x, y, 0x8d86c4, dir * v, -Math.random() * 40 * this.unit, 0.35 + Math.random() * 0.3, (0.2 + Math.random() * 0.25) * this.unit, 0, 3);
    }
  }

  /** An expanding glowing ring. */
  shock(x: number, y: number, color: number, radius: number, duration = 0.4): void {
    const g = new Graphics();
    g.circle(0, 0, 50).stroke({ width: 6, color });
    g.position.set(x, y);
    g.scale.set(0.1);
    g.scale.y = 0.04;
    this.rings.addChild(g);
    const k = radius / 50;
    gsap.to(g.scale, { x: k, y: k * 0.45, duration, ease: 'power2.out' });
    gsap.to(g, { alpha: 0, duration, ease: 'power1.in', onComplete: () => g.destroy() });
  }

  /** A bomb going off at (x, y), `size` the board's cell: fireball, smoke rising, sparks and falling debris. */
  explode(x: number, y: number, size: number): void {
    const r = size * 0.42;
    // Fireball: white-hot core over yellow, orange and red layers, swelling fast then fading.
    const ball = new Graphics();
    for (const [k, color] of [[1, 0xff2d55], [0.78, 0xff8a1f], [0.55, 0xffd23d], [0.3, 0xffffff]] as const) ball.circle(0, 0, 50 * k).fill(color);
    ball.position.set(x, y);
    ball.scale.set(0.15);
    ball.blendMode = 'add';
    this.rings.addChild(ball);
    gsap.to(ball.scale, { x: r / 50, y: r / 50, duration: 0.16, ease: 'power3.out' });
    gsap.to(ball, { alpha: 0, duration: 0.35, delay: 0.1, ease: 'power1.in', onComplete: () => ball.destroy() });
    // Smoke: dark puffs drifting up and spreading out.
    for (let i = 0; i < 7; i++) {
      const puff = new Graphics().circle(0, 0, 50).fill({ color: i % 2 ? 0x3a3048 : 0x241c30 });
      const dx = (Math.random() - 0.5) * r * 1.2;
      puff.position.set(x + dx, y + (Math.random() - 0.3) * r * 0.5);
      puff.scale.set((r / 50) * (0.25 + Math.random() * 0.2));
      puff.alpha = 0;
      this.smoke.addChild(puff);
      const d = 0.9 + Math.random() * 0.5;
      const delay = 0.05 + Math.random() * 0.12;
      gsap.to(puff, { alpha: 0.75, duration: 0.12, delay });
      gsap.to(puff.position, { x: puff.x + dx * 0.6, y: puff.y - r * (1 + Math.random()), duration: d, delay, ease: 'power1.out' });
      gsap.to(puff.scale, { x: (r / 50) * 0.75, y: (r / 50) * 0.75, duration: d, delay, ease: 'power1.out' });
      gsap.to(puff, { alpha: 0, duration: d * 0.6, delay: delay + d * 0.4, onComplete: () => puff.destroy() });
    }
    this.shock(x, y, 0xffb347, size * 1.5, 0.45);
    this.shock(x, y, 0xffffff, size * 0.9, 0.25);
    this.ring(x, y, [0xff2d55, 0xff8a1f, 0xffd23d, 0xffffff], 40, 1.4, 1.2);
    // Debris: dark bits thrown up that fall back down.
    this.burst(x, y, [0x2a2236, 0x4a3a52, 0xff8a1f], 18, 1.6, 1.3);
  }

  /** "+1" / "−1" rising from a hole. */
  popText(x: number, y: number, text: string, color: number, big = false): void {
    const t = new Text({
      text,
      style: {
        fontFamily: 'Be Vietnam Pro, Segoe UI, sans-serif',
        fontWeight: '800',
        fontSize: Math.round((big ? 40 : 30) * this.unit),
        fill: color,
        stroke: { color: 0x070517, width: Math.max(3, 5 * this.unit) },
        dropShadow: { color, blur: 10 * this.unit, distance: 0, alpha: 0.8 },
        padding: Math.ceil(12 * this.unit),
      },
    });
    t.anchor.set(0.5);
    t.position.set(x, y);
    t.scale.set(0.4);
    this.texts.addChild(t);
    gsap.to(t.scale, { x: 1, y: 1, duration: 0.25, ease: 'back.out(3)' });
    gsap.to(t, { y: y - 60 * this.unit, duration: 0.8, ease: 'power2.out' });
    gsap.to(t, { alpha: 0, duration: 0.3, delay: 0.55, onComplete: () => t.destroy() });
  }

  shake(power: number): void {
    this.shakePower = Math.max(this.shakePower, power * this.unit);
  }

  flash(w: number, h: number, color = 0xffffff, alpha = 0.55): void {
    this.flashG.clear().rect(0, 0, w, h).fill(color);
    gsap.killTweensOf(this.flashG);
    this.flashG.alpha = alpha;
    gsap.to(this.flashG, { alpha: 0, duration: 0.35, ease: 'power2.out' });
  }

  update(dt: number): void {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.s.removeFromParent();
        this.pool.push(p.s);
        this.live.splice(i, 1);
        continue;
      }
      if (p.drag) {
        const f = Math.exp(-p.drag * dt);
        p.vx *= f;
        p.vy *= f;
      }
      p.vy += p.gravity * dt;
      p.s.x += p.vx * dt;
      p.s.y += p.vy * dt;
      const k = p.life / p.max;
      p.s.alpha = Math.min(1, k * 1.6);
      p.s.scale.set(p.size * (0.4 + 0.6 * k));
    }
    if (this.shakeTarget) {
      if (this.shakePower > 0.3) {
        this.shakeTarget.position.set((Math.random() - 0.5) * this.shakePower, (Math.random() - 0.5) * this.shakePower);
        this.shakePower *= Math.exp(-dt * 14);
      } else {
        this.shakePower = 0;
        this.shakeTarget.position.set(0, 0);
      }
    }
  }

  get particleCount(): number {
    return this.live.length;
  }

  clear(): void {
    for (const p of this.live) {
      p.s.removeFromParent();
      this.pool.push(p.s);
    }
    this.live.length = 0;
    this.texts.removeChildren().forEach((t) => t.destroy());
    this.rings.removeChildren().forEach((r) => r.destroy());
    this.smoke.removeChildren().forEach((s) => s.destroy());
  }
}
