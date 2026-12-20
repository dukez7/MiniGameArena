// Sunset Drift's track props: item boxes, crates, rolling barrels, oil slicks, missiles and shield bubbles. Display only.
import {
  AdditiveBlending, BoxGeometry, CanvasTexture, CircleGeometry, Color, ConeGeometry, CylinderGeometry, Group,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, RepeatWrapping, ShaderMaterial, SphereGeometry, SRGBColorSpace,
  Shape, ShapeGeometry, TorusGeometry, Vector3, DoubleSide,
} from 'three';
import type { Fx } from './fx.ts';
import { barrelAt, EV_HIT, EV_SWAP, swapCancelled, EV_TRAP, MISSILE_TICKS, PORT_TICKS, TICK_MS, TRAP_ARM, TRAP_LIFE, type Run } from './core/sim.ts';
import { heightAt, type Track } from './core/track.ts';
import type { Pose } from './scene.ts';
import { crystal, rockGeometry } from './space.ts';

export function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat = true): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  return t;
}


const MAX_OIL = 24;
const MAX_MISSILES = 12;
const spot = (t: Track, i: number, off: number) => ({ x: t.x[i] - t.ty[i] * off, y: t.y[i] + t.tx[i] * off });
/** Road height under a point with no known track index (an oil slick): the nearest point decides. */
function groundAt(t: Track, x: number, y: number): number {
  let best = Infinity;
  let at = 0;
  for (let i = 0; i < t.n; i++) {
    const d = (t.x[i] - x) ** 2 + (t.y[i] - y) ** 2;
    if (d < best) [best, at] = [d, i];
  }
  return heightAt(t, at, x, y);
}

function giftTexture(): CanvasTexture {
  return canvasTex(128, 128, (g) => {
    const gr = g.createLinearGradient(0, 0, 128, 128);
    gr.addColorStop(0, '#ff8fb8');
    gr.addColorStop(1, '#ff5f8f');
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = 'rgba(255,255,255,0.28)';
    for (let k = -128; k < 256; k += 28) {
      g.beginPath();
      g.moveTo(k, 0);
      g.lineTo(k + 12, 0);
      g.lineTo(k + 140, 128);
      g.lineTo(k + 128, 128);
      g.fill();
    }
    g.fillStyle = '#ffe36a';
    g.fillRect(54, 0, 20, 128);
    g.fillRect(0, 54, 128, 20);
    g.fillStyle = '#fff6d0';
    g.font = '900 54px sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.strokeStyle = '#d23d6e';
    g.lineWidth = 6;
    g.strokeText('★', 64, 66);
    g.fillText('★', 64, 66);
  }, false);
}

function crateTexture(): CanvasTexture {
  return canvasTex(128, 128, (g) => {
    g.fillStyle = '#b97a3e';
    g.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 32) {
      g.fillStyle = y % 64 ? '#c98a4a' : '#ad6f36';
      g.fillRect(0, y + 2, 128, 28);
    }
    g.strokeStyle = '#7a4a22';
    g.lineWidth = 14;
    g.strokeRect(7, 7, 114, 114);
    g.beginPath();
    g.moveTo(10, 10);
    g.lineTo(118, 118);
    g.stroke();
    g.fillStyle = '#5a3416';
    for (const [x, y] of [[14, 14], [114, 14], [14, 114], [114, 114]]) g.fillRect(x - 3, y - 3, 6, 6);
  }, false);
}

function barrelTexture(): CanvasTexture {
  return canvasTex(256, 64, (g) => {
    g.fillStyle = '#2f8fd8';
    g.fillRect(0, 0, 256, 64);
    g.fillStyle = '#f4f1ea';
    g.fillRect(0, 26, 256, 12);
    g.fillStyle = '#1b5f99';
    g.fillRect(0, 0, 256, 5);
    g.fillRect(0, 59, 256, 5);
  });
}

function oilTexture(): CanvasTexture {
  return canvasTex(128, 128, (g) => {
    const blob = (x: number, y: number, r: number) => {
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    };
    g.fillStyle = 'rgba(14,10,22,0.92)';
    blob(64, 64, 44);
    blob(34, 50, 22);
    blob(92, 80, 24);
    blob(70, 28, 16);
    blob(40, 92, 14);
    const sheen = g.createLinearGradient(20, 20, 110, 110);
    sheen.addColorStop(0, 'rgba(120,60,255,0)');
    sheen.addColorStop(0.35, 'rgba(90,160,255,0.35)');
    sheen.addColorStop(0.55, 'rgba(255,120,220,0.3)');
    sheen.addColorStop(0.75, 'rgba(120,255,200,0)');
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = sheen;
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = 'rgba(255,255,255,0.35)';
    blob(52, 50, 6);
    blob(84, 74, 4);
  }, false);
}

/** A swirling swap portal: soft violet arms turning into a bright core, a glowing rim; `open` 0..1 fades and grows it. */
const portalMaterial = () => new ShaderMaterial({
  transparent: true,
  depthWrite: false,
  side: DoubleSide,
  blending: AdditiveBlending,
  uniforms: { time: { value: 0 }, open: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform float time; uniform float open; varying vec2 vUv;
    void main() {
      vec2 p = vUv * 2.0 - 1.0; float r = length(p); float a = atan(p.y, p.x);
      float arms = 0.5 + 0.5 * sin(a * 3.0 + r * 9.0 - time * 5.0);
      float body = smoothstep(1.0, 0.15, r);
      float rim = exp(-pow((r - 0.86) * 9.0, 2.0));
      float core = exp(-r * r * 9.0);
      vec3 col = mix(vec3(0.36, 0.16, 0.9), vec3(0.45, 0.85, 1.0), arms) * body * (0.35 + 0.65 * arms) + vec3(0.85, 0.6, 1.0) * rim * 1.3 + vec3(1.0) * core * 0.8;
      gl_FragColor = vec4(col * open * smoothstep(1.0, 0.94, r), 1.0);
    }`,
});
const ease = (u: number) => u * u * (3 - 2 * u);

/** A soft rim-lit bubble: clear in the middle, glowing at the edge. */
const bubbleMaterial = () => new ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: AdditiveBlending,
  uniforms: { color: { value: new Color(0x7fe0ff) }, time: { value: 0 } },
  vertexShader: `varying vec3 vN; varying vec3 vV;
    void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform vec3 color; uniform float time; varying vec3 vN; varying vec3 vV;
    void main() { float d = abs(dot(vN, vV)); float f = pow(1.0 - d, 1.6) * smoothstep(0.0, 0.35, d); float w = 0.85 + 0.15 * sin(time * 3.0 + vN.y * 4.0); gl_FragColor = vec4(color * (0.05 + f * 0.75) * w, 1.0); }`,
});

interface Flight { from: Vector3; target: number; shooter: number; hit: boolean; trail: number }
/** A kart on screen, for the effects. */
export interface Car { run: Run; pose: Pose; root: Object3D }
interface CarFx {
  hit: number; block: number; boost: number; traps: number; shieldAt: number; bubble: Mesh | null; stars: Group | null; trail: number;
  /** Swap portal: the mesh, when the kart went in (and from which tick), when it came out, the warning's anchor, the last swirl puff. */
  portal: Mesh<CircleGeometry, ShaderMaterial> | null; inFrom: number; inT: number; out: number; outT: number; warn: number; warnT: number; swirl: number;
}

function starGeometry(): ShapeGeometry {
  const sh = new Shape();
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2 + Math.PI / 2;
    const r = k % 2 ? 0.11 : 0.26;
    if (k) sh.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    else sh.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return new ShapeGeometry(sh);
}

export class Props {
  readonly group = new Group();
  private track: Track | null = null;
  private boxes: Group[] = [];
  private boxShown: number[] = [];
  private crates: Mesh[] = [];
  private barrels: Group[] = [];
  private oil: Mesh[] = [];
  private missiles: Group[] = [];
  private flights = new Map<number, Flight>();
  private bubbleMat = bubbleMaterial();
  private cars = new Map<Object3D, CarFx>();
  private splats = new Set<number>();
  private oilY = new Map<number, number>();
  private last = 0;
  private geo = {
    gift: new BoxGeometry(1.5, 1.5, 1.5),
    ribbon: new TorusGeometry(0.32, 0.09, 8, 16),
    crate: new BoxGeometry(2.2, 2.2, 2.2),
    rock: rockGeometry(),
    barrel: new CylinderGeometry(1.1, 1.1, 2.2, 20, 1),
    oil: new CircleGeometry(2.6, 24),
    bubble: new SphereGeometry(2.4, 48, 32),
    body: new CylinderGeometry(0.22, 0.22, 1.3, 10),
    nose: new ConeGeometry(0.22, 0.5, 10),
    fin: new BoxGeometry(0.5, 0.04, 0.6),
    flame: new SphereGeometry(0.28, 8, 6),
    star: starGeometry(),
  };
  private mat = {
    gift: new MeshStandardMaterial({ map: giftTexture(), roughness: 0.45, emissive: 0xff6f9f, emissiveIntensity: 0.25 }),
    ribbon: new MeshStandardMaterial({ color: 0xffe36a, roughness: 0.4 }),
    glow: new MeshBasicMaterial({ color: 0xffd0e4, transparent: true, opacity: 0.12, blending: AdditiveBlending, depthWrite: false }),
    crate: new MeshStandardMaterial({ map: crateTexture(), roughness: 0.85 }),
    rock: new MeshStandardMaterial({ color: 0x6b5a73, emissive: 0x2a1408, roughness: 0.9, vertexColors: true }),
    barrel: new MeshStandardMaterial({ map: barrelTexture(), roughness: 0.4, metalness: 0.3 }),
    lid: new MeshStandardMaterial({ color: 0x1b5f99, roughness: 0.4, metalness: 0.3 }),
    oil: new MeshStandardMaterial({ map: oilTexture(), transparent: true, roughness: 0.35, metalness: 0, envMapIntensity: 0.05, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    missile: new MeshStandardMaterial({ color: 0xf04848, roughness: 0.35, metalness: 0.2 }),
    tip: new MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.4 }),
    flame: new MeshBasicMaterial({ color: 0xffb040, transparent: true, opacity: 0.9, blending: AdditiveBlending, depthWrite: false }),
    star: new MeshBasicMaterial({ color: 0xffe36a, side: DoubleSide }),
  };

  private fx: Fx;

  constructor(fx: Fx) {
    this.fx = fx;
  }

  build(t: Track): void {
    this.track = t;
    this.group.clear();
    this.flights.clear();
    this.splats.clear();
    this.oilY.clear();
    this.boxes = t.boxes.map((b, k) => {
      const g = t.space ? crystal(k % 2 ? 0xd16bff : 0x5fe8ff) : new Group();
      if (t.space) {
        const p = spot(t, b.i, b.off);
        g.position.set(p.x, 1.3, -p.y);
        g.userData.phase = b.i * 0.37 + b.off;
        g.userData.y = heightAt(t, b.i, p.x, p.y);
        this.group.add(g);
        return g;
      }
      const cube = new Mesh(this.geo.gift, this.mat.gift);
      cube.castShadow = true;
      const bow = new Group();
      for (const s of [-1, 1]) {
        const loop = new Mesh(this.geo.ribbon, this.mat.ribbon);
        loop.position.set(s * 0.28, 0.9, 0);
        loop.rotation.set(0, Math.PI / 2, s * 0.5);
        bow.add(loop);
      }
      const glow = new Mesh(this.geo.bubble, this.mat.glow);
      glow.scale.setScalar(0.55);
      g.add(cube, bow, glow);
      const p = spot(t, b.i, b.off);
      g.position.set(p.x, 1.3, -p.y);
      g.userData.phase = b.i * 0.37 + b.off;
      g.userData.y = heightAt(t, b.i, p.x, p.y);
      this.group.add(g);
      return g;
    });
    this.boxShown = t.boxes.map(() => 1);
    this.crates = t.crates.map((c) => {
      const m = t.space ? new Mesh(this.geo.rock, this.mat.rock) : new Mesh(this.geo.crate, this.mat.crate);
      if (t.space) m.scale.setScalar(1.3);
      const p = spot(t, c.i, c.off);
      m.position.set(p.x, heightAt(t, c.i, p.x, p.y) + 1.1, -p.y);
      m.rotation.y = Math.atan2(t.ty[c.i], t.tx[c.i]) + 0.25;
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
      return m;
    });
    this.barrels = t.barrels.map((lane) => {
      const g = new Group();
      const roll = new Group();
      const body = new Mesh(this.geo.barrel, [this.mat.barrel, this.mat.lid, this.mat.lid]);
      body.castShadow = true;
      roll.add(body);
      g.add(roll);
      // The barrel's axis runs along the road, so it rolls across it.
      g.rotation.y = Math.atan2(t.ty[lane.i], t.tx[lane.i]);
      roll.rotation.z = Math.PI / 2;
      this.group.add(g);
      return g;
    });
    this.oil = Array.from({ length: MAX_OIL }, () => {
      const m = new Mesh(this.geo.oil, this.mat.oil);
      m.rotation.x = -Math.PI / 2;
      m.receiveShadow = true;
      m.visible = false;
      this.group.add(m);
      return m;
    });
    this.missiles = Array.from({ length: MAX_MISSILES }, () => {
      const g = new Group();
      const body = new Mesh(this.geo.body, this.mat.missile);
      body.rotation.z = -Math.PI / 2;
      const nose = new Mesh(this.geo.nose, this.mat.tip);
      nose.rotation.z = -Math.PI / 2;
      nose.position.x = 0.9;
      const fins = new Mesh(this.geo.fin, this.mat.tip);
      fins.position.x = -0.5;
      const fins2 = fins.clone();
      fins2.rotation.x = Math.PI / 2;
      const flame = new Mesh(this.geo.flame, this.mat.flame);
      flame.position.x = -0.85;
      flame.scale.set(1.6, 0.8, 0.8);
      g.add(body, nose, fins, fins2, flame);
      g.scale.setScalar(1.8);
      g.visible = false;
      this.group.add(g);
      return g;
    });
  }

  /** Per-kart state the effects compare against: what was last seen, the bubble and the dizzy stars. */
  private carFx(root: Object3D, r: Run): CarFx {
    let c = this.cars.get(root);
    if (!c) {
      c = { hit: r.hitAt, block: r.blockAt, boost: r.boostAt, traps: r.trapsHit.length, shieldAt: -1, bubble: null, stars: null, trail: 0, portal: null, inFrom: -1, inT: 0, out: r.portedAt, outT: -1e9, warn: -1, warnT: 0, swirl: 0 };
      this.cars.set(root, c);
    }
    return c;
  }

  /**
   * `r`: the followed run (boxes and crates are drawn as that racer sees them); `tick`: the display tick, fractional;
   * `cars`: every kart on screen, the followed one first.
   */
  update(r: Run, tick: number, cars: Car[], now: number): void {
    const t = this.track;
    if (!t) return;
    const fx = this.fx;
    const s = now / 1000;
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0);
    this.last = now;
    const poses = new Map(cars.map((c) => [c.run.slot, c.pose]));
    const lift = new Map(cars.map((c) => [c.run.slot, c.root.position.y]));

    this.boxes.forEach((g, k) => {
      const want = r.boxAt[k] > r.tick ? 0 : 1;
      if (want < this.boxShown[k]) {
        const at = g.position.clone();
        const cols = t.space ? [0x5fe8ff, 0xd16bff, 0xffffff, 0xbff4ff] : [0xff8fb8, 0xff5f8f, 0xffe36a, 0xfff6d0];
        fx.scatter(at, 18, cols, 7, 0.22);
        fx.ring(at, t.space ? 0xbfe8ff : 0xffc0dc, 0.4, 2.4, 0.35, false);
        for (let n = 0; n < 10; n++) fx.glowAt(at, n % 2 ? cols[1] : 0xffffff, 0.5, 0.5, 8, 2);
      }
      this.boxShown[k] = want ? Math.min(1, this.boxShown[k] + dt * 3) : 0;
      const k2 = this.boxShown[k];
      g.visible = k2 > 0;
      g.scale.setScalar(k2 < 1 ? k2 * (1.2 - 0.2 * k2) : 1);
      g.position.y = g.userData.y + 1.3 + Math.sin(s * 2.4 + g.userData.phase) * 0.18;
      g.rotation.y = s * 1.3 + g.userData.phase;
      g.rotation.x = t.space ? 0 : 0.35;
    });
    this.crates.forEach((m, k) => {
      if (r.cratesGone[k] && m.visible) {
        fx.scatter(m.position, 14, t.space ? [0x6b5a73, 0x3a2a3a, 0xff9a5a] : [0xc98a4a, 0xad6f36, 0x7a4a22], 8, 0.3);
        for (let n = 0; n < 6; n++) fx.smokeAt(m.position, t.space ? 0x8a7a96 : 0xd8bc90, 0.8, 0.7, 5, 0.4);
      }
      m.visible = !r.cratesGone[k];
    });
    t.barrels.forEach((lane, k) => {
      const b = barrelAt(t, lane, tick);
      const p = spot(t, b.i, b.off);
      const g = this.barrels[k];
      g.position.set(p.x, heightAt(t, b.i, p.x, p.y) + 1.1, -p.y);
      (g.children[0] as Group).rotation.x = -b.off / 1.1;
    });

    let o = 0;
    let m = 0;
    for (const e of r.events) {
      if (e[1] === EV_TRAP && o < MAX_OIL && tick >= e[0] - TRAP_ARM && tick < e[0] + TRAP_LIFE) {
        const mesh = this.oil[o++];
        mesh.visible = true;
        const key = e[0] * 64 + e[2];
        let y = this.oilY.get(key);
        if (y === undefined) this.oilY.set(key, (y = groundAt(t, e[4] / 10, e[5] / 10)));
        mesh.position.set(e[4] / 10, y + 0.05, -e[5] / 10);
        if (!this.splats.has(key)) {
          this.splats.add(key);
          fx.scatter(mesh.position, 10, [0x1a1420, 0x2a1f3a], 4, 0.16, y);
        }
        // Spreads out while it arms, shrinks away at the end.
        const grow = Math.min(1, (tick - e[0] + TRAP_ARM) / TRAP_ARM);
        const fade = Math.min(1, (e[0] + TRAP_LIFE - tick) / 60);
        mesh.scale.setScalar(Math.max(0.05, 0.4 + 0.6 * (1 - (1 - grow) ** 3)) * fade);
        mesh.rotation.z = e[0] * 0.7;
      }
      if (e[1] !== EV_HIT) continue;
      const key = e[0] * 64 + e[2];
      const from = e[0] - MISSILE_TICKS;
      let f = this.flights.get(key);
      if (tick < from || tick >= e[0] + 10) {
        if (f && tick >= e[0] + 10) this.flights.delete(key);
        continue;
      }
      const target = poses.get(e[3]);
      if (!target) continue;
      if (!f) {
        const sp = poses.get(e[2]) ?? target;
        f = { from: new Vector3(sp.x + sp.hx * 1.5, (lift.get(e[2]) ?? lift.get(e[3]) ?? 0) + 1.2, -(sp.y + sp.hy * 1.5)), target: e[3], shooter: e[2], hit: false, trail: 0 };
        this.flights.set(key, f);
        fx.ring(f.from, 0xffb040, 0.2, 2.6, 0.3, false);
        for (let n = 0; n < 6; n++) fx.glowAt(f.from, 0xffd080, 0.9, 0.25, 4);
      }
      const k = (tick - from) / MISSILE_TICKS;
      if (k >= 1) {
        if (!f.hit) {
          f.hit = true;
          fx.blast(new Vector3(target.x, (lift.get(e[3]) ?? 0) + 1, -target.y));
        }
        continue;
      }
      if (m >= MAX_MISSILES) continue;
      const g = this.missiles[m++];
      g.visible = true;
      const to = new Vector3(target.x, (lift.get(e[3]) ?? 0) + 0.9, -target.y);
      const at = f.from.clone().lerp(to, k * k * (3 - 2 * k));
      at.y += Math.sin(k * Math.PI) * 2;
      const k2 = Math.min(1, k + 0.02);
      const ahead = f.from.clone().lerp(to, k2 * k2 * (3 - 2 * k2));
      ahead.y += Math.sin(k2 * Math.PI) * 2;
      g.position.copy(at);
      g.lookAt(ahead);
      g.rotateY(-Math.PI / 2);
      (g.children[4] as Mesh).scale.x = 1.3 + Math.sin(s * 40) * 0.4;
      if (now - f.trail > 18) {
        f.trail = now;
        const tail = at.clone().addScaledVector(ahead.clone().sub(at).normalize(), -1.4);
        fx.smokeAt(tail, 0xd8d2cc, 0.55, 0.9, 0.6, 0.55);
        fx.glowAt(tail, 0xffa040, 0.7, 0.12, 0.5);
      }
    }
    for (; o < MAX_OIL; o++) this.oil[o].visible = false;
    for (; m < MAX_MISSILES; m++) this.missiles[m].visible = false;

    for (const { run: q, pose: p, root } of cars) {
      const c = this.carFx(root, q);
      const gy = root.position.y;
      const kart = new Vector3(p.x, gy + 1, -p.y);
      const fresh = (at: number) => at >= 0 && at > q.tick - 5;
      if (q.hitAt !== c.hit) {
        c.hit = q.hitAt;
        if (fresh(q.hitAt)) {
          fx.ring(kart, 0xffe08a, 0.4, 2.2, 0.3, false);
          for (let n = 0; n < 8; n++) fx.glowAt(kart, 0xfff0a0, 0.6, 0.4, 7, 3);
        }
      }
      if (q.trapsHit.length !== c.traps) {
        if (q.trapsHit.length > c.traps) fx.scatter(new Vector3(p.x, gy + 0.3, -p.y), 16, [0x1a1420, 0x3a2f4a], 6, 0.18, gy);
        c.traps = q.trapsHit.length;
      }
      if (q.blockAt !== c.block) {
        c.block = q.blockAt;
        if (fresh(q.blockAt)) {
          fx.ring(kart, 0x7fe0ff, 1.5, 5, 0.45, false);
          fx.scatter(kart, 22, [0x7fe0ff, 0xc8f4ff, 0xffffff], 8, 0.2);
        }
      }
      if (q.boostAt !== c.boost) {
        c.boost = q.boostAt;
        if (fresh(q.boostAt)) fx.ring(new Vector3(p.x - p.hx * 1.2, gy + 0.15, -(p.y - p.hy * 1.2)), 0xffa040, 0.6, 4.5, 0.4);
      }
      if (q.boost > 0 && now - c.trail > 24) {
        c.trail = now;
        fx.glowAt(new Vector3(p.x - p.hx * 1.9, gy + 0.5, -(p.y - p.hy * 1.9)), Math.random() < 0.5 ? 0xff8a2a : 0xffd36a, 0.7, 0.25, 1);
      }

      // Shield bubble: pops in with an overshoot and breathes while it lasts.
      const on = q.shield > 0;
      if (on && !c.bubble) {
        c.bubble = new Mesh(this.geo.bubble, this.bubbleMat);
        c.bubble.position.set(0, 1.1, 0);
        root.add(c.bubble);
      }
      if (on && c.shieldAt < 0) c.shieldAt = now;
      if (!on) c.shieldAt = -1;
      if (c.bubble) {
        c.bubble.visible = on;
        if (on) {
          const u = Math.min(1, (now - c.shieldAt) / 280);
          const pop = 1 + 2.7 * (u - 1) ** 3 + 1.7 * (u - 1) ** 2;
          const breathe = 1 + Math.sin(s * 5) * 0.03;
          c.bubble.scale.setScalar(1.1 * pop * breathe);
        }
      }

      this.portal(c, q, p, root, now);

      // Dizzy stars circle the driver's head during a spin-out.
      const dizzy = q.stun > 0;
      if (dizzy && !c.stars) {
        c.stars = new Group();
        for (let n = 0; n < 3; n++) {
          const st = new Mesh(this.geo.star, this.mat.star);
          st.position.set(Math.cos((n / 3) * Math.PI * 2) * 0.8, 0, Math.sin((n / 3) * Math.PI * 2) * 0.8);
          c.stars.add(st);
        }
        c.stars.position.set(-0.2, 2.75, 0);
        root.add(c.stars);
      }
      if (c.stars) {
        c.stars.visible = dizzy;
        c.stars.rotation.y = s * 7;
        for (const st of c.stars.children) st.rotation.y = -s * 7 + Math.PI / 2;
      }
    }
    this.bubbleMat.uniforms.time.value = s;
  }

  /**
   * Swap portals. The user rises, spins and shrinks into a portal over its head; the target gets a portal over its head
   * for the warning and is pulled up into it at the end (unless shielded); both drop out of a closing portal at the new spot.
   */
  private portal(c: CarFx, q: Run, p: Pose, root: Object3D, now: number): void {
    const fx = this.fx;
    const gy = root.position.y;
    const top = (y: number) => new Vector3(p.x, y, -p.y);
    let open = 0;
    let pull = 0;
    const at = gy + 4.2;
    const warn = q.events.find((e) => e[1] === EV_SWAP && e[3] === q.slot && q.tick >= e[0] - PORT_TICKS && q.tick < e[0] && !swapCancelled(e, q.events));
    if (q.port) {
      if (c.inFrom !== q.portFrom) [c.inFrom, c.inT] = [q.portFrom, now - (q.tick - q.portFrom) * TICK_MS];
      const u = Math.min(1, (now - c.inT) / (Math.max(30, q.portEnd - q.portFrom) * TICK_MS));
      open = Math.min(1, u * 3);
      pull = q.portEnd > q.portFrom ? ease(u) : 1;
    } else if (warn) {
      if (c.warn !== warn[0]) [c.warn, c.warnT] = [warn[0], now - (q.tick - warn[0] + PORT_TICKS) * TICK_MS];
      const u = Math.min(1, (now - c.warnT) / (PORT_TICKS * TICK_MS));
      open = Math.min(1, u * 3);
      if (q.shield <= 0) pull = u > 0.72 ? ease((u - 0.72) / 0.28) : 0;
    }
    if (q.portedAt !== c.out) {
      c.out = q.portedAt;
      if (q.portedAt >= 0 && q.portedAt > q.tick - 30) {
        c.outT = now - (q.tick - q.portedAt) * TICK_MS;
        fx.ring(top(at), 0xd8b8ff, 0.6, 4.5, 0.5, false);
        fx.scatter(top(gy + 4.5), 20, [0xb98cff, 0x7fe0ff, 0xffffff], 7, 0.22, gy);
      }
    }
    const v = (now - c.outT) / 650;
    if (!open && v < 1) {
      open = 1 - ease(Math.max(0, v));
      pull = 1 - ease(Math.min(1, v / 0.7));
    }
    // The warning ends: blocked by a shield, called off, or the swap went through. The portal bursts.
    if (c.warn >= 0 && !warn) {
      c.warn = -1;
      fx.ring(top(at), q.blockAt >= 0 && q.blockAt > q.tick - 5 ? 0x7fe0ff : 0xd8b8ff, 1, 5, 0.45, false);
      fx.scatter(top(at), 18, [0xb98cff, 0x7fe0ff, 0xffffff], 6, 0.2, gy);
    }
    if (open > 0.01 && !c.portal) {
      c.portal = new Mesh(new CircleGeometry(2.3, 48), portalMaterial());
      c.portal.rotation.x = -Math.PI / 2;
      this.group.add(c.portal);
    }
    if (c.portal) {
      c.portal.visible = open > 0.01;
      c.portal.position.set(p.x, at, -p.y);
      c.portal.scale.setScalar(0.3 + 0.7 * ease(Math.min(1, open)));
      c.portal.material.uniforms.open.value = open;
      c.portal.material.uniforms.time.value = now / 1000;
    }
    // Pulled up: lift toward the portal, a quickening spin, and a shrink over the last stretch.
    root.position.y = gy + pull * (at - gy - 0.6);
    root.rotation.y += pull * pull * Math.PI * 4;
    root.scale.setScalar(Math.max(0.001, pull < 0.6 ? 1 : 1 - (pull - 0.6) / 0.4));
    if (open > 0.3 && now - c.swirl > 40) {
      c.swirl = now;
      const a = now / 160;
      fx.glowAt(new Vector3(p.x + Math.cos(a) * 1.6, gy + 0.6 + pull * 3, -p.y + Math.sin(a) * 1.6), Math.random() < 0.5 ? 0xb98cff : 0x7fe0ff, 0.3, 0.6, 0.6, 5);
    }
  }
}
