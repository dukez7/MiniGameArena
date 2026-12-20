import {
  AdditiveBlending, CylinderGeometry, DoubleSide, Group, InstancedMesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, PlaneGeometry,
  type Material,
} from 'three';
import { EDGE } from './core/sim.ts';
import { isGap, RAMP_LEN, turnAt, type Track } from './core/track.ts';
import { RAIL_AT } from './coast/world.ts';
import { canvasTex } from './props.ts';

/** Smoothed turn (sum of the per-point turn over ±HALF points, left positive). */
const HALF = 4;
/** A corner needs this much turn over (2·HALF+1) points to get boards. */
const SHARP = 0.32;
/** One board every EVERY points through a corner. */
const EVERY = 4;

/** Chevrons pointing right on a rounded board; `space`: glowing outlines on a dark glass panel. */
function boardTex(space: boolean) {
  return canvasTex(256, 160, (g) => {
    const r = 26;
    g.beginPath();
    g.roundRect(6, 6, 244, 148, r);
    g.fillStyle = space ? 'rgba(18,14,40,0.72)' : '#d8402a';
    g.fill();
    g.lineWidth = space ? 6 : 8;
    g.strokeStyle = space ? 'rgba(120,235,255,0.9)' : '#fff3e6';
    g.stroke();
    g.lineCap = g.lineJoin = 'round';
    g.lineWidth = 26;
    g.strokeStyle = space ? '#8ff3ff' : '#ffffff';
    for (const x of [70, 140]) {
      g.beginPath();
      g.moveTo(x, 40);
      g.lineTo(x + 42, 80);
      g.lineTo(x, 120);
      g.stroke();
    }
  }, false);
}

/** Chevron boards on the outside of every sharp corner, facing the karts coming in and pointing the way the road turns. */
export function turnSigns(t: Track): Group {
  const n = t.n;
  const turn = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let k = -HALF; k <= HALF; k++) turn[i] += turnAt(t, i + k);
  const spots: { i: number; side: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (Math.abs(turn[i]) < SHARP || i % EVERY) continue;
    // Keep the start line and the jumps clear.
    if (i < 6 || i > n - 4) continue;
    if (t.ramps.some((r) => (i - r + n) % n <= RAMP_LEN + 6) || isGap(t, i)) continue;
    spots.push({ i, side: turn[i] > 0 ? -1 : 1 });
  }

  const group = new Group();
  const tex = boardTex(t.space);
  const mat: Material = t.space
    ? new MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: DoubleSide })
    : new MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.35, roughness: 0.6, side: DoubleSide });
  const W = t.space ? 2.2 : 2.4;
  const boards = new InstancedMesh(new PlaneGeometry(W, W * 0.625), mat, spots.length);
  const glow = t.space
    ? new InstancedMesh(new PlaneGeometry(W * 1.25, W * 0.85), new MeshBasicMaterial({ map: tex, color: 0x3fdcff, transparent: true, opacity: 0.35, depthWrite: false, blending: AdditiveBlending, side: DoubleSide }), spots.length)
    : null;
  const posts = t.space ? null : new InstancedMesh(new CylinderGeometry(0.06, 0.06, 5.2, 8).translate(0, -0.4, 0), new MeshStandardMaterial({ color: 0x8d9099, metalness: 0.7, roughness: 0.4 }), spots.length * 2);
  const o = new Object3D();
  spots.forEach(({ i, side }, k) => {
    const off = side * (t.space ? t.hw + EDGE + 1.2 : t.hw + RAIL_AT + 0.7);
    const [x, z] = [t.x[i] - t.ty[i] * off, -(t.y[i] + t.tx[i] * off)];
    const yaw = Math.atan2(-t.tx[i], t.ty[i]);
    // Space boards hover; coast boards stand on two posts.
    const y = t.z[i] + (t.space ? 1.6 : 2.1);
    o.position.set(x, y, z);
    o.rotation.set(0, yaw, 0);
    // The texture points right as seen by the driver: a left turn (board on the right) mirrors it.
    o.scale.set(side < 0 ? -1 : 1, 1, 1);
    o.updateMatrix();
    boards.setMatrixAt(k, o.matrix);
    glow?.setMatrixAt(k, o.matrix);
    if (posts) {
      for (const d of [-0.8, 0.8]) {
        o.position.set(x + Math.cos(yaw) * d, t.z[i] - 0.1, z - Math.sin(yaw) * d);
        o.scale.set(1, 1, 1);
        o.updateMatrix();
        posts.setMatrixAt(k * 2 + (d > 0 ? 1 : 0), o.matrix);
      }
    }
  });
  boards.castShadow = !t.space;
  group.add(boards);
  if (glow) group.add(glow);
  if (posts) {
    posts.castShadow = true;
    group.add(posts);
  }
  return group;
}
