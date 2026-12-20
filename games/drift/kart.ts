// Tall cockpit kart with a sculpted animal driver, one animal per player slot. Display only. Local +x is forward, +z the kart's right.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, CatmullRomCurve3, CircleGeometry, Color, CylinderGeometry,
  DoubleSide, Group, LatheGeometry, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry,
  ShaderMaterial, Sprite, SpriteMaterial, SRGBColorSpace, TorusGeometry, TubeGeometry, Vector2, Vector3, type Material,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { makeDriver, mesh, type Driver } from './driver.ts';
import { newFaceMem, type Expr, type FaceMem } from './face.ts';
import { FLAME_GEO, FLAME_TIME, flameMaterial } from './flame.ts';
import { SPECIES } from './sculpt/drivers.ts';
import { FRONT, REAR, TRACK } from './sculpt/hull.ts';

export const CAR_COLORS = [0xd7263d, 0x1b6fd8, 0xf2b705, 0x22a052, 0xf26b1d, 0x7b3fe4, 0xff6fae, 0x18b6a8];
export const KART_SCALE = 1.5;
export const REAR_X = REAR * KART_SCALE;
export const REAR_Z = (TRACK + 0.09) * KART_SCALE;
const SEAT = new Vector3(-0.12, 0.4, 0);
const REAR_R = 0.14 * 1.43 * KART_SCALE;
const EXHAUST = [-1.05, 0.31] as const;

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);

function tex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

let shared: { flame: CanvasTexture; shadow: CanvasTexture; tyre: Map<number, LatheGeometry> } | null = null;
function parts() {
  shared ??= {
    flame: tex(64, 64, (g) => {
      const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,255,230,1)');
      gr.addColorStop(0.3, 'rgba(255,170,60,0.9)');
      gr.addColorStop(1, 'rgba(255,60,0,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 64, 64);
    }),
    shadow: tex(128, 64, (g) => {
      const gr = g.createRadialGradient(64, 32, 4, 64, 32, 60);
      gr.addColorStop(0, 'rgba(0,0,0,0.75)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.setTransform(1, 0, 0, 0.5, 0, 16);
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
    }),
    tyre: new Map(),
  };
  return shared;
}

function numberTex(n: number): CanvasTexture {
  return tex(256, 256, (g) => {
    g.fillStyle = '#f4f1ea';
    g.beginPath();
    g.roundRect(8, 8, 240, 240, 36);
    g.fill();
    g.fillStyle = '#111';
    g.font = '900 170px "Arial Black", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(n), 128, 140);
  });
}

type Mats = Record<'rubber' | 'rim' | 'steel' | 'chrome' | 'frame' | 'grip' | 'alu', Material>;

const tube = (pts: Vector3[], r: number, mat: Material) => new Mesh(new TubeGeometry(new CatmullRomCurve3(pts, false, 'catmullrom', 0.2), pts.length * 16, r, 12, false), mat);

/** Chunky tyre with a dark alloy rim and five spokes on each face; axis along z. */
function wheel(w: number, mats: Mats): Group {
  const R = 0.14, r = 0.078, hw = w / 2;
  const cache = parts().tyre;
  let lathe = cache.get(w);
  if (!lathe) {
    const prof = [[r, -hw], [0.118, -hw], [0.131, -hw + 0.008], [0.138, -hw + 0.022], [R, -hw + 0.04], [R, hw - 0.04], [0.138, hw - 0.022], [0.131, hw - 0.008], [0.118, hw], [r, hw]];
    lathe = new LatheGeometry(prof.map(([x, y]) => new Vector2(x, y)), 48);
    lathe.rotateX(Math.PI / 2);
    cache.set(w, lathe);
  }
  const g = new Group();
  g.add(new Mesh(lathe, mats.rubber));
  g.add(new Mesh(new CylinderGeometry(r, r, w - 0.012, 32, 1, true).rotateX(Math.PI / 2), mats.rim));
  for (const s of [-1, 1]) {
    const face = new Group();
    face.add(new Mesh(new CylinderGeometry(0.028, 0.032, 0.03, 20).rotateX(Math.PI / 2), mats.rim));
    for (let i = 0; i < 5; i++) {
      const sp = new Mesh(new RoundedBoxGeometry(0.06, 0.02, 0.012, 2, 0.005), mats.rim);
      const a = (i / 5) * Math.PI * 2;
      sp.position.set(Math.cos(a) * 0.05, Math.sin(a) * 0.05, 0);
      sp.rotation.z = a;
      face.add(sp);
    }
    face.add(new Mesh(new TorusGeometry(r - 0.004, 0.006, 8, 40), mats.rim));
    face.position.z = s * (hw - 0.02);
    g.add(face);
  }
  g.add(new Mesh(new CylinderGeometry(0.012, 0.012, w + 0.02, 6).rotateX(Math.PI / 2), mats.steel));
  return g;
}

/** The hull's mask colours (slot, white stripe, dark trim) mixed into this kart's paint; shares every other attribute. */
function paintedHull(key: string, color: number): BufferGeometry {
  const src = mesh(key), m = src.attributes.color, body = new Color(color), w = new Color(0xf3f1ec), d = new Color(0x17181c);
  const out = new Float32Array(m.count * 3);
  for (let i = 0; i < m.count; i++) {
    const r = m.getX(i), g = m.getY(i), b = m.getZ(i), s = r + g + b || 1;
    out[i * 3] = (body.r * r + w.r * g + d.r * b) / s;
    out[i * 3 + 1] = (body.g * r + w.g * g + d.g * b) / s;
    out[i * 3 + 2] = (body.b * r + w.b * g + d.b * b) / s;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', src.attributes.position);
  geo.setAttribute('normal', src.attributes.normal);
  geo.setAttribute('color', new BufferAttribute(out, 3));
  geo.setIndex(src.index);
  geo.boundingSphere = src.boundingSphere;
  return geo;
}

export interface CarView {
  root: Group;
  /** Sprung part: hull, cockpit parts and driver, in kart metres. */
  body: Group;
  driver: Driver;
  wheels: Group[];
  steer: Group[];
  wheel: Group;
  brake: MeshPhysicalMaterial;
  /** Outer and core cone per pipe. */
  flames: Mesh[];
  glows: Sprite[];
  flameK: number;
  tag?: Sprite;
  mats: Material[];
  face: FaceMem;
  slot: number;
  pitch: number;
  pitchV: number;
  roll: number;
  rollV: number;
  lean: number;
  look: number;
  lastF: number;
  spin: number;
}

const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

export function makeKart(slot: number, ghost: boolean, name?: string): CarView {
  const color = CAR_COLORS[slot % CAR_COLORS.length];
  const p = parts();
  const root = new Group();
  const kart = new Group();
  kart.scale.setScalar(KART_SCALE);
  root.add(kart);
  const body = new Group();
  kart.add(body);
  const mats: Mats = {
    rubber: new MeshStandardMaterial({ color: 0x151515, roughness: 0.85 }),
    rim: new MeshStandardMaterial({ color: 0x2b2d33, metalness: 1, roughness: 0.3 }),
    steel: new MeshStandardMaterial({ color: 0x6d7178, metalness: 0.9, roughness: 0.35 }),
    chrome: new MeshStandardMaterial({ color: 0xdfe2e8, metalness: 1, roughness: 0.12 }),
    frame: new MeshStandardMaterial({ color: 0x2a2c31, metalness: 0.7, roughness: 0.4 }),
    grip: new MeshStandardMaterial({ color: 0x0e0e0e, roughness: 0.75 }),
    alu: new MeshStandardMaterial({ color: 0xb9bcc2, metalness: 1, roughness: 0.3 }),
  };
  const gloss = (c: number | Color, o: object = {}) => new MeshPhysicalMaterial({ color: c, roughness: 0.3, clearcoat: 1, ...o });
  const at = <T extends Mesh | Group>(m: T, x: number, y: number, z: number, parent: Group = body) => { m.position.set(x, y, z); parent.add(m); return m; };

  body.add(new Mesh(paintedHull(ghost ? 'hull-lo' : 'hull', color), new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 })));

  // Wheels half inside the fenders; the front pair steers.
  const wheels: Group[] = [], steer: Group[] = [];
  for (const [x, z, w, s] of [[FRONT, -TRACK, 0.13, 1.36], [FRONT, TRACK, 0.13, 1.36], [REAR, -TRACK, 0.17, 1.43], [REAR, TRACK, 0.17, 1.43]]) {
    const pivot = at(new Group(), x, 0.19 + (s - 1.36) * 0.14, z, kart);
    const g = wheel(w, mats);
    g.scale.set(s, s, 1.25);
    pivot.add(g);
    wheels.push(g);
    if (x === FRONT) steer.push(pivot);
  }
  for (const s of [-1, 1]) kart.add(tube([V(FRONT, 0.19, s * 0.38), V(FRONT, 0.19, s * 0.52)], 0.022, mats.steel));
  at(new Mesh(new CylinderGeometry(0.026, 0.026, 1.1, 16).rotateX(Math.PI / 2), mats.steel), REAR, 0.2, 0, kart);

  // Front: headlights in chrome bezels, a grille, number roundels on the nose and flanks.
  const lamp = new MeshPhysicalMaterial({ color: 0xffffff, emissive: 0xfff1d8, emissiveIntensity: 1.4, roughness: 0.05, clearcoat: 1 });
  for (const z of [-1, 1]) {
    at(new Mesh(new TorusGeometry(0.05, 0.012, 12, 32).rotateY(Math.PI / 2), mats.chrome), 0.975, 0.33, z * 0.24);
    at(new Mesh(new CircleGeometry(0.048, 24).rotateY(Math.PI / 2), lamp), 0.968, 0.33, z * 0.24);
  }
  at(new Mesh(new RoundedBoxGeometry(0.04, 0.07, 0.24, 2, 0.015), new MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.6, metalness: 0.3 })), 0.985, 0.28, 0);
  for (let i = -2; i <= 2; i++) at(new Mesh(new RoundedBoxGeometry(0.01, 0.06, 0.008, 1, 0.003), mats.chrome), 1.007, 0.28, i * 0.045);
  const plate = new MeshPhysicalMaterial({ map: numberTex(slot + 1), roughness: 0.4, clearcoat: 1 });
  const nose = at(new Mesh(new CircleGeometry(0.085, 32), plate), 0.66, 0.6, 0);
  nose.rotation.set(-Math.PI / 2, 0, -Math.PI / 2);
  nose.rotateX(0.47);
  for (const z of [-1, 1]) at(new Mesh(new CircleGeometry(0.1, 32), plate), 0.05, 0.44, z * 0.428).rotation.y = z > 0 ? 0 : Math.PI;

  // Mirrors and the steering wheel; the wheel turns about its own column.
  const mirror = gloss(color);
  for (const z of [-1, 1]) {
    body.add(tube([V(0.3, 0.6, z * 0.38), V(0.3, 0.7, z * 0.45)], 0.008, mats.frame));
    at(new Mesh(new RoundedBoxGeometry(0.03, 0.06, 0.1, 3, 0.015), mirror), 0.3, 0.71, z * 0.47);
  }
  body.add(tube([V(0.46, 0.64, 0), V(0.34, 0.76, 0)], 0.014, mats.steel));
  const column = at(new Group(), 0.32, 0.78, 0);
  column.rotation.z = -0.55;
  const sw = new Group();
  column.add(sw);
  sw.add(new Mesh(new TorusGeometry(0.12, 0.016, 12, 40).rotateY(Math.PI / 2), mats.grip));
  for (const a of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
    const sp = new Mesh(new RoundedBoxGeometry(0.012, 0.11, 0.022, 2, 0.004), mats.alu);
    sp.position.set(0, Math.cos(a) * 0.06, Math.sin(a) * 0.06);
    sp.rotation.x = -a;
    sw.add(sp);
  }

  // Rear: roll hoop, wing on struts, twin exhausts, tail lights, fuel cap.
  body.add(tube([V(-0.42, 0.6, -0.3), V(-0.46, 0.92, -0.22), V(-0.48, 1.0, 0), V(-0.46, 0.92, 0.22), V(-0.42, 0.6, 0.3)], 0.022, mats.frame));
  at(new Mesh(new RoundedBoxGeometry(0.2, 0.025, 1.02, 3, 0.012), gloss(0x141518, { roughness: 0.35 })), -0.86, 0.95, 0).rotation.z = 0.1;
  const brake = new MeshPhysicalMaterial({ color: 0x400000, emissive: 0xff1a12, emissiveIntensity: 0.9, roughness: 0.1, clearcoat: 1 });
  const exhaust = new MeshStandardMaterial({ color: 0xdfe2e8, metalness: 1, roughness: 0.12, side: DoubleSide });
  for (const z of [-1, 1]) {
    at(new Mesh(new RoundedBoxGeometry(0.26, 0.16, 0.02, 3, 0.008), mirror), -0.86, 0.93, z * 0.51);
    body.add(tube([V(-0.76, 0.66, z * 0.2), V(-0.84, 0.94, z * 0.2)], 0.014, mats.frame));
    at(new Mesh(new CylinderGeometry(0.035, 0.035, 0.16, 20, 1, true).rotateZ(Math.PI / 2 - 0.15), exhaust), -0.96, 0.3, z * 0.13);
    at(new Mesh(new RoundedBoxGeometry(0.02, 0.04, 0.12, 2, 0.01), brake), -0.955, 0.46, z * 0.27);
  }
  at(new Mesh(new CylinderGeometry(0.04, 0.04, 0.02, 20), mats.chrome), -0.6, 0.745, 0.17);

  const coarseShells = coarse() ? 10 : 24;
  const driver = makeDriver(SPECIES[slot % SPECIES.length], ghost ? { lod: 'lo', shells: 8 } : { lod: 'hi', shells: coarseShells });
  driver.root.position.copy(SEAT);
  body.add(driver.root);

  const flames: Mesh[] = [], glows: Sprite[] = [];
  for (const z of [-0.13, 0.13]) {
    for (const core of [false, true]) {
      const f = new Mesh(FLAME_GEO, flameMaterial(core));
      f.position.set(EXHAUST[0], EXHAUST[1], z);
      f.visible = false;
      f.renderOrder = 2;
      body.add(f);
      flames.push(f);
    }
    const g = new Sprite(new SpriteMaterial({ map: p.flame, transparent: true, blending: AdditiveBlending, depthWrite: false }));
    g.position.set(EXHAUST[0] - 0.04, EXHAUST[1], z);
    g.visible = false;
    body.add(g);
    glows.push(g);
  }

  const shadow = new Mesh(new PlaneGeometry(3.6, 2.6), new MeshBasicMaterial({ map: p.shadow, transparent: true, depthWrite: false, opacity: ghost ? 0.25 : 0.55 }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  root.add(shadow);

  let tag: Sprite | undefined;
  if (name) {
    const t = tex(256, 64, (g) => {
      g.font = '700 30px "Be Vietnam Pro", system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillStyle = 'rgba(20,14,30,0.6)';
      const w = Math.min(250, g.measureText(name).width + 28);
      g.beginPath();
      g.roundRect(128 - w / 2, 8, w, 48, 24);
      g.fill();
      g.fillStyle = '#fff';
      g.fillText(name, 128, 33, 230);
    });
    tag = new Sprite(new SpriteMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false, sizeAttenuation: false }));
    tag.scale.set(0.16, 0.04, 1);
    tag.position.y = 3.1;
    tag.renderOrder = 10;
    root.add(tag);
  }

  const all = new Set<Material>();
  root.traverse((o) => {
    const m = (o as Mesh).material;
    if (m) for (const x of [m].flat()) all.add(x);
    if ((o as Mesh).isMesh && o !== shadow && !flames.includes(o as Mesh)) o.castShadow = !ghost;
  });
  for (const m of all) {
    if (ghost && !m.transparent) Object.assign(m, { transparent: true, opacity: 0.45, depthWrite: false });
    m.userData.op = m.opacity;
  }
  return {
    root, body, driver, wheels, steer, wheel: sw, brake, flames, glows, flameK: 0, tag, mats: [...all], face: newFaceMem(), slot,
    pitch: 0, pitchV: 0, roll: 0, rollV: 0, lean: 0, look: 0, lastF: 0, spin: 0,
  };
}

/** Moves the suspension, wheels, driver, face and lights for this frame (display only). `cheer` = finish face. */
export function animateCar(c: CarView, o: { f: number; lat: number; yaw: number; steer: number; braking: boolean; boost: boolean; offroad: boolean; cheer?: boolean; expr?: Expr; dt: number; now: number }): void {
  const { dt } = o;
  if (dt <= 0) return;
  const accel = ((o.f - c.lastF) * 60) / Math.max(dt, 1 / 240);
  c.lastF = o.f;
  const lateral = o.yaw * 60 * o.f * 60 + o.lat * 60 * 4;
  const spring = (x: number, v: number, target: number, k = 140, d = 16) => {
    const a = (target - x) * k - v * d;
    v += a * dt;
    return [x + v * dt, v];
  };
  [c.pitch, c.pitchV] = spring(c.pitch, c.pitchV, Math.max(-0.05, Math.min(0.05, accel * 0.0024)));
  [c.roll, c.rollV] = spring(c.roll, c.rollV, Math.max(-0.06, Math.min(0.06, lateral * 0.0034)));
  const bump = o.offroad ? Math.sin(o.now / 37) * 0.02 + Math.sin(o.now / 23) * 0.013 : 0;
  c.body.rotation.z = c.pitch;
  c.body.rotation.x = c.roll;
  const idle = Math.max(0, 1 - Math.abs(o.f) * 4);
  c.body.position.y = 0.013 + bump - Math.abs(c.pitch) * 0.27 + Math.sin(o.now / 19) * 0.003 * idle;
  c.lean += (-o.steer * 0.16 + c.roll * 1.5 - c.lean) * Math.min(1, dt * 8);
  const d = c.driver, ease = Math.min(1, dt * 6), ph = c.slot * 1.3;
  d.root.rotation.x = c.lean;
  d.root.rotation.z += ((o.boost ? 0.08 : 0) - c.pitch * 1.5 - d.root.rotation.z) * ease;
  d.root.scale.y = 1 + Math.sin(o.now / 650 + ph) * 0.012;
  d.root.position.y = SEAT.y + (o.cheer ? Math.abs(Math.sin(o.now / 150 + ph)) * 0.07 : 0);
  const shake = o.expr === 'hit' ? Math.sin(o.now / 45) * 0.25 : 0;
  const wave = o.cheer ? Math.sin(o.now / 210 + ph) * 0.3 : 0;
  c.look += (o.steer * 0.35 - c.look) * ease;
  d.head.rotation.y = c.look + shake + wave;
  d.head.rotation.x = c.lean * 0.8;
  d.head.rotation.z = -c.pitch * 3 + (o.boost ? 0.12 : 0) + (o.cheer ? 0.2 : 0);
  d.head.position.y = 0.9 + bump * 2;
  d.set(o.cheer ? 'finish' : (o.expr ?? 'race'));
  d.update(dt);
  c.wheel.rotation.x = -o.steer * 0.6;
  c.spin -= (o.f * 60 * dt) / REAR_R;
  for (const w of c.wheels) w.rotation.z = c.spin;
  for (const s of c.steer) s.rotation.y += (o.steer * 0.45 - s.rotation.y) * Math.min(1, dt * 14);
  c.brake.emissiveIntensity = o.braking ? 2.6 : 0.9;
  FLAME_TIME.value = o.now / 1000;
  c.flameK = o.boost ? Math.min(1, c.flameK + dt * 9) : Math.max(0, c.flameK - dt * 5);
  const k = c.flameK, on = k > 0.01, fade = c.mats[0] ? c.mats[0].opacity / c.mats[0].userData.op : 1;
  c.flames.forEach((f, i) => {
    f.visible = on;
    if (!on) return;
    const core = i % 2 === 1, pulse = 0.9 + 0.12 * Math.sin(o.now / 31 + i * 1.7) + 0.06 * Math.sin(o.now / 13 + i);
    const len = (core ? 0.45 : 0.95) * (0.4 + 0.6 * k) * pulse, r = (core ? 0.032 : 0.075) * (0.7 + 0.3 * k);
    f.scale.set(len, r, r);
    (f.material as ShaderMaterial).uniforms.k.value = k * fade;
  });
  for (const g of c.glows) {
    g.visible = on;
    if (on) g.scale.setScalar((0.3 + 0.05 * Math.sin(o.now / 23)) * k);
  }
}

/** Ghosts fade out near the camera so they never hide the road. */
export function fadeCar(c: CarView, k: number): void {
  for (const mat of c.mats) mat.opacity = mat.userData.op * k;
}
