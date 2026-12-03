import {
  Box3,
  BufferGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  ShadowMaterial,
  TorusGeometry,
  Vector3,
} from 'three';
import type { State } from '../core/types.ts';
import {
  createBoltGeometry,
  createNutGeometry,
  boltHeight,
  HEAD_HEIGHT,
  HEAD_RADIUS,
  hoverY,
  NUT_HEIGHT,
  NUT_RADIUS,
  slotY,
} from './geometry.ts';
import { NUT_COLORS } from './palette.ts';
import type { Stage } from './Stage.ts';

export interface BoltView {
  group: Group;
  /** Invisible, generous cylinder used for picking. */
  hit: Mesh;
  /** Flat ring around the head: shows selection and completion. */
  ring: Mesh;
}

const COL_GAP = NUT_RADIUS * 2 + 0.45;
const ROW_GAP = 2.9;

let nutGeometry: BufferGeometry | null = null;
const nutMaterials = new Map<number, MeshStandardMaterial>();
const boltGeometries = new Map<number, BufferGeometry>();
const boltMaterial = new MeshStandardMaterial({ color: 0xa4abbd, metalness: 0.9, roughness: 0.32 });
const hitMaterial = new MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });

function nutMaterial(color: number): MeshStandardMaterial {
  let m = nutMaterials.get(color);
  if (!m) {
    // Saturated painted nuts with a faint glow.
    m = new MeshStandardMaterial({
      color: NUT_COLORS[color],
      metalness: 0.2,
      roughness: 0.4,
      // The white room environment would bleach the paint; keep just a little of it for sheen.
      envMapIntensity: 0.3,
      emissive: NUT_COLORS[color],
      emissiveIntensity: 0.08,
    });
    nutMaterials.set(color, m);
  }
  return m;
}

/** Splits n bolts into rows: wide screens get up to 6 per row, portrait screens up to 4. */
export function rowSizes(n: number, aspect: number): number[] {
  const maxPerRow = aspect < 0.85 ? 4 : 6;
  const rows = Math.max(1, Math.ceil(n / maxPerRow));
  const per = Math.ceil(n / rows);
  const sizes: number[] = [];
  for (let left = n; left > 0; left -= per) sizes.push(Math.min(per, left));
  return sizes;
}

/** The 3D bolts and nuts. `stacks` mirrors the logical state: stacks[i][k] is the nut at bolt i, index k. */
export class Board {
  readonly root = new Group();
  bolts: BoltView[] = [];
  stacks: Mesh[][] = [];
  cap = 4;
  private readonly stage: Stage;
  private readonly ground: Mesh;

  constructor(stage: Stage) {
    this.stage = stage;
    this.ground = new Mesh(new PlaneGeometry(60, 60), new ShadowMaterial({ opacity: 0.38 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    stage.scene.add(this.root, this.ground);
    stage.onResize = () => this.layout();
  }

  build(state: State, cap: number): void {
    this.root.clear();
    this.cap = cap;
    nutGeometry ??= createNutGeometry();
    let bg = boltGeometries.get(cap);
    if (!bg) {
      bg = createBoltGeometry(cap);
      boltGeometries.set(cap, bg);
    }
    // Only as tall as the bolt itself: a taller target would cover the bolts of the row behind it.
    const hitHeight = HEAD_HEIGHT + boltHeight(cap) + 0.15;

    this.bolts = state.map(() => {
      const group = new Group();
      const bolt = new Mesh(bg, boltMaterial);
      bolt.castShadow = true;
      bolt.receiveShadow = true;
      const hit = new Mesh(cylinderHit(hitHeight), hitMaterial);
      hit.position.y = hitHeight / 2;
      const ring = new Mesh(ringGeometry(), new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.015;
      ring.visible = false;
      group.add(bolt, hit, ring);
      this.root.add(group);
      return { group, hit, ring };
    });

    this.stacks = state.map((b) =>
      b.map((color, k) => {
        const nut = new Mesh(nutGeometry!, nutMaterial(color));
        nut.castShadow = true;
        nut.receiveShadow = true;
        nut.userData.color = color;
        nut.position.y = slotY(k);
        nut.rotation.y = (k * 0.37) % (Math.PI / 3);
        this.root.add(nut);
        return nut;
      }),
    );
    this.layout();
  }

  /** Positions bolts for the current aspect, moves nuts along (keeping their height), refits the camera. */
  layout(): void {
    const n = this.bolts.length;
    if (n === 0) return;
    const rows = rowSizes(n, this.stage.aspect);
    let i = 0;
    rows.forEach((count, r) => {
      const z = (r - (rows.length - 1) / 2) * ROW_GAP;
      for (let c = 0; c < count; c++, i++) {
        this.bolts[i].group.position.set((c - (count - 1) / 2) * COL_GAP, 0, z);
      }
    });
    this.stacks.forEach((stack, b) => {
      const p = this.bolts[b].group.position;
      for (const nut of stack) nut.position.set(p.x, nut.position.y, p.z);
    });
    const box = new Box3();
    for (const b of this.bolts) {
      const p = b.group.position;
      box.expandByPoint(new Vector3(p.x - NUT_RADIUS, 0, p.z - NUT_RADIUS));
      // Room for the tallest lifted run (cap - 1 nuts) hovering above the tip.
      box.expandByPoint(new Vector3(p.x + NUT_RADIUS, hoverY(this.cap) + (this.cap - 1.5) * NUT_HEIGHT, p.z + NUT_RADIUS));
    }
    this.stage.fit(box);
  }

  /**
   * Bolt under the client point. Hovering nuts (`lifted`: the top `count` nuts of `bolt`) count as their
   * bolt and win over anything behind them, so tapping them puts them back.
   */
  boltIndexAt(clientX: number, clientY: number, lifted: { bolt: number; count: number } | null = null): number | null {
    if (lifted) {
      const stack = this.stacks[lifted.bolt];
      if (this.stage.pick(clientX, clientY, stack.slice(stack.length - lifted.count))) return lifted.bolt;
    }
    const hit = this.stage.pick(clientX, clientY, this.bolts.map((b) => b.hit));
    if (!hit) return null;
    const i = this.bolts.findIndex((b) => b.hit === hit);
    return i < 0 ? null : i;
  }

  /** World position of bolt i's base. */
  boltPosition(i: number): Vector3 {
    return this.bolts[i].group.position.clone();
  }

  setNutsVisible(v: boolean): void {
    for (const s of this.stacks) for (const nut of s) nut.visible = v;
  }

  setSelected(i: number | null): void {
    this.bolts.forEach((b, k) => {
      if (b.ring.userData.done) return;
      b.ring.visible = k === i;
      (b.ring.material as MeshBasicMaterial).color.setHex(0xffffff);
    });
  }

  setDone(i: number, done: boolean): void {
    const ring = this.bolts[i].ring;
    ring.userData.done = done;
    ring.visible = done;
    const color = this.stacks[i][0]?.userData.color as number | undefined;
    if (done && color !== undefined) (ring.material as MeshBasicMaterial).color.setHex(NUT_COLORS[color]);
  }
}

const hitGeometries = new Map<number, BufferGeometry>();
/** Cylinder wider than a nut so bolts are easy to tap on a phone. */
function cylinderHit(height: number): BufferGeometry {
  let g = hitGeometries.get(height);
  if (!g) {
    g = new CylinderGeometry(NUT_RADIUS * 1.15, NUT_RADIUS * 1.15, height, 16);
    hitGeometries.set(height, g);
  }
  return g;
}

let ringGeo: BufferGeometry | null = null;
function ringGeometry(): BufferGeometry {
  ringGeo ??= new TorusGeometry(HEAD_RADIUS * 1.25, 0.035, 8, 48);
  return ringGeo;
}
