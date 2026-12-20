// Sunset Drift's trackside dressing: tyre walls, a grandstand with a cheering crowd, bunting, flags, billboards, a beach
// with umbrellas, a lighthouse, balloons and gulls. Display only; placed from the track so every seed looks dressed.
import {
  AdditiveBlending, BoxGeometry, CapsuleGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, Group, InstancedMesh,
  Float32BufferAttribute, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry, SphereGeometry, TorusGeometry, Vector3,
  type BufferGeometry,
} from 'three';
import type { Track } from './core/track.ts';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RAIL_AT } from './coast/world.ts';
import { canvasTex } from './props.ts';

export interface Ground {
  rnd: () => number;
  /** Ground height at sim (x, y). */
  hAt: (x: number, y: number) => number;
  /** Distance from sim (x, y) to the track's centre line. */
  dist: (x: number, y: number) => number;
  inside: (x: number, y: number) => boolean;
  water: number;
}

const PALETTE = [0xd7263d, 0x1b6fd8, 0xf2b705, 0x22a052, 0xf26b1d, 0x7b3fe4, 0xff6fae, 0x18b6a8];
const o = new Object3D();
const FUR = [0xb07a4a, 0xe9dcc8, 0x6b4a33, 0xd9a066, 0x8c8c94, 0xf2efe9, 0x3b3434];

function fanBody(): BufferGeometry {
  const arm = (s: number) => new CapsuleGeometry(0.065, 0.36, 3, 6).rotateZ(-s * 0.45).translate(s * 0.27, 0.3, 0.02);
  return mergeGeometries([new CapsuleGeometry(0.2, 0.26, 4, 8).scale(1, 1, 0.8), arm(1), arm(-1)]);
}

function fanHead(): BufferGeometry {
  const tint = (geo: BufferGeometry, v: number) =>
    geo.setAttribute('color', new Float32BufferAttribute(new Array(geo.attributes.position.count * 3).fill(v), 3));
  const ear = (s: number) => tint(new SphereGeometry(0.075, 8, 6).scale(1, 1, 0.6).translate(s * 0.15, 0.72, 0), 1);
  const eye = (s: number) => tint(new SphereGeometry(0.03, 6, 4).translate(s * 0.08, 0.57, -0.18), 0.04);
  return mergeGeometries([tint(new SphereGeometry(0.2, 12, 10).translate(0, 0.52, 0), 1), ear(1), ear(-1), eye(1), eye(-1),
    tint(new SphereGeometry(0.08, 8, 6).scale(1, 0.75, 0.7).translate(0, 0.47, -0.17), 1.25)]);
}
const at = (t: Track, i: number, off: number) => ({ x: t.x[i] - t.ty[i] * off, y: t.y[i] + t.tx[i] * off });
/** Signed bend over a few points: positive turns left. */
function bend(t: Track, i: number, span = 6): number {
  const a = (i - span + t.n) % t.n;
  const b = (i + span) % t.n;
  return t.tx[a] * t.ty[b] - t.ty[a] * t.tx[b];
}

/** A cloth that waves along x (its free end at +x), via a small vertex shader patch. */
function waving(mat: MeshStandardMaterial, time: { value: number }, amp: number): MeshStandardMaterial {
  mat.onBeforeCompile = (s) => {
    s.uniforms.time = time;
    s.vertexShader = `uniform float time;\n${s.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
      float w = clamp(position.x + 0.5, 0.0, 1.5);
      transformed.z += sin(position.x * 3.0 - time * 7.0 + position.y) * ${amp.toFixed(2)} * w;`);
  };
  return mat;
}

/** Grandstand footprint (34 × 9 m, its back away from the track) clear of the whole road: start line first, outer side first. */
function standSpot(t: Track, edge: number, outer: number): { mid: number; side: number; off: number } | null {
  const clear = (edge + 1.5) ** 2;
  for (const off of [edge + 3, edge + 6, edge + 10]) {
    for (const side of [outer, -outer]) {
      for (let back = 14; back <= 40; back += 4) {
        const mid = t.n - back;
        const p = at(t, mid, side * off);
        // Local +x runs along the tangent, local +z away from the track.
        const [ux, uy, wx, wy] = [t.tx[mid], t.ty[mid], -t.ty[mid] * side, t.tx[mid] * side];
        let ok = true;
        for (let a = -18; a <= 18 && ok; a += 3) {
          for (let b = 0; b <= 9 && ok; b += 3) {
            const [x, y] = [p.x + ux * a + wx * b, p.y + uy * a + wy * b];
            for (let i = 0; i < t.n; i++) if ((t.x[i] - x) ** 2 + (t.y[i] - y) ** 2 < clear) { ok = false; break; }
          }
        }
        if (ok) return { mid, side, off };
      }
    }
  }
  return null;
}

export class Decor {
  readonly group = new Group();
  private time = { value: 0 };
  private crowd: InstancedMesh | null = null;
  private heads: InstancedMesh | null = null;
  private fans: { x: number; y: number; z: number; ry: number; ph: number; c: number }[] = [];
  private bunting: { mesh: InstancedMesh; pts: { p: Vector3; ry: number; ph: number }[] }[] = [];
  private beam: Group | null = null;
  private balloons: { g: Group; base: Vector3; ph: number }[] = [];
  private gulls: { g: Group; c: Vector3; r: number; ph: number; sp: number; wings: Mesh[] }[] = [];

  build(t: Track, g: Ground): void {
    this.group.clear();
    this.fans = [];
    this.bunting = [];
    this.balloons = [];
    this.gulls = [];
    this.crowd = null;
    this.heads = null;
    this.beam = null;
    const edge = t.hw + RAIL_AT;
    const outerSide = (i: number) => (g.inside(at(t, i, edge + 12).x, at(t, i, edge + 12).y) ? -1 : 1);

    // Tyre walls on the outside of the sharpest corners: stacks of red and white tyres.
    const corners: number[] = [];
    const order = Array.from({ length: t.n }, (_, i) => i).sort((a, b) => Math.abs(bend(t, b)) - Math.abs(bend(t, a)));
    for (const i of order) {
      if (corners.length >= 5 || Math.abs(bend(t, i)) < 0.35) break;
      if (corners.every((c) => Math.min(Math.abs(c - i), t.n - Math.abs(c - i)) > 30) && i > 12 && i < t.n - 12) corners.push(i);
    }
    const tyreG = new TorusGeometry(0.42, 0.2, 8, 16).rotateX(Math.PI / 2);
    const tyres = new InstancedMesh(tyreG, new MeshStandardMaterial({ roughness: 0.85 }), corners.length * 11 * 3);
    let nt = 0;
    for (const c of corners) {
      const side = bend(t, c) > 0 ? -1 : 1;
      for (let k = -5; k <= 5; k++) {
        const i = (c + k * 2 + t.n) % t.n;
        const p = at(t, i, side * (edge + 1.3));
        for (let h = 0; h < 3; h++) {
          o.position.set(p.x, g.hAt(p.x, p.y) + 0.2 + h * 0.4, -p.y);
          o.rotation.set(0, 0, 0);
          o.scale.setScalar(1);
          o.updateMatrix();
          tyres.setMatrixAt(nt, o.matrix);
          tyres.setColorAt(nt++, new Color((k + h) % 2 ? 0xf4f1ea : 0xd7263d));
        }
      }
    }
    tyres.count = nt;
    tyres.castShadow = true;
    this.group.add(tyres);

    // Grandstand just before the start line, on the outside, with a crowd that bobs and cheers.
    const spot = standSpot(t, edge, outerSide(t.n - 14));
    if (spot) {
      const { mid, side, off } = spot;
      const stand = new Group();
      const seat = new MeshStandardMaterial({ color: 0x3a4a6a, roughness: 0.8 });
      const roofMat = new MeshStandardMaterial({ map: canvasTex(256, 32, (c) => {
        for (let k = 0; k < 16; k++) {
          c.fillStyle = k % 2 ? '#f4f1ea' : '#e8622a';
          c.fillRect(k * 16, 0, 16, 32);
        }
      }), roughness: 0.6, side: DoubleSide });
      const len = 34;
      for (let s = 0; s < 5; s++) {
        const step = new Mesh(new BoxGeometry(len, 4.8 + s * 0.8, 1.6), seat);
        step.position.set(0, (0.8 + s * 0.8) / 2 - 2, s * 1.6);
        step.castShadow = step.receiveShadow = true;
        stand.add(step);
      }
      const roof = new Mesh(new PlaneGeometry(len + 2, 9), roofMat);
      roof.rotation.x = -Math.PI / 2 + 0.18;
      roof.position.set(0, 8.6, 3.4);
      roof.castShadow = true;
      stand.add(roof);
      for (const x of [-len / 2, 0, len / 2]) {
        const post = new Mesh(new CylinderGeometry(0.15, 0.15, 12.6, 8), new MeshStandardMaterial({ color: 0x8d9099, metalness: 0.6, roughness: 0.4 }));
        post.position.set(x, 2.3, 7.4);
        stand.add(post);
      }
      // Face the track: local +z points away from it.
      const p = at(t, mid, side * off);
      let base = -Infinity;
      for (const a of [-17, 0, 17]) for (const b of [0, 8]) {
        const q = { x: p.x + t.tx[mid] * a - t.ty[mid] * side * b, y: p.y + t.ty[mid] * a + t.tx[mid] * side * b };
        base = Math.max(base, g.hAt(q.x, q.y));
      }
      stand.position.set(p.x, base, -p.y);
      stand.rotation.y = Math.atan2(t.ty[mid], t.tx[mid]) + (side > 0 ? Math.PI : 0);
      this.group.add(stand);
      stand.updateMatrixWorld(true);
      const N = 5 * 44;
      this.crowd = new InstancedMesh(fanBody(), new MeshStandardMaterial({ roughness: 0.8 }), N);
      this.heads = new InstancedMesh(fanHead(), new MeshStandardMaterial({ roughness: 0.9, vertexColors: true }), N);
      const v = new Vector3();
      for (let s = 0; s < 5; s++) for (let k = 0; k < 44; k++) {
        v.set(-len / 2 + 0.6 + k * ((len - 1.2) / 43) + (g.rnd() - 0.5) * 0.3, 0.8 + s * 0.8 + 0.33, s * 1.6 + 0.2);
        stand.localToWorld(v);
        const n = this.fans.length;
        this.fans.push({ x: v.x, y: v.y, z: v.z, ry: stand.rotation.y, ph: g.rnd() * 6.28, c: n });
        this.crowd.setColorAt(n, new Color(PALETTE[Math.floor(g.rnd() * PALETTE.length)]).lerp(new Color(0xffffff), g.rnd() * 0.3));
        this.heads.setColorAt(n, new Color(FUR[Math.floor(g.rnd() * FUR.length)]));
      }
      this.crowd.castShadow = this.heads.castShadow = true;
      this.group.add(this.crowd, this.heads);
    }

    // Bunting strung across the track on a few straights, and tall flags beside it.
    const straights = Array.from({ length: t.n }, (_, i) => i)
      .filter((i) => i > 20 && i < t.n - 30 && Math.abs(bend(t, i, 10)) < 0.08)
      .filter((i, k, a) => k === 0 || i - a[k - 1] > 1);
    const picks: number[] = [];
    for (const i of straights) if (picks.every((p) => Math.abs(p - i) > 45)) picks.push(i);
    const poleMat = new MeshStandardMaterial({ color: 0xe8e4dc, roughness: 0.5 });
    const pennantG = pennant();
    for (const i of picks.slice(0, 4)) {
      const a = at(t, i, edge + 0.4);
      const b = at(t, i, -edge - 0.4);
      const H = 8;
      const z0 = t.z[i];
      for (const p of [a, b]) {
        const pole = new Mesh(new CylinderGeometry(0.09, 0.12, H + 4, 8), poleMat);
        pole.position.set(p.x, z0 + H / 2 - 2, -p.y);
        pole.castShadow = true;
        this.group.add(pole);
      }
      const count = 26;
      const mesh = new InstancedMesh(pennantG, new MeshStandardMaterial({ side: DoubleSide, roughness: 0.6 }), count);
      const pts: { p: Vector3; ry: number; ph: number }[] = [];
      const ry = Math.atan2(t.ty[i], t.tx[i]);
      for (let k = 0; k < count; k++) {
        const u = (k + 0.5) / count;
        const sag = 1.6 * 4 * u * (1 - u);
        pts.push({ p: new Vector3(a.x + (b.x - a.x) * u, z0 + H - 0.2 - sag, -(a.y + (b.y - a.y) * u)), ry, ph: k * 0.7 });
        mesh.setColorAt(k, new Color(PALETTE[k % PALETTE.length]));
      }
      this.bunting.push({ mesh, pts });
      this.group.add(mesh);
    }
    const clothMats = PALETTE.map((c) => waving(new MeshStandardMaterial({ color: c, side: DoubleSide, roughness: 0.6 }), this.time, 0.18));
    const clothG = new PlaneGeometry(1.8, 1.1, 10, 4).translate(0.9, 0, 0);
    for (let k = 0, i = 20; i < t.n - 10; i += 26, k++) {
      const side = k % 2 ? 1 : -1;
      const p = at(t, i, side * (edge + 1.4));
      const y = g.hAt(p.x, p.y);
      // A cutting wall or a drop beside the road: no flag there.
      if (Math.abs(y - t.z[i]) > 1.2) continue;
      const pole = new Mesh(new CylinderGeometry(0.06, 0.08, 9, 6), poleMat);
      pole.position.set(p.x, y + 2.5, -p.y);
      const flag = new Mesh(clothG, clothMats[k % clothMats.length]);
      flag.position.set(p.x, y + 6.3, -p.y);
      flag.rotation.y = Math.atan2(t.ty[i], t.tx[i]) + Math.PI;
      flag.castShadow = true;
      this.group.add(pole, flag);
    }

    // Billboards on the outside of a few straights.
    const boards = ['PLUSH GP', 'SUNSET CUP', 'DRIFT!', 'GO GO GO', 'COAST 500'];
    picks.slice(0, 5).forEach((i0, k) => {
      const i = (i0 + 12) % t.n;
      const side = outerSide(i);
      const p = at(t, i, side * (edge + 7));
      const tex = canvasTex(512, 160, (c) => {
        const gr = c.createLinearGradient(0, 0, 512, 160);
        gr.addColorStop(0, '#' + PALETTE[k % 8].toString(16).padStart(6, '0'));
        gr.addColorStop(1, '#' + PALETTE[(k + 3) % 8].toString(16).padStart(6, '0'));
        c.fillStyle = gr;
        c.fillRect(0, 0, 512, 160);
        c.fillStyle = '#fff';
        c.font = 'italic 900 92px "Be Vietnam Pro", system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.shadowColor = 'rgba(0,0,0,0.35)';
        c.shadowOffsetY = 6;
        const w = c.measureText(boards[k]).width;
        if (w > 440) c.font = `italic 900 ${Math.floor((92 * 440) / w)}px "Be Vietnam Pro", system-ui, sans-serif`;
        c.fillText(boards[k], 256, 86);
        c.shadowColor = 'transparent';
        c.lineWidth = 10;
        c.strokeStyle = 'rgba(255,255,255,0.85)';
        c.strokeRect(5, 5, 502, 150);
      }, false);
      const board = new Group();
      const face = new Mesh(new BoxGeometry(9, 2.8, 0.25), [poleMat, poleMat, poleMat, poleMat, new MeshStandardMaterial({ map: tex, roughness: 0.5 }), poleMat]);
      face.position.y = 3.4;
      face.castShadow = true;
      for (const x of [-3.5, 3.5]) {
        const leg = new Mesh(new BoxGeometry(0.25, 5.2, 0.25), poleMat);
        leg.position.set(x, -0.4, 0);
        board.add(leg);
      }
      board.add(face);
      board.position.set(p.x, g.hAt(p.x, p.y), -p.y);
      // The printed face (+z) looks back at the oncoming karts.
      board.rotation.y = Math.atan2(t.ty[i], t.tx[i]) - Math.PI / 2 + side * 0.35;
      this.group.add(board);
    });

    // Beach: umbrellas and towels on the sand between the track and the sea.
    const umbTex = PALETTE.map((c) => canvasTex(128, 16, (x) => {
      for (let k = 0; k < 8; k++) {
        x.fillStyle = k % 2 ? '#f4f1ea' : '#' + c.toString(16).padStart(6, '0');
        x.fillRect(k * 16, 0, 16, 16);
      }
    }));
    const umbG = new ConeGeometry(1.8, 0.8, 16, 1, true);
    let umbrellas = 0;
    for (let tries = 0; tries < 4000 && umbrellas < 36; tries++) {
      const i = Math.floor(g.rnd() * t.n);
      const side = outerSide(i);
      const p = at(t, i, side * (edge + 10 + g.rnd() * 60));
      const h = g.hAt(p.x, p.y);
      if (h < g.water + 0.3 || h > 1.2 || g.dist(p.x, p.y) < edge + 8) continue;
      const u = new Group();
      const k = Math.floor(g.rnd() * PALETTE.length);
      const top = new Mesh(umbG, new MeshStandardMaterial({ map: umbTex[k], side: DoubleSide, roughness: 0.7 }));
      top.position.y = 2.4;
      const pole = new Mesh(new CylinderGeometry(0.04, 0.04, 2.4, 6), poleMat);
      pole.position.y = 1.2;
      const towel = new Mesh(new PlaneGeometry(1, 2), new MeshStandardMaterial({ color: PALETTE[(k + 2) % 8], roughness: 0.9 }));
      towel.rotation.x = -Math.PI / 2;
      towel.position.set(1.4, 0.15, 0.3);
      top.castShadow = true;
      u.add(top, pole, towel);
      u.position.set(p.x, h, -p.y);
      u.rotation.set((g.rnd() - 0.5) * 0.2, g.rnd() * 6.28, 0);
      this.group.add(u);
      umbrellas++;
    }

    // A lighthouse on the shore with a turning beam.
    for (let tries = 0; tries < 3000; tries++) {
      const i = Math.floor(g.rnd() * t.n);
      const side = outerSide(i);
      const p = at(t, i, side * (edge + 40 + g.rnd() * 90));
      const h = g.hAt(p.x, p.y);
      if (h < g.water + 0.5 || g.inside(p.x, p.y)) continue;
      const lh = new Group();
      const stripes = canvasTex(64, 256, (c) => {
        for (let k = 0; k < 8; k++) {
          c.fillStyle = k % 2 ? '#f4f1ea' : '#d7263d';
          c.fillRect(0, k * 32, 64, 32);
        }
      });
      const tower = new Mesh(new CylinderGeometry(1.6, 2.6, 18, 20), new MeshStandardMaterial({ map: stripes, roughness: 0.6 }));
      tower.position.y = 9;
      const room = new Mesh(new CylinderGeometry(1.7, 1.7, 2.2, 16), new MeshStandardMaterial({ color: 0xfff2c0, emissive: 0xffd36a, emissiveIntensity: 1.2 }));
      room.position.y = 19.1;
      const cap = new Mesh(new ConeGeometry(2.1, 1.8, 16), new MeshStandardMaterial({ color: 0x2b2e36, roughness: 0.5 }));
      cap.position.y = 21.1;
      tower.castShadow = cap.castShadow = true;
      this.beam = new Group();
      // Bright at the lamp, gone by the far end: additive black adds nothing.
      const fade = canvasTex(4, 128, (c) => {
        const gr = c.createLinearGradient(0, 0, 0, 128);
        gr.addColorStop(0, '#fff');
        gr.addColorStop(0.35, '#6a6a6a');
        gr.addColorStop(1, '#000');
        c.fillStyle = gr;
        c.fillRect(0, 0, 4, 128);
      }, false);
      const beamMat = new MeshBasicMaterial({ color: 0xfff0b0, map: fade, transparent: true, opacity: 0.2, blending: AdditiveBlending, depthWrite: false, side: DoubleSide });
      for (const s of [1, -1]) {
        const cone = new Mesh(new ConeGeometry(4, 40, 16, 1, true).translate(0, -20, 0).rotateZ((s * Math.PI) / 2), beamMat);
        this.beam.add(cone);
      }
      this.beam.position.y = 19.1;
      lh.add(tower, room, cap, this.beam);
      lh.position.set(p.x, h - 0.3, -p.y);
      this.group.add(lh);
      break;
    }

    // Hot-air balloons far out, drifting slowly.
    let cx = 0, cy = 0;
    for (let i = 0; i < t.n; i++) [cx, cy] = [cx + t.x[i] / t.n, cy + t.y[i] / t.n];
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + g.rnd();
      const r = 180 + g.rnd() * 220;
      const b = new Group();
      const tex = canvasTex(256, 64, (c) => {
        for (let s = 0; s < 8; s++) {
          c.fillStyle = s % 2 ? '#fff4e0' : '#' + PALETTE[(k + s) % 8].toString(16).padStart(6, '0');
          c.fillRect(s * 32, 0, 32, 64);
        }
      });
      const env = new Mesh(new SphereGeometry(6, 20, 14), new MeshStandardMaterial({ map: tex, roughness: 0.6 }));
      env.scale.y = 1.2;
      const basket = new Mesh(new BoxGeometry(1.8, 1.4, 1.8), new MeshStandardMaterial({ color: 0x8b5a2b, roughness: 0.9 }));
      basket.position.y = -9;
      b.add(env, basket);
      const base = new Vector3(cx + Math.cos(a) * r, 50 + g.rnd() * 60, -(cy + Math.sin(a) * r));
      b.position.copy(base);
      this.balloons.push({ g: b, base, ph: g.rnd() * 6.28 });
      this.group.add(b);
    }

    // Gulls circling over the beach.
    const gullMat = new MeshStandardMaterial({ color: 0xf4f1ea, side: DoubleSide, roughness: 0.8 });
    const wingG = new PlaneGeometry(1.1, 0.35).translate(0.55, 0, 0);
    for (let k = 0; k < 12; k++) {
      const i = Math.floor(g.rnd() * t.n);
      const p = at(t, i, outerSide(i) * (edge + 30 + g.rnd() * 40));
      const gull = new Group();
      const wings = [1, -1].map((s) => {
        const w = new Mesh(wingG, gullMat);
        w.rotation.x = -Math.PI / 2;
        w.scale.x = s;
        gull.add(w);
        return w;
      });
      const body = new Mesh(new CapsuleGeometry(0.12, 0.5, 2, 6).rotateX(Math.PI / 2), gullMat);
      gull.add(body);
      this.gulls.push({ g: gull, c: new Vector3(p.x, 14 + g.rnd() * 14, -p.y), r: 8 + g.rnd() * 14, ph: g.rnd() * 6.28, sp: 0.25 + g.rnd() * 0.25, wings });
      this.group.add(gull);
    }
  }

  update(now: number): void {
    const s = now / 1000;
    this.time.value = s;
    if (this.crowd) {
      for (const f of this.fans) {
        const hop = Math.max(0, Math.sin(s * 5 + f.ph)) * 0.25;
        o.position.set(f.x, f.y + hop, f.z);
        o.rotation.set(0, f.ry, Math.sin(s * 3 + f.ph) * 0.12);
        o.scale.setScalar(1);
        o.updateMatrix();
        this.crowd.setMatrixAt(f.c, o.matrix);
        this.heads!.setMatrixAt(f.c, o.matrix);
      }
      this.crowd.instanceMatrix.needsUpdate = this.heads!.instanceMatrix.needsUpdate = true;
    }
    for (const b of this.bunting) {
      b.pts.forEach((q, k) => {
        o.position.copy(q.p);
        o.rotation.set(Math.sin(s * 4 + q.ph) * 0.35, q.ry, 0);
        o.scale.setScalar(1);
        o.updateMatrix();
        b.mesh.setMatrixAt(k, o.matrix);
      });
      b.mesh.instanceMatrix.needsUpdate = true;
    }
    if (this.beam) this.beam.rotation.y = s * 0.9;
    for (const b of this.balloons) {
      b.g.position.set(b.base.x + Math.sin(s * 0.05 + b.ph) * 30, b.base.y + Math.sin(s * 0.4 + b.ph) * 2, b.base.z + Math.cos(s * 0.04 + b.ph) * 30);
    }
    for (const q of this.gulls) {
      const a = s * q.sp + q.ph;
      q.g.position.set(q.c.x + Math.cos(a) * q.r, q.c.y + Math.sin(a * 2) * 1.5, q.c.z + Math.sin(a) * q.r);
      q.g.rotation.set(0, -a, Math.sin(a) * 0.3);
      const flap = Math.sin(s * 9 + q.ph) * 0.5;
      q.wings[0].rotation.y = flap;
      q.wings[1].rotation.y = -flap;
    }
  }
}

/** A pennant: a downward-pointing triangle hanging from its top edge. */
function pennant(): BufferGeometry {
  const p = new PlaneGeometry(0.7, 0.9, 1, 1);
  const pos = p.attributes.position;
  pos.setXYZ(2, 0, -0.45, 0);
  pos.setXYZ(3, 0, -0.45, 0);
  p.translate(0, -0.45, 0);
  p.computeVertexNormals();
  return p;
}
