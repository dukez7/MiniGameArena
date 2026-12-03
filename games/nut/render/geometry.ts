import {
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  ExtrudeGeometry,
  Path,
  Shape,
  SphereGeometry,
  TubeGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const NUT_HEIGHT = 0.42;
/** Circumradius of the hexagonal nut. */
export const NUT_RADIUS = 0.55;
export const NUT_HOLE = 0.25;
export const BOLT_RADIUS = 0.2;
/** Full turns a nut makes while travelling one nut height along the thread. */
export const TURNS_PER_NUT = 1.5;
/** Height of the bolt head the nuts rest on. */
export const HEAD_HEIGHT = 0.26;
export const HEAD_RADIUS = 0.5;

/** Length of the threaded shaft above the head: room for `cap` nuts plus one nut of clearance. */
export function boltHeight(cap: number): number {
  return (cap + 1) * NUT_HEIGHT;
}

/** Y of the center of the nut at stack index `index` (0 = bottom). */
export function slotY(index: number): number {
  return HEAD_HEIGHT + NUT_HEIGHT * (index + 0.5);
}

/** Y of the center of a nut hovering just above the bolt tip. */
export function hoverY(cap: number, offset = 0): number {
  return HEAD_HEIGHT + boltHeight(cap) + NUT_HEIGHT * (0.7 + offset);
}

function hexShape(r: number): Shape {
  const s = new Shape();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) s.moveTo(x, y);
    else s.lineTo(x, y);
  }
  s.closePath();
  return s;
}

/** Hexagonal nut with a round hole, axis along Y, centered at the origin. */
export function createNutGeometry(): BufferGeometry {
  const bevel = 0.05;
  const shape = hexShape(NUT_RADIUS - bevel);
  const hole = new Path();
  hole.absarc(0, 0, NUT_HOLE, 0, Math.PI * 2, true);
  shape.holes.push(hole);
  const g = new ExtrudeGeometry(shape, {
    depth: NUT_HEIGHT - bevel * 2 - 0.02,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 24,
  });
  g.rotateX(-Math.PI / 2);
  g.center();
  g.computeVertexNormals();
  return g;
}

/** Bolt: hexagonal head, threaded shaft and rounded tip, standing on y = 0. */
export function createBoltGeometry(cap: number): BufferGeometry {
  const h = boltHeight(cap);
  const head = new CylinderGeometry(HEAD_RADIUS, HEAD_RADIUS * 1.04, HEAD_HEIGHT, 6, 1);
  head.translate(0, HEAD_HEIGHT / 2, 0);

  const core = new CylinderGeometry(BOLT_RADIUS * 0.82, BOLT_RADIUS * 0.82, h, 24, 1, true);
  core.translate(0, HEAD_HEIGHT + h / 2, 0);

  const tip = new SphereGeometry(BOLT_RADIUS * 0.82, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
  tip.translate(0, HEAD_HEIGHT + h, 0);

  // Helical thread: pitch matches the screw motion (one nut height per TURNS_PER_NUT turns).
  const pitch = NUT_HEIGHT / TURNS_PER_NUT;
  const turns = (h - 0.08) / pitch;
  const pts: Vector3[] = [];
  const steps = Math.ceil(turns * 24);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = t * turns * Math.PI * 2;
    pts.push(
      new Vector3(Math.cos(a) * BOLT_RADIUS * 0.86, HEAD_HEIGHT + 0.04 + t * turns * pitch, Math.sin(a) * BOLT_RADIUS * 0.86),
    );
  }
  const thread = new TubeGeometry(new CatmullRomCurve3(pts), steps, 0.045, 6, false);

  // Keep each part's own smooth normals; uvs are unused and differ between parts.
  const parts = [head, core, tip, thread];
  for (const p of parts) p.deleteAttribute('uv');
  return mergeGeometries(parts)!;
}
