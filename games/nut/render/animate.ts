import { gsap } from 'gsap';
import type { Mesh } from 'three';
import type { Board } from './Board.ts';
import { hoverY, NUT_HEIGHT, slotY, TURNS_PER_NUT } from './geometry.ts';

/** Radians a nut turns per unit of height travelled along the thread (positive = unscrewing upwards). */
const SCREW = (TURNS_PER_NUT * Math.PI * 2) / NUT_HEIGHT;

const LIFT = 0.18;
const FLY = 0.2;
const SCREW_IN = 0.26;
const DROP = 0.2;
const SEAT = 0.07;

interface Pose {
  x: number;
  y: number;
  z: number;
  r: number;
}

function poseOf(nut: Mesh): Pose {
  return { x: nut.position.x, y: nut.position.y, z: nut.position.z, r: nut.rotation.y };
}

/**
 * Plays move animations. The board's `stacks` are updated at call time, so they always mirror the
 * logical state; tweens only carry the meshes to where the stacks say they belong. Every tween's
 * start values are computed here, never read in onStart.
 */
export class Animator {
  private readonly board: Board;
  private live: gsap.core.Timeline[] = [];

  constructor(board: Board) {
    this.board = board;
  }

  /** Jumps every running animation to its end state. Call before handling new input. */
  finish(): void {
    const tls = this.live;
    this.live = [];
    for (const tl of tls) tl.progress(1);
  }

  /** Top `count` nuts of `bolt` unscrew up to hover above the bolt tip. */
  lift(bolt: number, count: number): void {
    const tl = this.timeline();
    const stack = this.board.stacks[bolt];
    stack.slice(stack.length - count).forEach((nut, j) => {
      this.screw(tl, nut, poseOf(nut), this.hover(j), LIFT, 'power2.out', 0);
    });
  }

  /** The hovering top `count` nuts of `bolt` screw back into their slots. */
  drop(bolt: number, count: number): void {
    const tl = this.timeline();
    const stack = this.board.stacks[bolt];
    const base = stack.length - count;
    stack.slice(base).forEach((nut, j) => this.seat(tl, nut, poseOf(nut), slotY(base + j), DROP, 0));
  }

  /**
   * `count` hovering nuts fly from `from` to `to` and screw in; the other `lifted - count` hovering
   * nuts screw back into `from`.
   */
  transfer(from: number, to: number, count: number, lifted: number): void {
    const tl = this.timeline();
    const moving = this.reassign(from, to, count);
    this.fly(tl, moving, to, moving.map(poseOf), 0);
    const src = this.board.stacks[from];
    const rest = lifted - count;
    src.slice(src.length - rest).forEach((nut, j) => {
      this.seat(tl, nut, poseOf(nut), slotY(src.length - rest + j), DROP, 0);
    });
  }

  /** Lift + transfer in one go for nuts that are resting in their slots (used by undo). */
  moveFromRest(from: number, to: number, count: number): void {
    const tl = this.timeline();
    const moving = this.reassign(from, to, count);
    const starts = moving.map((nut, j) => this.screw(tl, nut, poseOf(nut), this.hover(j), LIFT, 'power2.out', 0));
    this.fly(tl, moving, to, starts, LIFT);
  }

  /** Bolt wobbles sideways: the move is not allowed. */
  shake(bolt: number): void {
    const tl = this.timeline();
    const g = this.board.bolts[bolt].group;
    const x = g.position.x;
    tl.fromTo(
      g.position,
      { x },
      { keyframes: { x: [x + 0.09, x - 0.09, x + 0.05, x - 0.03, x] }, duration: 0.28, ease: 'none' },
    );
  }

  /** Marks a bolt as done; its ring pops in once the arriving nuts have landed. */
  complete(bolt: number, delay = LIFT + FLY + SCREW_IN): void {
    this.board.setDone(bolt, true);
    const ring = this.board.bolts[bolt].ring;
    ring.scale.setScalar(0);
    const tl = this.timeline();
    tl.fromTo(ring.scale, { x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1, duration: 0.35, ease: 'back.out(3)' }, delay);
  }

  /** Nuts appear on their bolts (start gate opened). */
  reveal(): void {
    this.board.setNutsVisible(true);
    const tl = this.timeline();
    const nuts = this.board.stacks.flat();
    const step = Math.min(0.012, 0.3 / Math.max(1, nuts.length));
    for (const nut of nuts) nut.scale.setScalar(0);
    nuts.forEach((nut, i) => {
      tl.fromTo(nut.scale, { x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1, duration: 0.28, ease: 'back.out(2)' }, i * step);
    });
  }

  private timeline(): gsap.core.Timeline {
    // Start values are explicit, so later tweens must not stamp them onto the mesh at creation time.
    const tl = gsap.timeline({
      defaults: { immediateRender: false },
      onComplete: () => {
        this.live = this.live.filter((t) => t !== tl);
      },
    });
    this.live.push(tl);
    return tl;
  }

  /** Y of the j-th lowest hovering nut. */
  private hover(j: number): number {
    return hoverY(this.board.cap) + j * NUT_HEIGHT;
  }

  /** Moves the top `count` meshes from one stack to the other, keeping their order. */
  private reassign(from: number, to: number, count: number): Mesh[] {
    const src = this.board.stacks[from];
    const moving = src.splice(src.length - count, count);
    this.board.stacks[to].push(...moving);
    return moving;
  }

  /** Arc from the given start poses to hover above `to`, then screw down into the slots. */
  private fly(tl: gsap.core.Timeline, moving: Mesh[], to: number, starts: Pose[], at: number): void {
    const dst = this.board.boltPosition(to);
    const base = this.board.stacks[to].length - moving.length;
    moving.forEach((nut, j) => {
      const s = starts[j];
      const hy = this.hover(j);
      const peak = Math.max(s.y, hy) + 0.45;
      tl.fromTo(nut.position, { x: s.x, z: s.z }, { x: dst.x, z: dst.z, duration: FLY, ease: 'power1.inOut' }, at);
      tl.fromTo(nut.position, { y: s.y }, { y: peak, duration: FLY / 2, ease: 'power1.out' }, at);
      tl.fromTo(nut.position, { y: peak }, { y: hy, duration: FLY / 2, ease: 'power1.in' }, at + FLY / 2);
      this.seat(tl, nut, { x: dst.x, y: hy, z: dst.z, r: s.r }, slotY(base + j), SCREW_IN, at + FLY);
    });
  }

  /** Screws a nut down to `y`, then a small settle bounce. */
  private seat(tl: gsap.core.Timeline, nut: Mesh, from: Pose, y: number, duration: number, at: number): void {
    this.screw(tl, nut, from, y, duration, 'power1.in', at);
    tl.fromTo(nut.position, { y }, { keyframes: { y: [y + 0.035, y] }, duration: SEAT, ease: 'none' }, at + duration);
  }

  /** Vertical travel along the thread with matching rotation. Returns the end pose. */
  private screw(tl: gsap.core.Timeline, nut: Mesh, from: Pose, y: number, duration: number, ease: string, at: number): Pose {
    const r = from.r + (y - from.y) * SCREW;
    tl.fromTo(nut.position, { y: from.y }, { y, duration, ease }, at);
    tl.fromTo(nut.rotation, { y: from.r }, { y: r, duration, ease }, at);
    return { ...from, y, r };
  }
}
