// Go-kart with a plush animal driver, one animal per player slot. Display only. Local +x is forward, +z the kart's right.
import {
  AdditiveBlending, BoxGeometry, CanvasTexture, CapsuleGeometry, CatmullRomCurve3, CircleGeometry, Color, CylinderGeometry,
  ExtrudeGeometry, Group, LatheGeometry, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial,
  PlaneGeometry, RepeatWrapping, Shape, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, TorusGeometry,
  TubeGeometry, Vector2, Vector3, type BufferGeometry, type Material,
} from 'three';

type Ears = 'round' | 'long' | 'pointy' | 'floppy' | 'none';
interface Animal {
  fur: number;
  light: number;
  inner: number;
  kart: number;
  ears: Ears;
  nose: number;
  kind: 'bear' | 'bunny' | 'frog' | 'pig' | 'penguin' | 'cat' | 'panda' | 'fox';
}

export const ANIMALS: Animal[] = [
  { kind: 'bear', fur: 0xa8703f, light: 0xecd2ab, inner: 0xd9a77a, kart: 0xd7263d, ears: 'round', nose: 0x3a2418 },
  { kind: 'bunny', fur: 0xf6f1ea, light: 0xffffff, inner: 0xf7a8bd, kart: 0x1b6fd8, ears: 'long', nose: 0xe86a8c },
  { kind: 'frog', fur: 0x7cc45a, light: 0xd8ef9a, inner: 0x5ea040, kart: 0xf2b705, ears: 'none', nose: 0x2e5a22 },
  { kind: 'pig', fur: 0xf6aebd, light: 0xffd3dc, inner: 0xe88aa0, kart: 0x22a052, ears: 'floppy', nose: 0xd8728a },
  { kind: 'penguin', fur: 0x2a3550, light: 0xfaf7f0, inner: 0x2a3550, kart: 0xf26b1d, ears: 'none', nose: 0xf5a623 },
  { kind: 'cat', fur: 0x8d96a8, light: 0xe6e8ee, inner: 0xf2a7b6, kart: 0x7b3fe4, ears: 'pointy', nose: 0xe57f96 },
  { kind: 'panda', fur: 0xf7f5f0, light: 0xffffff, inner: 0x1d1d22, kart: 0xff6fae, ears: 'round', nose: 0x1d1d22 },
  { kind: 'fox', fur: 0xec7a2c, light: 0xfbf3e6, inner: 0x2c2220, kart: 0x18b6a8, ears: 'pointy', nose: 0x2c2220 },
];
export const CAR_COLORS = ANIMALS.map((a) => a.kart);

const FRONT_X = 0.95;
const REAR = { x: -0.86, z: 0.95, r: 0.42 };
const FRONT = { z: 0.86, r: 0.33 };
export const REAR_X = REAR.x;
export const REAR_Z = REAR.z;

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

/** Fat tyre: a rounded rectangle turned around the axle, axis along z. */
function tyreGeometry(r: number, w: number): BufferGeometry {
  const pts: Vector2[] = [];
  const inner = r * 0.62;
  const k = Math.min(w * 0.35, r * 0.3);
  pts.push(new Vector2(inner, -w / 2));
  for (let i = 0; i <= 6; i++) {
    const a = -Math.PI / 2 + (i / 6) * (Math.PI / 2);
    pts.push(new Vector2(r - k + Math.cos(a) * k, -w / 2 + k + Math.sin(a) * k));
  }
  for (let i = 0; i <= 6; i++) {
    const a = (i / 6) * (Math.PI / 2);
    pts.push(new Vector2(r - k + Math.cos(a) * k, w / 2 - k + Math.sin(a) * k));
  }
  pts.push(new Vector2(inner, w / 2));
  return new LatheGeometry(pts, 32).rotateX(Math.PI / 2);
}

function tubGeometry(): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(-1.2, 0.18);
  s.lineTo(1.25, 0.18);
  s.quadraticCurveTo(1.55, 0.2, 1.5, 0.34);
  s.quadraticCurveTo(1.3, 0.46, 0.8, 0.48);
  s.lineTo(0.56, 0.48);
  s.quadraticCurveTo(0.42, 0.74, 0.2, 0.5);
  s.lineTo(-0.5, 0.4);
  s.lineTo(-0.78, 0.52);
  s.quadraticCurveTo(-1.18, 0.66, -1.3, 0.46);
  s.quadraticCurveTo(-1.34, 0.26, -1.2, 0.18);
  const g = new ExtrudeGeometry(s, { depth: 0.9, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.12, bevelSegments: 6, curveSegments: 16 });
  g.translate(0, 0, -0.45);
  return g;
}

function podGeometry(): ExtrudeGeometry {
  const s = new Shape();
  s.moveTo(-0.32, 0.16);
  s.lineTo(0.42, 0.16);
  s.quadraticCurveTo(0.56, 0.18, 0.5, 0.3);
  s.quadraticCurveTo(0.3, 0.42, -0.28, 0.4);
  s.quadraticCurveTo(-0.4, 0.34, -0.32, 0.16);
  const g = new ExtrudeGeometry(s, { depth: 0.22, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 4, curveSegments: 10 });
  g.translate(0, 0, -0.11);
  return g;
}

let shared: {
  tub: ExtrudeGeometry; pod: ExtrudeGeometry; front: BufferGeometry; rear: BufferGeometry; ball: SphereGeometry;
  fabric: CanvasTexture; tread: CanvasTexture; flameTex: CanvasTexture; shadowTex: CanvasTexture;
} | null = null;

function parts() {
  if (shared) return shared;
  const tread = tex(256, 32, (g) => {
    g.fillStyle = '#1b1b1e';
    g.fillRect(0, 0, 256, 32);
    g.fillStyle = '#0e0e10';
    for (let x = 0; x < 256; x += 16) {
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x + 8, 16);
      g.lineTo(x, 32);
      g.lineTo(x + 5, 32);
      g.lineTo(x + 13, 16);
      g.lineTo(x + 5, 0);
      g.fill();
    }
  });
  tread.wrapS = tread.wrapT = RepeatWrapping;
  const fabric = tex(256, 256, (g) => {
    g.fillStyle = '#e8e8e8';
    g.fillRect(0, 0, 256, 256);
    // Short fibres in random directions read as plush fur once multiplied by the colour.
    for (let i = 0; i < 9000; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      const a = Math.random() * Math.PI * 2;
      const l = 1.5 + Math.random() * 3;
      const v = 200 + Math.random() * 55;
      g.strokeStyle = `rgb(${v},${v},${v})`;
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
      g.stroke();
    }
  });
  fabric.wrapS = fabric.wrapT = RepeatWrapping;
  fabric.repeat.set(3, 3);
  shared = {
    tub: tubGeometry(),
    pod: podGeometry(),
    front: tyreGeometry(FRONT.r, 0.3),
    rear: tyreGeometry(REAR.r, 0.44),
    ball: new SphereGeometry(1, 32, 24),
    fabric,
    tread,
    flameTex: tex(64, 64, (g) => {
      const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,255,230,1)');
      gr.addColorStop(0.3, 'rgba(255,170,60,0.9)');
      gr.addColorStop(1, 'rgba(255,60,0,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 64, 64);
    }),
    shadowTex: tex(128, 64, (g) => {
      const gr = g.createRadialGradient(64, 32, 4, 64, 32, 60);
      gr.addColorStop(0, 'rgba(0,0,0,0.75)');
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.setTransform(1, 0, 0, 0.5, 0, 16);
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
    }),
  };
  return shared;
}

const css = (c: Color) => '#' + c.getHexString();

function motif(g: CanvasRenderingContext2D, kind: Animal['kind'], x: number, y: number, s: number, rot: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(rot);
  g.fillStyle = 'rgba(255,250,240,0.92)';
  g.strokeStyle = 'rgba(255,250,240,0.92)';
  const dot = (cx: number, cy: number, rx: number, ry = rx) => {
    g.beginPath();
    g.ellipse(cx * s, cy * s, rx * s, ry * s, 0, 0, Math.PI * 2);
    g.fill();
  };
  if (kind === 'bunny') {
    g.fillStyle = '#ff9a3c';
    g.beginPath();
    g.moveTo(-0.9 * s, -0.25 * s);
    g.quadraticCurveTo(0, -0.42 * s, 0.9 * s, 0);
    g.quadraticCurveTo(0, 0.42 * s, -0.9 * s, 0.25 * s);
    g.fill();
    g.fillStyle = '#4fbf52';
    for (const a of [-0.5, 0, 0.5]) dot(-1.05 - Math.abs(a) * 0.1, a * 0.5, 0.3, 0.1);
  } else if (kind === 'pig') {
    g.beginPath();
    g.moveTo(0, 0.7 * s);
    g.bezierCurveTo(-1.1 * s, -0.1 * s, -0.5 * s, -0.9 * s, 0, -0.35 * s);
    g.bezierCurveTo(0.5 * s, -0.9 * s, 1.1 * s, -0.1 * s, 0, 0.7 * s);
    g.fill();
  } else if (kind === 'penguin') {
    g.lineWidth = s * 0.16;
    g.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
      g.rotate(Math.PI / 3);
      g.beginPath();
      g.moveTo(-0.8 * s, 0);
      g.lineTo(0.8 * s, 0);
      for (const e of [-0.5, 0.5]) {
        g.moveTo(e * s, 0);
        g.lineTo(e * s * 1.35, 0.25 * s);
        g.moveTo(e * s, 0);
        g.lineTo(e * s * 1.35, -0.25 * s);
      }
      g.stroke();
    }
  } else if (kind === 'frog') {
    g.beginPath();
    for (let k = 0; k < 10; k++) {
      const r = (k % 2 ? 0.38 : 0.9) * s;
      const a = (k / 10) * Math.PI * 2 - Math.PI / 2;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.fill();
  } else {
    dot(0, 0.2, 0.45, 0.38);
    for (const [cx, cy] of [[-0.55, -0.3], [-0.2, -0.62], [0.2, -0.62], [0.55, -0.3]]) dot(cx, cy, 0.17, 0.21);
  }
  g.restore();
}

/** Side livery for the tub's flat faces, which take their UVs from the side profile in metres. */
function livery(a: Animal): CanvasTexture {
  const X = (x: number) => ((x + 1.35) / 2.95) * 1024;
  const Y = (y: number) => (1 - (y - 0.1) / 0.7) * 256;
  const base = new Color(a.kart);
  const t = tex(1024, 256, (g) => {
    g.fillStyle = css(base);
    g.fillRect(0, 0, 1024, 256);
    g.fillStyle = css(base.clone().multiplyScalar(0.78));
    g.fillRect(0, Y(0.27), 1024, 256);
    g.fillStyle = '#f7f3ea';
    g.beginPath();
    g.moveTo(X(1.6), Y(0.41));
    g.lineTo(X(1.6), Y(0.32));
    g.lineTo(X(-1.4), Y(0.46));
    g.lineTo(X(-1.4), Y(0.57));
    g.fill();
    g.strokeStyle = css(base.clone().multiplyScalar(0.5));
    g.lineWidth = 3;
    g.setLineDash([9, 7]);
    g.beginPath();
    g.moveTo(X(1.6), Y(0.43));
    g.lineTo(X(-1.4), Y(0.59));
    g.moveTo(X(1.6), Y(0.3));
    g.lineTo(X(-1.4), Y(0.44));
    g.stroke();
    g.setLineDash([]);
    motif(g, a.kind, X(1.12), Y(0.25), 22, -0.3);
    motif(g, a.kind, X(-0.88), Y(0.36), 26, 0.25);
    motif(g, a.kind, X(-1.14), Y(0.27), 16, -0.2);
  });
  t.repeat.set(1 / 2.95, 1 / 0.7);
  t.offset.set(1.35 / 2.95, -0.1 / 0.7);
  return t;
}

/** Big motif with a stitched border for the side pods' flat outer faces. */
function podLivery(a: Animal): CanvasTexture {
  const X = (x: number) => ((x + 0.4) / 0.95) * 256;
  const Y = (y: number) => (1 - (y - 0.1) / 0.36) * 128;
  const base = new Color(a.kart);
  const t = tex(256, 128, (g) => {
    g.fillStyle = css(base);
    g.fillRect(0, 0, 256, 128);
    g.strokeStyle = css(base.clone().multiplyScalar(0.55));
    g.lineWidth = 2.5;
    g.setLineDash([7, 6]);
    g.beginPath();
    g.roundRect(X(-0.3), Y(0.36), X(0.46) - X(-0.3), Y(0.2) - Y(0.36), 14);
    g.stroke();
    g.setLineDash([]);
    motif(g, a.kind, X(0.17), Y(0.28), 42, -0.2);
  });
  t.repeat.set(1 / 0.95, 1 / 0.36);
  t.offset.set(0.4 / 0.95, -0.1 / 0.36);
  return t;
}

function badge(n: number, color: number): CanvasTexture {
  return tex(128, 128, (g) => {
    g.fillStyle = '#fbf8f1';
    g.beginPath();
    g.arc(64, 64, 62, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = css(new Color(color));
    g.lineWidth = 9;
    g.beginPath();
    g.arc(64, 64, 52, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([6, 6]);
    g.lineWidth = 2.5;
    g.beginPath();
    g.arc(64, 64, 41, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = css(new Color(color).multiplyScalar(0.85));
    g.font = '900 60px "Be Vietnam Pro", system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(n), 64, 68);
  });
}

export interface CarView {
  root: Group;
  /** Sprung part: tub, pods, driver. */
  body: Group;
  driver: Group;
  head: Group;
  wheels: Group[];
  steer: Group[];
  wheel: Group;
  brake: MeshBasicMaterial;
  flames: Sprite[];
  tag?: Sprite;
  mats: Material[];
  eyes: { mesh: Mesh; y: number }[];
  shines: Mesh[];
  ears: Group[];
  arms: Group[];
  slot: number;
  pitch: number;
  pitchV: number;
  roll: number;
  rollV: number;
  ear: number;
  earV: number;
  lean: number;
  squint: number;
  lastF: number;
  spin: number;
}

export function makeKart(slot: number, ghost: boolean, name?: string): CarView {
  const p = parts();
  const a = ANIMALS[slot % ANIMALS.length];
  const root = new Group();
  const body = new Group();
  root.add(body);
  const mats: Material[] = [];
  const m = <T extends Material>(mat: T): T => {
    if (ghost) Object.assign(mat, { transparent: true, opacity: 0.45, depthWrite: false });
    mat.userData.op = mat.opacity;
    mats.push(mat);
    return mat;
  };
  const add = (geo: BufferGeometry, mat: Material | Material[], x: number, y: number, z: number, parent: Group = body) => {
    const mesh = new Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.castShadow = !ghost;
    parent.add(mesh);
    return mesh;
  };
  const ball = (mat: Material, x: number, y: number, z: number, sx: number, sy = sx, sz = sx, parent: Group = body) => {
    const mesh = add(p.ball, mat, x, y, z, parent);
    mesh.scale.set(sx, sy, sz);
    return mesh;
  };
  const plush = (color: number) =>
    m(new MeshPhysicalMaterial({ color, map: p.fabric, roughness: 0.95, sheen: 1, sheenRoughness: 0.55, sheenColor: new Color(color).lerp(new Color(0xffffff), 0.5) }));
  const gloss = (color: number, o: object = {}) => m(new MeshPhysicalMaterial({ color, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1, ...o }));

  const paint = gloss(a.kart, { metalness: 0.1, roughness: 0.28, clearcoatRoughness: 0.08 });
  const sides = gloss(0xffffff, { map: livery(a), roughness: 0.28, clearcoatRoughness: 0.08 });
  const podSides = gloss(0xffffff, { map: podLivery(a), roughness: 0.28, clearcoatRoughness: 0.08 });
  const trim = gloss(0xf6f3ec, { roughness: 0.35, clearcoat: 0.6 });
  const dark = m(new MeshStandardMaterial({ color: 0x1c1d22, roughness: 0.55, metalness: 0.2 }));
  const chrome = m(new MeshStandardMaterial({ color: 0xd6d9df, roughness: 0.2, metalness: 1 }));
  const rubber = m(new MeshStandardMaterial({ map: p.tread, roughness: 0.92 }));
  const rim = m(new MeshStandardMaterial({ color: new Color(a.kart).lerp(new Color(0xffffff), 0.35), roughness: 0.3, metalness: 0.5 }));
  const brake = m(new MeshBasicMaterial({ color: new Color(0xb3121f) }));
  const lamp = m(new MeshBasicMaterial({ color: new Color(0xfff4d8).multiplyScalar(1.5) }));
  const letters = m(new MeshStandardMaterial({ color: 0xf1efe8, roughness: 0.6 }));

  // Kart: rounded tub (livery on its flat sides), side pods with vents, bumpers, padded seat, roll hoop, engine.
  add(p.tub, [sides, paint], 0, 0, 0);
  add(new BoxGeometry(2.3, 0.07, 1.5), dark, 0.0, 0.14, 0);
  for (const z of [-0.66, 0.66]) {
    add(p.pod, [podSides, paint], 0, 0, z);
    add(new BoxGeometry(0.6, 0.04, 0.02), trim, 0.1, 0.33, z * 1.26);
    for (let k = 0; k < 3; k++) add(new BoxGeometry(0.12, 0.022, 0.01), dark, -0.22 + k * 0.08, 0.28, Math.sign(z) * 0.835).rotation.z = 0.5;
  }
  add(new CapsuleGeometry(0.13, 1.5, 6, 14).rotateX(Math.PI / 2), trim, 1.64, 0.27, 0);
  for (const z of [-0.82, 0.82]) add(new CylinderGeometry(0.135, 0.135, 0.1, 14).rotateX(Math.PI / 2), dark, 1.64, 0.27, z);
  add(new CapsuleGeometry(0.1, 1.55, 6, 12).rotateX(Math.PI / 2), dark, -1.44, 0.3, 0);
  const num = add(new CircleGeometry(0.17, 32).rotateX(-Math.PI / 2).rotateY(Math.PI / 2), m(new MeshStandardMaterial({ map: badge(slot + 1, a.kart), roughness: 0.4 })), 1.1, 0.625, 0);
  num.rotation.z = -0.22;
  num.castShadow = false;
  const seat = plush(new Color(a.kart).multiplyScalar(0.45).getHex());
  add(new CapsuleGeometry(0.14, 0.5, 6, 12).rotateX(Math.PI / 2), seat, -0.82, 0.98, 0);
  add(new BoxGeometry(0.24, 0.56, 0.8), seat, -0.78, 0.72, 0).rotation.z = 0.2;
  add(new BoxGeometry(0.56, 0.12, 0.8), seat, -0.5, 0.46, 0);
  add(new TorusGeometry(0.44, 0.035, 8, 28, Math.PI).rotateY(Math.PI / 2), chrome, -0.98, 0.62, 0);
  add(new CylinderGeometry(0.24, 0.28, 0.34, 16), dark, -1.08, 0.68, 0);
  add(new BoxGeometry(0.18, 0.05, 0.6), chrome, -1.08, 0.86, 0);
  for (const z of [-0.32, 0.32]) {
    const pipe = add(new CylinderGeometry(0.08, 0.1, 0.5, 14).rotateZ(Math.PI / 2 - 0.35), chrome, -1.38, 0.62, z);
    pipe.castShadow = false;
    add(new TorusGeometry(0.1, 0.02, 6, 16).rotateY(Math.PI / 2).rotateZ(-0.35), dark, -1.61, 0.71, z);
    add(new BoxGeometry(0.04, 0.1, 0.22), brake, -1.52, 0.36, z * 1.6);
  }
  for (const z of [-0.36, 0.36]) {
    add(new CircleGeometry(0.09, 16).rotateY(Math.PI / 2), lamp, 1.53, 0.36, z).castShadow = false;
    add(new TorusGeometry(0.095, 0.018, 6, 20).rotateY(Math.PI / 2), chrome, 1.53, 0.36, z);
  }

  // Each animal's kart has its own touch, mostly in place of the rear wing.
  const struts = (mat: Material) => {
    for (const z of [-0.34, 0.34]) add(new BoxGeometry(0.06, 0.36, 0.05), mat, -1.3, 0.9, z).rotation.z = 0.15;
  };
  if (a.kind === 'bear') {
    struts(dark);
    const wood = m(new MeshStandardMaterial({ color: 0x9a6a3c, roughness: 0.7 }));
    add(new BoxGeometry(0.36, 0.06, 1.5), wood, -1.34, 1.1, 0).rotation.z = 0.08;
    const pts = [[0, 0], [0.16, 0.02], [0.22, 0.12], [0.2, 0.24], [0.12, 0.3], [0.13, 0.34], [0, 0.34]].map(([x, y]) => new Vector2(x, y));
    const pot = add(new LatheGeometry(pts, 24), gloss(0xe0902a, { transmission: 0, roughness: 0.2 }), -1.08, 0.88, 0.0);
    pot.scale.setScalar(0.95);
    const honey = gloss(0xffb52e, { roughness: 0.1 });
    for (const [x, z, s] of [[0.1, 0.08, 0.05], [-0.05, -0.11, 0.04], [0.02, 0.12, 0.035]]) ball(honey, -1.08 + x, 1.13 - s, z, s * 0.7, s * 1.6, s * 0.7);
    add(new CylinderGeometry(0.14, 0.14, 0.04, 20), plush(0xd9473a), -1.08, 1.21, 0);
  } else if (a.kind === 'bunny') {
    struts(dark);
    const carrot = add(new CylinderGeometry(0.12, 0.03, 1.4, 16).rotateX(Math.PI / 2), gloss(0xff8a2a), -1.34, 1.12, 0.05);
    carrot.castShadow = !ghost;
    for (let k = 0; k < 5; k++) add(new TorusGeometry(0.1 - k * 0.016, 0.008, 4, 16), m(new MeshStandardMaterial({ color: 0xd8661a })), -1.34, 1.12, -0.5 + k * 0.25);
    const leaf = gloss(0x4cbf4f);
    for (const r of [-0.5, 0, 0.5]) {
      const l = ball(leaf, -1.34 + r * 0.12, 1.2 + Math.abs(r) * -0.05, -0.75, 0.05, 0.2, 0.05);
      l.rotation.set(-0.6, 0, r);
    }
  } else if (a.kind === 'frog') {
    struts(gloss(0x3f8f35));
    const pad = add(new CylinderGeometry(0.62, 0.62, 0.035, 36, 1, false, 0.35, Math.PI * 2 - 0.7), gloss(0x3f9a3a, { roughness: 0.5 }), -1.38, 1.1, 0);
    pad.rotation.set(0, Math.PI, 0.1);
    ball(gloss(0xff9ec2), -1.5, 1.16, 0.25, 0.08, 0.05, 0.08);
    for (const z of [-0.3, 0.3]) {
      ball(gloss(0x7cc45a), 1.08, 0.58, z, 0.15, 0.13, 0.15);
      ball(gloss(0xffffff), 1.17, 0.6, z, 0.09, 0.1, 0.1);
      ball(gloss(0x111114), 1.25, 0.6, z, 0.035, 0.06, 0.05);
    }
  } else if (a.kind === 'pig') {
    const snout = add(new CylinderGeometry(0.24, 0.24, 0.1, 28).rotateZ(Math.PI / 2), gloss(0xf59ab0), 1.78, 0.3, 0);
    snout.scale.set(1, 0.85, 1.2);
    for (const z of [-0.08, 0.08]) ball(gloss(0xc0607a), 1.83, 0.3, z, 0.02, 0.07, 0.045);
    add(new BoxGeometry(0.14, 0.02, 0.36), dark, -1.08, 0.885, 0);
    const coin = add(new CylinderGeometry(0.14, 0.14, 0.025, 24).rotateX(Math.PI / 2), m(new MeshStandardMaterial({ color: 0xf2c230, metalness: 1, roughness: 0.25 })), -1.08, 0.95, 0);
    coin.rotation.y = Math.PI / 2;
    const tail = add(new TorusGeometry(0.08, 0.025, 8, 20, Math.PI * 1.6), gloss(0xf59ab0), -1.6, 0.48, 0);
    tail.rotation.y = Math.PI / 2;
  } else if (a.kind === 'penguin') {
    struts(chrome);
    const ice = gloss(0xc9efff, { transparent: true, opacity: ghost ? 0.3 : 0.8, roughness: 0.05, ior: 1.3 });
    ice.userData.op = ice.opacity;
    add(new BoxGeometry(0.34, 0.16, 1.5), ice, -1.34, 1.12, 0).rotation.z = 0.08;
    for (const z of [-0.5, 0.1, 0.55]) ball(gloss(0xffffff), -1.3, 1.21, z, 0.12, 0.04, 0.16);
  } else if (a.kind === 'cat') {
    const curve = new CatmullRomCurve3([new Vector3(-1.2, 0.8, 0), new Vector3(-1.55, 1.05, 0), new Vector3(-1.55, 1.45, 0.05), new Vector3(-1.3, 1.62, 0.1), new Vector3(-1.12, 1.52, 0.1)]);
    add(new TubeGeometry(curve, 40, 0.08, 10), plush(a.fur), 0, 0, 0);
    ball(plush(a.light), -1.12, 1.52, 0.1, 0.09);
    const yarn = gloss(0xff6fa0, { roughness: 0.8, clearcoat: 0 });
    ball(yarn, -1.0, 0.98, 0.42, 0.16);
    for (const r of [0, 1, 2]) {
      const w = add(new TorusGeometry(0.162, 0.008, 4, 24), m(new MeshStandardMaterial({ color: 0xd9467a })), -1.0, 0.98, 0.42);
      w.rotation.set(r * 1.1, r * 0.7, r * 0.4);
    }
  } else if (a.kind === 'panda') {
    const cane = gloss(0x7cbf4a, { roughness: 0.45 });
    const node = m(new MeshStandardMaterial({ color: 0x5c9a34, roughness: 0.5 }));
    const bamboo = (len: number, r: number, x: number, y: number, z: number, rx: number, rz: number) => {
      const g = new Group();
      g.position.set(x, y, z);
      g.rotation.set(rx, 0, rz);
      body.add(g);
      const n = Math.max(2, Math.round(len / 0.28));
      for (let k = 0; k < n; k++) {
        add(new CylinderGeometry(r, r, len / n - 0.012, 12), cane, 0, -len / 2 + (k + 0.5) * (len / n), 0, g);
        if (k) add(new TorusGeometry(r, r * 0.22, 6, 14).rotateX(Math.PI / 2), node, 0, -len / 2 + k * (len / n), 0, g);
      }
      return g;
    };
    for (const z of [-0.34, 0.34]) bamboo(0.44, 0.035, -1.3, 0.9, z, 0, 0.15);
    bamboo(1.6, 0.06, -1.34, 1.12, 0, Math.PI / 2, 0);
    for (const [z, r] of [[0.82, 0.6], [0.78, -0.5], [-0.82, 2.5]]) {
      const l = ball(gloss(0x58b03a), -1.3, 1.2, z, 0.05, 0.2, 0.025);
      l.rotation.set(r, 0, 0.3);
    }
  } else if (a.kind === 'fox') {
    const tail = new Group();
    tail.position.set(-1.25, 0.78, 0);
    tail.rotation.z = 0.65;
    body.add(tail);
    ball(plush(a.fur), -0.05, 0.4, 0, 0.24, 0.5, 0.3, tail);
    ball(plush(a.light), -0.05, 0.86, 0, 0.16, 0.17, 0.2, tail);
  }

  // Steering wheel on a column.
  const wheel = new Group();
  wheel.position.set(0.22, 0.86, 0);
  wheel.rotation.z = 1.05;
  body.add(wheel);
  add(new TorusGeometry(0.17, 0.035, 10, 28).rotateY(Math.PI / 2), dark, 0, 0, 0, wheel);
  add(new BoxGeometry(0.03, 0.3, 0.04), dark, 0, 0, 0, wheel);
  add(new CylinderGeometry(0.03, 0.03, 0.5, 8).rotateZ(1.05), dark, 0.4, 0.72, 0);

  const wheels: Group[] = [];
  const steer: Group[] = [];
  for (const [x, z, r, geo, w] of [[FRONT_X, FRONT.z, FRONT.r, p.front, 0.3], [REAR.x, REAR.z, REAR.r, p.rear, 0.44]] as const) {
    for (const side of [-1, 1]) {
      const holder = new Group();
      holder.position.set(x, r, side * z);
      const spin = new Group();
      const t = new Mesh(geo, rubber);
      t.castShadow = !ghost;
      const out = side * (w / 2 - 0.05);
      const hub = new Mesh(new CylinderGeometry(r * 0.62, r * 0.62, 0.06, 20).rotateX(Math.PI / 2), rim);
      hub.position.z = out;
      const cap = new Mesh(new SphereGeometry(r * 0.22, 12, 8), chrome);
      cap.position.z = out + side * 0.04;
      cap.scale.z = 0.5;
      // White sidewall band, like lettered racing tyres.
      const band = new Mesh(new TorusGeometry(r * 0.66, 0.012, 4, 40), letters);
      band.position.z = side * (w / 2 + 0.003);
      for (let k = 0; k < 3; k++) {
        const s = new Mesh(new BoxGeometry(r * 1.1, 0.06, 0.03), chrome);
        s.rotation.z = (k * Math.PI) / 3;
        s.position.z = out + side * 0.03;
        spin.add(s);
      }
      spin.add(t, hub, cap, band);
      holder.add(spin);
      root.add(holder);
      wheels.push(spin);
      if (x > 0) steer.push(holder);
    }
  }

  // Driver: a plush animal, big head, stubby arms on the wheel.
  const fur = plush(a.fur);
  const light = plush(a.light);
  const inner = plush(a.inner);
  const limb = a.kind === 'panda' ? plush(0x1d1d22) : fur;
  const eye = m(new MeshPhysicalMaterial({ color: 0x111114, roughness: 0.1, clearcoat: 1 }));
  const shine = m(new MeshBasicMaterial({ color: 0xffffff }));
  const thread = m(new MeshBasicMaterial({ color: new Color(a.fur).multiplyScalar(0.55) }));
  const noseMat = m(new MeshPhysicalMaterial({ color: a.nose, roughness: 0.5, clearcoat: 0.4 }));
  const blush = m(new MeshBasicMaterial({ color: 0xff8fa8, transparent: true, opacity: ghost ? 0.2 : 0.55, depthWrite: false }));
  const eyes: { mesh: Mesh; y: number }[] = [];
  const shines: Mesh[] = [];
  const ears: Group[] = [];
  const arms: Group[] = [];

  const driver = new Group();
  driver.position.set(-0.45, 0.48, 0);
  body.add(driver);
  ball(fur, 0, 0.4, 0, 0.36, 0.42, 0.38, driver);
  ball(a.kind === 'frog' || a.kind === 'penguin' || a.kind === 'fox' || a.kind === 'panda' ? light : fur, 0.18, 0.36, 0, 0.22, 0.3, 0.28, driver);
  // Arms hang from a shoulder pivot so one can wave; legs go into the footwell.
  const shoulder = new Vector3(0.05, 0.6, 0);
  const hand = new Vector3(0.6, 0.4, 0);
  for (const side of [-1, 1]) {
    const s = shoulder.clone().setZ(side * 0.32);
    const h = hand.clone().setZ(side * 0.16).sub(s);
    const pivot = new Group();
    pivot.position.copy(s);
    driver.add(pivot);
    arms.push(pivot);
    const arm = add(new CapsuleGeometry(0.09, h.length(), 6, 12), limb, h.x / 2, h.y / 2, h.z / 2, pivot);
    arm.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), h.clone().normalize());
    ball(limb, h.x, h.y, h.z, 0.12, 0.11, 0.12, pivot);
    const leg = add(new CapsuleGeometry(0.12, 0.45, 6, 12).rotateZ(Math.PI / 2), limb, 0.45, 0.06, side * 0.2, driver);
    leg.castShadow = false;
  }
  if (a.kind === 'penguin') {
    const scarf = plush(0xd8323c);
    add(new TorusGeometry(0.27, 0.075, 10, 24).rotateX(Math.PI / 2), scarf, 0.02, 0.78, 0, driver);
    const end = add(new BoxGeometry(0.06, 0.34, 0.14), scarf, -0.22, 0.62, 0.2, driver);
    end.rotation.set(0.3, 0, -0.5);
  }

  const hd = new Group();
  hd.position.set(0.06, 1.18, 0);
  driver.add(hd);
  const R = 0.56;
  ball(fur, 0, 0, 0, R, R * 0.94, R * 1.02, hd);
  const onHead = (lat: number, lon: number, r = R) =>
    new Vector3(Math.cos(lat) * Math.cos(lon) * r, Math.sin(lat) * r * 0.94, Math.cos(lat) * Math.sin(lon) * r);
  const eyeBall = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => {
    eyes.push({ mesh: ball(eye, x, y, z, sx, sy, sz, hd), y: sy });
  };

  if (a.kind === 'frog') {
    for (const side of [-1, 1]) {
      const at = onHead(0.62, side * 0.5);
      ball(fur, at.x, at.y, at.z, 0.17, 0.17, 0.17, hd);
      ball(light, at.x + 0.08, at.y + 0.02, at.z, 0.12, 0.13, 0.13, hd);
      eyeBall(at.x + 0.17, at.y + 0.02, at.z, 0.065, 0.075, 0.065);
      shines.push(ball(shine, at.x + 0.22, at.y + 0.06, at.z - 0.02, 0.02, 0.02, 0.02, hd));
    }
    const mouth = add(new TorusGeometry(0.2, 0.012, 4, 24, Math.PI * 0.7), thread, R * 0.93, -0.1, 0, hd);
    mouth.rotation.set(0, Math.PI / 2, Math.PI + Math.PI * 0.15);
  } else {
    for (const side of [-1, 1]) {
      const at = onHead(0.1, side * 0.32, R * 0.99);
      if (a.kind === 'panda') {
        const patch = ball(plush(0x1d1d22), at.x - 0.02, at.y - 0.01, at.z, 0.07, 0.11, 0.09, hd);
        patch.rotation.x = side * 0.5;
      }
      eyeBall(at.x + 0.01, at.y, at.z, 0.055, 0.075, 0.06);
      shines.push(ball(shine, at.x + 0.05, at.y + 0.025, at.z - side * 0.01, 0.014, 0.014, 0.014, hd));
      const ck = onHead(-0.1, side * 0.62, R * 1.03);
      const c = add(new CircleGeometry(0.075, 20), blush, ck.x, ck.y, ck.z, hd);
      c.quaternion.setFromUnitVectors(new Vector3(0, 0, 1), ck.clone().normalize());
      c.castShadow = false;
    }
    if (a.kind === 'penguin') {
      ball(light, R * 0.42, -0.06, 0, 0.3, 0.32, 0.36, hd);
      const beak = add(new CapsuleGeometry(0.05, 0.12, 4, 10).rotateZ(Math.PI / 2), noseMat, R * 0.98, -0.06, 0, hd);
      beak.scale.set(1, 0.7, 1.4);
      ball(fur, -0.05, R * 0.95, 0, 0.06, 0.12, 0.04, hd);
    } else if (a.kind === 'pig') {
      const snout = add(new CylinderGeometry(0.13, 0.14, 0.12, 24).rotateZ(Math.PI / 2), inner, R * 0.95, -0.1, 0, hd);
      snout.scale.set(1, 0.8, 1.15);
      for (const z of [-0.045, 0.045]) ball(noseMat, R * 0.95 + 0.06, -0.1, z, 0.02, 0.035, 0.02, hd);
    } else {
      const big = a.kind === 'fox' ? 0.2 : a.kind === 'bunny' || a.kind === 'cat' ? 0.15 : 0.19;
      const muzzle = ball(light, R * 0.8, -0.12, 0, big * 0.9, big * 0.75, big * 1.15, hd);
      if (a.kind === 'fox') muzzle.position.x += 0.05;
      ball(noseMat, R * 0.8 + big * 0.85 + (a.kind === 'fox' ? 0.05 : 0), -0.07, 0, 0.045, 0.035, 0.055, hd);
      const mouth = add(new TorusGeometry(0.035, 0.008, 4, 12, Math.PI), thread, R * 0.8 + big * 0.86, -0.15, 0, hd);
      mouth.rotation.set(0, Math.PI / 2, Math.PI);
      if (a.kind === 'cat' || a.kind === 'fox') {
        for (const side of [-1, 1]) {
          for (const tilt of [-0.12, 0.12]) {
            const w = add(new BoxGeometry(0.004, 0.004, 0.22), thread, R * 0.86, -0.12 + tilt * 0.3, side * 0.2, hd);
            w.rotation.x = tilt * side;
          }
        }
      }
    }
  }

  // Ears hang from a pivot at their base, so they can wobble.
  for (const side of [-1, 1]) {
    const pivot = (at: Vector3) => {
      const g = new Group();
      g.position.copy(at);
      g.userData.side = side;
      hd.add(g);
      ears.push(g);
      return g;
    };
    if (a.ears === 'round') {
      const g = pivot(onHead(0.95, side * 1.1));
      g.rotation.y = side * 0.7;
      ball(a.kind === 'panda' ? inner : fur, 0, 0, 0, 0.15, 0.15, 0.07, g);
      if (a.kind !== 'panda') ball(inner, 0, -0.01, side * 0.035, 0.09, 0.09, 0.04, g);
    } else if (a.ears === 'long') {
      const g = pivot(onHead(1.1, side * 1.2));
      const ear = new Group();
      ear.rotation.set(-side * 0.22, 0, -0.35);
      g.add(ear);
      ball(fur, 0, 0.32, 0, 0.11, 0.36, 0.06, ear);
      ball(inner, 0.035, 0.3, 0, 0.06, 0.28, 0.035, ear);
    } else if (a.ears === 'pointy') {
      const g = pivot(onHead(1.0, side * 1.0).add(new Vector3(0, 0.08, 0)));
      const cone = add(new CylinderGeometry(0, 0.16, 0.3, 4, 1), fur, 0, 0, 0, g);
      cone.rotation.set(-side * 0.3, Math.PI / 4, 0);
      cone.scale.set(1, 1, 0.55);
      const tip = add(new CylinderGeometry(0, 0.09, 0.18, 4, 1), inner, 0.035, -0.01, -side * 0.01, g);
      tip.rotation.set(-side * 0.3, Math.PI / 4, 0);
      tip.scale.set(1, 1, 0.4);
    } else if (a.ears === 'floppy') {
      const g = pivot(onHead(0.9, side * 1.05));
      const ear = add(new CylinderGeometry(0, 0.15, 0.26, 3, 1), fur, 0.06, 0.02, 0, g);
      ear.rotation.set(-side * 0.9, 0, -1.2);
      ear.scale.set(1, 1, 0.45);
    }
  }

  const shadow = new Mesh(new PlaneGeometry(3.6, 2.6), new MeshBasicMaterial({ map: p.shadowTex, transparent: true, depthWrite: false, opacity: ghost ? 0.25 : 0.55 }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.03;
  root.add(shadow);

  const flames: Sprite[] = [];
  for (const z of [-0.32, 0.32]) {
    const f = new Sprite(new SpriteMaterial({ map: p.flameTex, transparent: true, blending: AdditiveBlending, depthWrite: false }));
    f.position.set(-1.72, 0.72, z);
    f.visible = false;
    body.add(f);
    flames.push(f);
  }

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
  return {
    root, body, driver, head: hd, wheels, steer, wheel, brake, flames, tag, mats, eyes, shines, ears, arms, slot,
    pitch: 0, pitchV: 0, roll: 0, rollV: 0, ear: 0, earV: 0, lean: 0, squint: 0, lastF: 0, spin: 0,
  };
}

/** Moves the suspension, wheels, driver and lights for this frame (display only). */
export function animateCar(c: CarView, o: { f: number; lat: number; yaw: number; steer: number; braking: boolean; boost: boolean; offroad: boolean; cheer?: boolean; dt: number; now: number }): void {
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
  const bump = o.offroad ? Math.sin(o.now / 37) * 0.03 + Math.sin(o.now / 23) * 0.02 : 0;
  // Soft, underdamped spring: plush ears keep wobbling after a jolt.
  [c.ear, c.earV] = spring(c.ear, c.earV, Math.max(-0.35, Math.min(0.35, accel * 0.012)) + bump * 4, 60, 4);
  c.body.rotation.z = c.pitch;
  c.body.rotation.x = c.roll;
  c.body.position.y = 0.02 + bump - Math.abs(c.pitch) * 0.4;
  c.lean += (-o.steer * 0.16 + c.roll * 1.5 - c.lean) * Math.min(1, dt * 8);
  c.driver.rotation.x = c.lean;
  c.head.rotation.x = c.lean * 0.8;
  c.head.rotation.z = -c.pitch * 3 + (o.boost ? 0.12 : 0) + (o.cheer ? 0.2 : 0);
  c.head.position.y = 1.18 + bump * 2;
  for (const e of c.ears) {
    e.rotation.z = c.ear;
    e.rotation.x = e.userData.side * c.roll * 3;
  }
  const blink = (o.now + c.slot * 977) % 3700 < 120;
  c.squint += ((o.boost || o.cheer ? 1 : 0) - c.squint) * Math.min(1, dt * 10);
  const shut = blink ? 0.9 : c.squint * 0.75;
  for (const e of c.eyes) e.mesh.scale.y = e.y * (1 - shut);
  for (const s of c.shines) s.visible = shut < 0.5;
  const wave = c.arms[1];
  const up = o.cheer ? 1.55 : 0;
  wave.rotation.z += (up - wave.rotation.z) * Math.min(1, dt * 8);
  wave.rotation.x = o.cheer ? 1.1 + Math.sin(o.now / 110) * 0.3 : wave.rotation.x * (1 - Math.min(1, dt * 8));
  c.wheel.rotation.x = -o.steer * 0.6;
  c.spin -= (o.f * 60 * dt) / REAR.r;
  for (const w of c.wheels) w.rotation.z = c.spin;
  for (const s of c.steer) s.rotation.y += (o.steer * 0.45 - s.rotation.y) * Math.min(1, dt * 14);
  c.brake.color.setHex(o.braking ? 0xff1a2c : 0xb3121f).multiplyScalar(o.braking ? 2.4 : 1.1);
  for (const f of c.flames) {
    f.visible = o.boost;
    if (o.boost) {
      const s = 0.6 + Math.random() * 0.45;
      f.scale.set(s * 1.1, s * 0.55, 1);
    }
  }
}

/** Ghosts fade out near the camera so they never hide the road. */
export function fadeCar(c: CarView, k: number): void {
  for (const mat of c.mats) mat.opacity = mat.userData.op * k;
}
