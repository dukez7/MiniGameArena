// Sunset Drift's item effects: soft particles, shockwave rings, glow and smoke puffs. Display only, pooled.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, DynamicDrawUsage, Group,
  Mesh, MeshBasicMaterial, NormalBlending, PlaneGeometry, Points, ShaderMaterial, Vector3,
  type Blending, type Camera,
} from 'three';

const RINGS = 14;

function ringTex(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(255,255,255,0)');
  r.addColorStop(0.55, 'rgba(255,255,255,0)');
  r.addColorStop(0.8, 'rgba(255,255,255,0.35)');
  r.addColorStop(0.9, 'rgba(255,255,255,1)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return new CanvasTexture(c);
}

/** Soft round particles with their own colour, alpha and size each. */
class Puffs {
  readonly points: Points<BufferGeometry, ShaderMaterial>;
  private life: Float32Array;
  private max: Float32Array;
  private vel: Float32Array;
  private grow: Float32Array;
  private size0: Float32Array;
  private a0: Float32Array;
  private floor: Float32Array;
  private next = 0;

  private n: number;
  private rise: number;

  constructor(n: number, blending: Blending, rise: number) {
    this.n = n;
    this.rise = rise;
    const g = new BufferGeometry();
    const attr = (k: number) => new BufferAttribute(new Float32Array(n * k), k).setUsage(DynamicDrawUsage);
    g.setAttribute('position', attr(3));
    g.setAttribute('color', attr(3));
    g.setAttribute('alpha', attr(1));
    g.setAttribute('size', attr(1));
    this.points = new Points(g, new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending,
      vertexShader: `attribute float alpha; attribute float size; attribute vec3 color; varying float vA; varying vec3 vC;
        void main() { vA = alpha; vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = min(size * 600.0 / -mv.z, 160.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying float vA; varying vec3 vC;
        void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = vA * smoothstep(1.0, 0.2, d); if (a < 0.01) discard; gl_FragColor = vec4(vC, a);
        #include <colorspace_fragment>
      }`,
    }));
    this.points.frustumCulled = false;
    this.life = new Float32Array(n);
    this.max = new Float32Array(n);
    this.vel = new Float32Array(n * 3);
    this.grow = new Float32Array(n);
    this.size0 = new Float32Array(n);
    this.a0 = new Float32Array(n);
    this.floor = new Float32Array(n);
  }

  add(p: Vector3, color: Color, size: number, life: number, vx = 0, vy = 0, vz = 0, grow = 1, alpha = 1, floor = p.y - 1): void {
    const i = this.next;
    this.next = (this.next + 1) % this.n;
    const g = this.points.geometry.attributes;
    (g.position as BufferAttribute).setXYZ(i, p.x, p.y, p.z);
    (g.color as BufferAttribute).setXYZ(i, color.r, color.g, color.b);
    this.life[i] = this.max[i] = life;
    this.vel.set([vx, vy, vz], i * 3);
    this.grow[i] = grow;
    this.size0[i] = size;
    this.a0[i] = alpha;
    this.floor[i] = floor + 0.08;
  }

  update(dt: number): void {
    const g = this.points.geometry.attributes;
    const pos = g.position as BufferAttribute;
    const al = g.alpha as BufferAttribute;
    const sz = g.size as BufferAttribute;
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) {
        al.setX(i, 0);
        continue;
      }
      this.life[i] -= dt;
      const k = 1 - Math.max(0, this.life[i]) / this.max[i];
      this.vel[i * 3 + 1] += this.rise * dt;
      const drag = Math.exp(-dt * 2.5);
      for (let c = 0; c < 3; c++) this.vel[i * 3 + c] *= drag;
      let y = pos.getY(i) + this.vel[i * 3 + 1] * dt;
      if (y < this.floor[i]) {
        y = this.floor[i];
        this.vel[i * 3 + 1] = Math.abs(this.vel[i * 3 + 1]) * 0.3;
      }
      pos.setXYZ(i, pos.getX(i) + this.vel[i * 3] * dt, y, pos.getZ(i) + this.vel[i * 3 + 2] * dt);
      sz.setX(i, this.size0[i] * (1 + k * this.grow[i]));
      al.setX(i, this.a0[i] * (1 - k) * Math.min(1, k * 12));
    }
    pos.needsUpdate = al.needsUpdate = sz.needsUpdate = g.color.needsUpdate = true;
  }
}

interface Ring { mesh: Mesh<PlaneGeometry, MeshBasicMaterial>; life: number; max: number; r0: number; r1: number; flat: boolean }

export class Fx {
  readonly group = new Group();
  private rings: Ring[] = [];
  private nextRing = 0;
  private glow = new Puffs(260, AdditiveBlending, 1.5);
  private smoke = new Puffs(320, NormalBlending, 1.2);
  private bits = new Puffs(320, NormalBlending, -16);
  private sparks = new Puffs(260, AdditiveBlending, -10);
  private col = new Color();

  constructor() {
    const tex = ringTex();
    for (let i = 0; i < RINGS; i++) {
      const mesh = new Mesh(new PlaneGeometry(2, 2), new MeshBasicMaterial({ map: tex, transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }));
      mesh.visible = false;
      this.rings.push({ mesh, life: 0, max: 1, r0: 1, r1: 1, flat: true });
      this.group.add(mesh);
    }
    this.group.add(this.smoke.points, this.bits.points, this.glow.points, this.sparks.points);
  }

  /** `n` soft bits flung up and out from `at`, every other one with a glowing spark. */
  scatter(at: Vector3, n: number, colors: number[], speed: number, size: number, floor = at.y - 1): void {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const sp = speed * (0.4 + Math.random() * 0.8);
      const vy = speed * (0.6 + Math.random() * 0.9);
      this.col.set(colors[k % colors.length]);
      const life = 0.6 + Math.random() * 0.5;
      this.bits.add(at, this.col, size * (1.2 + Math.random()), life, Math.cos(a) * sp, vy, Math.sin(a) * sp, -0.6, 1, floor);
      if (k % 2 === 0) this.sparks.add(at, this.col, size * 1.4, life * 0.7, Math.cos(a) * sp * 1.2, vy, Math.sin(a) * sp * 1.2, -0.7, 0.9, floor);
    }
  }

  /** A ring that grows from `r0` to `r1`: flat on the ground, or facing the camera. */
  ring(at: Vector3, color: number, r0: number, r1: number, life: number, flat = true): void {
    const r = this.rings[this.nextRing];
    this.nextRing = (this.nextRing + 1) % RINGS;
    r.mesh.position.copy(at);
    r.mesh.material.color.set(color);
    r.mesh.visible = true;
    Object.assign(r, { life, max: life, r0, r1, flat });
  }

  glowAt(at: Vector3, color: number, size: number, life: number, spread = 0, up = 0, alpha = 1): void {
    this.glow.add(at, this.col.set(color), size, life, (Math.random() - 0.5) * spread, up + Math.random() * spread * 0.3, (Math.random() - 0.5) * spread, 1.2, alpha);
  }

  smokeAt(at: Vector3, color: number, size: number, life: number, spread = 0, alpha = 0.7): void {
    this.smoke.add(at, this.col.set(color), size, life, (Math.random() - 0.5) * spread, Math.random() * spread * 0.4, (Math.random() - 0.5) * spread, 2.2, alpha);
  }

  /** A missile hit: fireball, smoke, a shockwave on the ground and debris. */
  blast(at: Vector3): void {
    const core = at.clone().add(new Vector3(0, 1.4, 0));
    for (let k = 0; k < 18; k++) this.glowAt(core, k % 3 ? 0xff5a10 : 0xffa030, 1.6 + Math.random() * 1.4, 0.35 + Math.random() * 0.3, 9, 3, 0.45);
    this.glowAt(core, 0xffe0a0, 3.5, 0.16, 0, 0, 0.6);
    for (let k = 0; k < 10; k++) this.smokeAt(at.clone().add(new Vector3(0, 0.8, 0)), k % 2 ? 0x9a9096 : 0xb8aea8, 0.7 + Math.random() * 0.5, 0.8 + Math.random() * 0.5, 7, 0.45);
    this.ring(new Vector3(at.x, 0.12, at.z), 0xffa040, 0.5, 7, 0.45);
    this.ring(at, 0xfff0c0, 0.3, 4, 0.25, false);
    this.scatter(at, 16, [0x2b2e36, 0xf04848, 0xffb040], 9, 0.22);
  }

  update(dt: number, cam: Camera): void {
    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      const k = 1 - Math.max(0, r.life) / r.max;
      const e = 1 - (1 - k) ** 3;
      r.mesh.scale.setScalar(r.r0 + (r.r1 - r.r0) * e);
      r.mesh.material.opacity = (1 - k) * (r.flat ? 0.9 : 0.6);
      if (r.flat) r.mesh.rotation.set(-Math.PI / 2, 0, 0);
      else r.mesh.quaternion.copy(cam.quaternion);
      r.mesh.visible = r.life > 0;
    }
    this.glow.update(dt);
    this.smoke.update(dt);
    this.bits.update(dt);
    this.sparks.update(dt);
  }
}
