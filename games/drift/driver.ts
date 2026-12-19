// Sculpted cartoon drivers: baked head/body meshes with shell fur, plus eyes, lids, brows and mouths that act out a face.
import {
  BufferAttribute, BufferGeometry, CapsuleGeometry, CatmullRomCurve3, Color, ConeGeometry, CylinderGeometry, DoubleSide,
  Float32BufferAttribute, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
  QuadraticBezierCurve3, SphereGeometry, TorusGeometry, TubeGeometry, Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Expr } from './face.ts';
import { DRIVERS, type Species } from './sculpt/drivers.ts';
import { furDepth, furMaterial } from './sculpt/fur.ts';
import { meshKeys, meshUrl } from './sculpt/keys.ts';
import { decodeMesh, type Decoded } from './sculpt/mesh.ts';

const geos = new Map<string, BufferGeometry>();
const pending = new Map<string, Promise<void>>();

const toGeometry = (d: Decoded) => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(d.pos, 3));
  g.setAttribute('normal', new BufferAttribute(d.nrm, 3, true));
  g.setAttribute('color', new BufferAttribute(d.col, 3, true));
  g.setIndex(new BufferAttribute(d.idx, 1));
  g.computeBoundingSphere();
  return g;
};

/** Fetches and decodes each of `keys` once; a key whose fetch failed is tried again on the next call. */
export function loadMeshes(keys: string[]): Promise<void> {
  return Promise.all(keys.map((k) => {
    let p = pending.get(k);
    if (!p) {
      p = (async () => {
        const res = await fetch(meshUrl(k));
        if (!res.ok) throw new Error(`mesh ${k}: ${res.status}`);
        geos.set(k, toGeometry(decodeMesh(await res.arrayBuffer())));
      })();
      p.catch(() => pending.delete(k));
      pending.set(k, p);
    }
    return p;
  })).then(() => undefined);
}

export const meshesReady = (keys: string[]): boolean => keys.every((k) => geos.has(k));

export function mesh(key: string): BufferGeometry {
  const g = geos.get(key);
  if (!g) throw new Error(`mesh ${key} not loaded`);
  return g;
}

/** Tests only: a one-triangle mesh for every key, so no fetch is needed. */
export function registerTestMeshes(): void {
  for (const k of meshKeys()) {
    geos.set(k, toGeometry({ pos: new Float32Array([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0]), nrm: new Int8Array(9).fill(64), col: new Uint8Array(9).fill(255), idx: new Uint16Array([0, 1, 2]) }));
  }
}

type Mouth = 'smirk' | 'grit' | 'grin' | 'oh' | 'laugh';
interface Face { lash?: 'squeeze' | 'happy'; up: [number, number]; low: [number, number]; brow: [[number, number], [number, number]]; small: boolean; mouth: Mouth }

/** Upper lid [droop, slant], lower lid [droop, slant], brow [height, angle] left and right, small pupils, mouth. */
export const EXPR: Record<Expr, Face> = {
  race: { up: [0.2, 0.42], low: [-0.42, 0.2], brow: [[1.3, 0.5], [1.3, 0.5]], small: false, mouth: 'smirk' },
  bump: { lash: 'squeeze', up: [0.98, 0.1], low: [0.05, 0], brow: [[1.5, -0.45], [1.5, -0.45]], small: false, mouth: 'grit' },
  item: { up: [0.32, 0.3], low: [-0.2, 0.25], brow: [[1.25, 0.6], [1.7, -0.2]], small: false, mouth: 'grin' },
  hit: { up: [-0.55, 0], low: [-0.85, 0], brow: [[1.8, -0.25], [1.8, -0.25]], small: true, mouth: 'oh' },
  finish: { lash: 'happy', up: [0.97, -0.25], low: [0.08, 0], brow: [[1.6, -0.15], [1.6, -0.15]], small: false, mouth: 'laugh' },
};

// Lids are fixed sphere caps of these angles, turned about the eye's z axis so their front edge sits where a cap of
// angle π(0.3 + 0.35 droop), tilted 0.35 forward, would end: the prototype's look without rebuilding geometry.
const UP_CAP = Math.PI * 0.65, LOW_CAP = Math.PI * 0.33;
export const lidTurn = (droop: number, upper: boolean): number => {
  const a = Math.max(0, Math.PI * (0.3 + 0.35 * droop));
  return upper ? -(0.35 + a - UP_CAP) : 0.35 + a - LOW_CAP;
};

const vn = (x: number, y: number, z: number) => { const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - Math.floor(s); };
const sst = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const eyeGeos = new Map<string, SphereGeometry>();

/** A glossy eye painted by angle from +x (iris, pupil, sclera), so it aims by rotation. */
function eyeGeometry(s: Species, r: number, iris: number, ring: number, slit: boolean, pupil: number): SphereGeometry {
  const key = `${s}-${pupil}`;
  const hit = eyeGeos.get(key);
  if (hit) return hit;
  const g = new SphereGeometry(r, 48, 32);
  const p = g.attributes.position, col: number[] = [], c = new Color();
  const I = new Color(iris), R = new Color(ring), P = new Color(0x050507), S = new Color(0xf1ece4);
  for (let i = 0; i < p.count; i++) {
    const a = Math.acos(Math.max(-1, Math.min(1, p.getX(i) / r)));
    if (slit ? a < 0.9 && Math.abs(p.getZ(i)) < r * (pupil / 4.2 + 0.25 * Math.max(0, 0.6 - a)) : a < pupil) c.copy(P);
    else if (a < 0.95) {
      const t = (a - 0.42) / 0.53;
      c.copy(I).lerp(R, sst(0.55, 1, t));
      c.multiplyScalar(0.75 + 0.5 * vn(Math.round(Math.atan2(p.getZ(i), p.getY(i)) * 30), 1, 2) * (1 - t));
    } else c.copy(S);
    col.push(c.r, c.g, c.b);
  }
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  eyeGeos.set(key, g);
  return g;
}

/** `detail(f)`: draw f (0..1) of the fur shells, spread over the same fur length. */
export interface Driver { root: Group; head: Group; set(e: Expr): void; update(dt: number): void; detail(f: number): void }

interface Side { z: number; normal: Mesh; small: Mesh; brow: Mesh; glint: Mesh; up: Mesh; low: Mesh; lash: Record<'squeeze' | 'happy', Mesh> }

/** One seated driver: hips at the origin, facing +x; hands reach `WHEEL_AT`. */
export function makeDriver(s: Species, o: { lod: 'hi' | 'lo'; shells: number }): Driver {
  const d = DRIVERS[s];
  const lo = o.lod === 'lo' ? '-lo' : '';
  const root = new Group(), head = new Group();
  head.position.set(0.03, 0.9, 0);
  root.add(head);
  const skinMat = d.skin
    ? new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.48, sheen: 0.6, sheenRoughness: 0.4, sheenColor: new Color(d.sheen ?? 0xd8ffb0), clearcoat: 0.25, clearcoatRoughness: 0.35 })
    : furMaterial(d.furLen, o.shells, d.light);
  const n = d.skin ? 1 : o.shells;
  const coats: InstancedMesh[] = [];
  const coat = (g: BufferGeometry) => {
    const m = new InstancedMesh(g, skinMat, n);
    const id = new Matrix4();
    for (let i = 0; i < n; i++) m.setMatrixAt(i, id);
    m.frustumCulled = false;
    if (!d.skin) m.customDepthMaterial = furDepth();
    coats.push(m);
    return m;
  };
  head.add(coat(mesh(`${s}-head${lo}`)));
  root.add(coat(mesh(`${s}-body${lo}`)));

  const lidMat = new MeshPhysicalMaterial({ color: new Color(d.fur).multiplyScalar(d.skin ? 0.9 : 0.5), roughness: d.skin ? 0.5 : 0.95, sheen: d.skin ? 0.4 : 1, sheenColor: new Color(d.fur), sheenRoughness: 0.6, clearcoat: d.skin ? 0.2 : 0 });
  const browMat = new MeshPhysicalMaterial({ color: d.brow ?? new Color(d.fur).multiplyScalar(0.45), roughness: 0.8, sheen: 0.8, sheenColor: new Color(d.fur) });
  const eyeMat = new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.02 });
  const lineMat = new MeshStandardMaterial({ color: 0x2a1210, roughness: 0.6 });
  const glintMat = new MeshBasicMaterial({ color: 0xffffff });
  const r = d.eyes.r;
  const upGeo = new SphereGeometry(r * 1.12, 40, 20, 0, Math.PI * 2, 0, UP_CAP);
  const lowGeo = new SphereGeometry(r * 1.1, 40, 20, 0, Math.PI * 2, Math.PI - LOW_CAP, LOW_CAP);
  const lashGeo = (kind: 'squeeze' | 'happy', z: number) => {
    const R = r * 1.17;
    const [a, b, c] = kind === 'happy' ? [[-0.2, 0.85], [0.75, 0], [-0.2, -0.85]] : [[0.6, 0.8], [0, -0.7], [-0.6, 0.8]];
    const pts: Vector3[] = [];
    // Walk the two strokes in the eye's face plane and lay every point on the lid's surface.
    for (let i = 0; i <= 20; i++) {
      const t = i / 20, [p0, p1] = t < 0.5 ? [a, b] : [b, c], u = t < 0.5 ? t * 2 : t * 2 - 1;
      const yy = (p0[0] + (p1[0] - p0[0]) * u) * r, z2 = (p0[1] + (p1[1] - p0[1]) * u) * z * r;
      pts.push(new Vector3(Math.sqrt(Math.max(0, R * R - yy * yy - z2 * z2)), yy, z2));
    }
    return new TubeGeometry(new CatmullRomCurve3(pts, false, kind === 'happy' ? 'centripetal' : 'catmullrom', 0.1), 48, 0.0095, 8);
  };
  const sides: Side[] = [];
  for (const z of [-1, 1]) {
    const g = new Group();
    g.position.set(...d.eyes.at); g.position.z *= z;
    g.rotation.y = -z * 0.22;
    const normal = new Mesh(eyeGeometry(s, r, d.iris, d.ring, d.slit, 0.42), eyeMat);
    const small = new Mesh(eyeGeometry(s, r, d.iris, d.ring, d.slit, 0.2), eyeMat);
    normal.rotation.y = small.rotation.y = z * 0.05;
    const brow = new Mesh(new CapsuleGeometry(0.016, 0.085, 6, 14).rotateX(Math.PI / 2), browMat);
    brow.scale.set(0.8, 0.75, 1);
    const glint = new Mesh(new SphereGeometry(r * 0.16, 12, 8), glintMat);
    glint.position.set(r * 0.93, r * 0.12, -z * r * 0.25);
    const up = new Mesh(upGeo, lidMat), low = new Mesh(lowGeo, lidMat);
    up.name = 'lidUp'; low.name = 'lidLow';
    up.rotation.order = low.rotation.order = 'XZY';
    const lash = { squeeze: new Mesh(lashGeo('squeeze', z), lineMat), happy: new Mesh(lashGeo('happy', z), lineMat) };
    g.add(normal, small, brow, glint, up, low, lash.squeeze, lash.happy);
    head.add(g);
    sides.push({ z, normal, small, brow, glint, up, low, lash });
  }

  // Mouths: a curved line when shut; a dark opening (with a tongue when laughing) when open.
  const mouths = new Map<Mouth, Group>();
  if (d.mouth) {
    const [mx, my, W, tilt, wrap] = d.mouth;
    const mouth = new Group();
    // Past the outer fur shell (furLen out), or the strands cover the lips and teeth.
    mouth.position.set(mx + d.furLen * 1.15, my, 0);
    mouth.rotation.z = tilt ?? -0.25;
    head.add(mouth);
    const holeMat = new MeshPhysicalMaterial({ color: 0x3e0c12, roughness: 0.6 });
    const tongueMat = new MeshPhysicalMaterial({ color: 0xe0606e, roughness: 0.45, clearcoat: 0.3 });
    const line = (l: number, c: number, rr: number) => {
      const g = new Group();
      g.add(new Mesh(new TubeGeometry(new QuadraticBezierCurve3(new Vector3(0, l, -W), new Vector3(0.006, c, 0), new Vector3(0, rr, W)), 24, 0.0065, 8), lineMat));
      return g;
    };
    const open = (tall: number, w: number, f: { tongue?: boolean; flatTop?: boolean } = {}) => {
      const g = new Group();
      // A snout mouth sits on a short jaw.
      const h = wrap ? tall * 0.7 : tall;
      const hole = new Mesh(new SphereGeometry(1, 32, 20, 0, Math.PI * 2, 0, f.flatTop ? Math.PI / 2 : Math.PI), holeMat);
      hole.scale.set(0.0015, h, w);
      if (f.flatTop) { hole.rotation.x = Math.PI; hole.position.y = h * 0.35; }
      hole.name = 'hole';
      g.add(hole);
      if (f.tongue) {
        const t = new Mesh(new SphereGeometry(1, 20, 12), tongueMat);
        t.scale.set(0.012, h * 0.4, w * 0.55);
        t.position.set(0.004, f.flatTop ? -h * 0.4 : -h * 0.5, 0);
        g.add(t);
      }
      return g;
    };
    const lift = (g: Group, y: number) => { g.position.y = y; return g; };
    mouths.set('smirk', line(0, -0.008, 0.03));
    mouths.set('grit', open(0.03, W * 0.9));
    mouths.set('grin', lift(open(0.05, W * 1.05, { flatTop: true }), 0.01));
    mouths.set('oh', open(0.05, W * 0.5));
    mouths.set('laugh', lift(open(0.075, W * 1.1, { tongue: true, flatTop: true }), 0.02));
    mouth.updateMatrix();
    for (const [k, g] of mouths) { g.name = `mouth-${k}`; mouth.add(g); drape(s, mouth.matrix, g); }
  }

  if (d.nose) {
    const nm = new Mesh(mesh(`${s}-nose`), new MeshPhysicalMaterial({ vertexColors: true, roughness: d.nose.soft ? 0.45 : 0.32, clearcoat: d.nose.soft ? 0.3 : 0.8, clearcoatRoughness: 0.15 }));
    nm.position.set(...d.nose.at);
    head.add(nm);
  }
  accessory(s, root, head);

  const cur = structuredClone(EXPR.race);
  let target: Expr = 'race', prog = 1;
  const pose = () => {
    for (const sd of sides) {
      const { z } = sd;
      sd.up.rotation.set(-z * cur.up[1], 0, lidTurn(cur.up[0], true));
      sd.low.rotation.set(z * cur.low[1], 0, lidTurn(cur.low[0], false));
      const [bh, ba] = cur.brow[z < 0 ? 0 : 1];
      sd.brow.position.set(r * 0.55, r * bh, z * r * 0.1);
      sd.brow.rotation.set(-z * ba, 0, 0.25);
      sd.glint.visible = cur.up[0] < 0.9;
    }
  };
  const swap = (x: Face) => {
    for (const sd of sides) {
      sd.normal.visible = !x.small; sd.small.visible = x.small;
      sd.lash.squeeze.visible = x.lash === 'squeeze'; sd.lash.happy.visible = x.lash === 'happy';
    }
    for (const [k, g] of mouths) g.visible = k === x.mouth;
  };
  pose();
  swap(EXPR.race);
  return {
    root, head,
    set(e) { if (e !== target) { target = e; prog = 0; } },
    detail(f) {
      const c = Math.max(1, Math.min(n, Math.round(n * f)));
      for (const m of coats) m.count = c;
      if (skinMat.userData.shells) skinMat.userData.shells.value = c;
    },
    update(dt) {
      const k = Math.min(1, dt * 12), x = EXPR[target];
      const ease = (a: number[], b: readonly number[]) => { for (let i = 0; i < a.length; i++) a[i] += (b[i] - a[i]) * k; };
      ease(cur.up, x.up); ease(cur.low, x.low); ease(cur.brow[0], x.brow[0]); ease(cur.brow[1], x.brow[1]);
      pose();
      // Mouth, lashes and pupils swap halfway through the ease, while the lids are already moving.
      const was = prog;
      prog += (1 - prog) * k;
      if (was < 0.5 && prog >= 0.5) swap(x);
    },
  };
}

const faces = new Map<Species, Map<number, Float32Array>>();
/**
 * Bends a mouth part onto the face. The mouth is drawn on a plane (x = out of the face), or on a cylinder of radius
 * `wrap` round its y axis for a narrow snout. Each sheet point (y, z) is cast along the sheet's normal onto the face
 * just outside the fur (nearest face point if the ray slips past the snout), and x becomes the distance along the
 * face normal there.
 */
function drape(s: Species, M: Matrix4, g: Group): void {
  const d = DRIVERS[s], at = d.furLen * 1.15 + 0.002, G = 0.004, E = 0.001, R = d.mouth?.[4] ?? 0;
  const back = M.clone().invert(), turn = new Matrix4().extractRotation(back), out = new Matrix4().extractRotation(M);
  const p = new Vector3(), n = new Vector3(), o = new Vector3(), dir = new Vector3();
  const f = (x: number, y: number, z: number) => d.head([x, y, z]) - at;
  const grad = () => n.set(
    f(p.x + E, p.y, p.z) - f(p.x - E, p.y, p.z), f(p.x, p.y + E, p.z) - f(p.x, p.y - E, p.z), f(p.x, p.y, p.z + E) - f(p.x, p.y, p.z - E),
  ).normalize();
  let memo = faces.get(s);
  if (!memo) faces.set(s, (memo = new Map()));
  const raw = (iy: number, iz: number): Float32Array => {
    const key = (iy + 500) * 1000 + iz + 500;
    let v = memo.get(key);
    if (v) return v;
    const y = iy * G, z = iz * G, a = R ? z / R : 0;
    dir.set(R ? Math.cos(a) : 1, 0, R ? Math.sin(a) : 0);
    o.set(R ? -R * (1 - Math.cos(a)) : 0, y, R ? R * Math.sin(a) : z).applyMatrix4(M);
    dir.applyMatrix4(out);
    let t = -0.04;
    while (t > -0.2 && f(o.x - dir.x * t, o.y - dir.y * t, o.z - dir.z * t) < 0) t -= 0.02;
    for (let i = 0; i < 150 && t < 0.25; i++) {
      p.copy(o).addScaledVector(dir, -t);
      const e = f(p.x, p.y, p.z);
      if (e < 1e-4) break;
      t += Math.max(e * 0.8, 2e-4);
    }
    // The ray slipped past a narrow snout (or hit the cheek behind it): take the nearest face point instead.
    if (t > 0.06) {
      p.copy(o);
      for (let i = 0; i < 10; i++) {
        const e = f(p.x, p.y, p.z);
        if (Math.abs(e) < 1e-5) break;
        p.addScaledVector(grad(), -e);
      }
    }
    grad().applyMatrix4(turn);
    p.applyMatrix4(back);
    memo.set(key, (v = new Float32Array([p.x, p.y, p.z, n.x, n.y, n.z])));
    return v;
  };
  // Averaged over about 2 cm, so the mouth follows the face's shape, not each dimple (the pig's chin groove).
  const smooth = new Map<number, Float32Array>();
  const node = (iy: number, iz: number): Float32Array => {
    const key = (iy + 500) * 1000 + iz + 500;
    let v = smooth.get(key);
    if (v) return v;
    v = new Float32Array(6);
    for (let a = -1; a <= 1; a++) for (let b = -2; b <= 2; b++) { const w = raw(iy + a, iz + b); for (let k = 0; k < 6; k++) v[k] += w[k] / 15; }
    smooth.set(key, v);
    return v;
  };
  const q = new Float32Array(6), N = new Vector3();
  const sample = (y: number, z: number) => {
    const fy = y / G, fz = z / G, iy = Math.floor(fy), iz = Math.floor(fz), a = fy - iy, b = fz - iz;
    const n00 = node(iy, iz), n01 = node(iy, iz + 1), n10 = node(iy + 1, iz), n11 = node(iy + 1, iz + 1);
    for (let k = 0; k < 6; k++) q[k] = (n00[k] * (1 - b) + n01[k] * b) * (1 - a) + (n10[k] * (1 - b) + n11[k] * b) * a;
    return N.set(q[3], q[4], q[5]).normalize();
  };
  for (const m of g.children as Mesh[]) {
    m.updateMatrix();
    const geo = m.geometry.applyMatrix4(m.matrix), pos = geo.getAttribute('position');
    m.position.set(0, 0, 0); m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), nn = sample(pos.getY(i) + g.position.y, pos.getZ(i));
      pos.setXYZ(i, q[0] + nn.x * x, q[1] + nn.y * x - g.position.y, q[2] + nn.z * x);
    }
    geo.computeVertexNormals();
  }
}

/** Each species' kit: goggles, scarf, headband, earring, beak and bow tie, cap, bamboo, plasters. */
function accessory(s: Species, root: Group, head: Group): void {
  const add = (m: Mesh, parent: Group = head) => { parent.add(m); return m; };
  if (s === 'bear') {
    const kit = new Group();
    const strap = new Mesh(new TorusGeometry(0.315, 0.02, 12, 80), new MeshStandardMaterial({ color: 0x1c1d22, roughness: 0.7 }));
    strap.rotation.set(Math.PI / 2, 0.42, 0); strap.scale.set(1.0, 1.05, 1); strap.position.set(-0.02, 0.14, 0);
    kit.add(strap);
    const metal = new MeshStandardMaterial({ color: 0xb8bcc2, metalness: 1, roughness: 0.25 });
    const lens = new MeshPhysicalMaterial({ color: 0x2a1a0c, metalness: 0.2, roughness: 0.02, clearcoat: 1, iridescence: 1, iridescenceIOR: 1.6 });
    for (const z of [-1, 1]) {
      const cup = new Mesh(new CylinderGeometry(0.065, 0.07, 0.05, 40).rotateZ(Math.PI / 2), metal);
      const glass = new Mesh(new SphereGeometry(0.062, 32, 16, 0, Math.PI * 2, 0, 0.9).rotateZ(-Math.PI / 2), lens);
      glass.position.x = 0.012;
      const g = new Group(); g.add(cup, glass);
      g.position.set(0.24, 0.235, z * 0.1); g.rotation.z = 0.75; g.rotation.y = -z * 0.3;
      kit.add(g);
    }
    head.add(kit);
  }
  if (s === 'frog') {
    const red = new MeshPhysicalMaterial({ color: 0xc8202e, roughness: 0.8, sheen: 1, sheenColor: new Color(0xff8a8a) });
    const scarf = add(new Mesh(new TorusGeometry(0.235, 0.045, 16, 64), red), root);
    scarf.rotation.x = Math.PI / 2; scarf.position.set(0.0, 0.66, 0); scarf.scale.set(1.08, 1, 1);
    add(new Mesh(new SphereGeometry(0.06, 24, 16), red), root).position.set(0.24, 0.62, -0.06);
    const tail = add(new Mesh(new CapsuleGeometry(0.035, 0.14, 6, 12), red), root);
    tail.position.set(0.26, 0.53, -0.09); tail.rotation.set(0.3, 0, 0.4);
  }
  if (s === 'pig') {
    const band = add(new Mesh(new TorusGeometry(0.3, 0.035, 16, 80), new MeshPhysicalMaterial({ color: 0xd8232f, roughness: 0.9, sheen: 1, sheenColor: new Color(0xffa0a0) })));
    band.rotation.set(Math.PI / 2, 0.3, 0); band.position.set(-0.01, 0.12, 0); band.scale.set(1, 1.07, 1.3);
  }
  if (s === 'bunny') {
    const ring = add(new Mesh(new TorusGeometry(0.028, 0.006, 10, 32), new MeshStandardMaterial({ color: 0xffc94a, metalness: 1, roughness: 0.18 })));
    ring.position.set(-0.1, 0.36, 0.2); ring.rotation.set(0, 0.3, 0);
  }
  if (s === 'penguin') {
    add(new Mesh(mesh('penguin-beak'), new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.35, clearcoat: 0.6 })));
    const red = new MeshPhysicalMaterial({ color: 0xb3121f, roughness: 0.4, sheen: 1, sheenColor: new Color(0xff6070), clearcoat: 0.3 });
    const knot = add(new Mesh(new SphereGeometry(1, 20, 14), red), root);
    knot.scale.set(0.03, 0.03, 0.03); knot.position.set(0.25, 0.66, 0);
    for (const z of [-1, 1]) {
      const w = add(new Mesh(new ConeGeometry(0.05, 0.09, 24).rotateX((z * Math.PI) / 2), red), root);
      w.position.set(0.24, 0.66, z * 0.055); w.scale.set(0.55, 1, 1);
    }
  }
  if (s === 'cat') {
    const capMat = new MeshPhysicalMaterial({ color: 0x1d2a4a, roughness: 0.75, sheen: 0.6, sheenColor: new Color(0x8090c0) });
    const dome = add(new Mesh(new SphereGeometry(0.3, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), capMat));
    dome.scale.set(1.0, 0.62, 1.05); dome.position.set(-0.03, 0.13, 0); dome.rotation.z = 0.2;
    const brim = add(new Mesh(new CylinderGeometry(0.2, 0.2, 0.014, 40, 1, false, Math.PI / 2, Math.PI), capMat));
    brim.position.set(-0.27, 0.12, 0); brim.scale.set(0.9, 1, 1.15); brim.rotation.z = 0.25;
    add(new Mesh(new SphereGeometry(0.022, 16, 10), new MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }))).position.set(0, 0.31, 0);
  }
  if (s === 'panda') {
    const bamboo = new Group();
    const green = new MeshPhysicalMaterial({ color: 0x6f9c3a, roughness: 0.35, clearcoat: 0.6 });
    bamboo.add(new Mesh(new CylinderGeometry(0.012, 0.012, 0.24, 16), green));
    for (const y of [-0.05, 0.06]) { const k = new Mesh(new TorusGeometry(0.013, 0.004, 8, 16).rotateX(Math.PI / 2), green); k.position.y = y; bamboo.add(k); }
    const leaf = new Mesh(new SphereGeometry(1, 16, 8), new MeshPhysicalMaterial({ color: 0x5f9a2e, roughness: 0.5, side: DoubleSide }));
    leaf.scale.set(0.012, 0.05, 0.02); leaf.position.set(0.02, 0.12, 0); leaf.rotation.z = -0.6;
    bamboo.add(leaf);
    bamboo.position.set(0.36, -0.15, 0.1); bamboo.rotation.set(1.2, 0.2, 0.25);
    head.add(bamboo);
  }
  if (s === 'fox') {
    const tape = new MeshStandardMaterial({ color: 0xe9cfae, roughness: 0.8 });
    for (const a of [-0.55, 0.55]) {
      const b = add(new Mesh(new RoundedBoxGeometry(0.03, 0.006, 0.12, 2, 0.003), tape));
      b.position.set(0.34, 0.012, 0); b.rotation.set(0, a, -0.25);
    }
  }
}

