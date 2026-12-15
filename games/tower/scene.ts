// Sky Tower's Three.js view: draws a Run, never changes it.
import {
  AdditiveBlending, BackSide, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, DirectionalLight,
  EdgesGeometry, Float32BufferAttribute, Fog, Group, HemisphereLight, LineBasicMaterial, LineSegments, MathUtils, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, PCFSoftShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Points,
  PointsMaterial, Scene, ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial, Vector2, Vector3, WebGLRenderer,
  ACESFilmicToneMapping,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { BASE, height, type Run, type Slab } from './core/sim.ts';

const U = 3 / BASE;
const LH = 0.36;
const BLOOM = 0.45;
const SPARKS = 48;
/** Sky goes from dusk to night over this many floors. */
const NIGHT_AT = 40;

const colorAt = (i: number) => new Color().setHSL((0.5 + i * 0.03) % 1, 0.88, 0.56);

function mulberry(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function radial(size: number, stops: [number, string][]): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  const h = size / 2;
  const gr = g.createRadialGradient(h, h, 0, h, h, h);
  for (const [at, col] of stops) gr.addColorStop(at, col);
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return new CanvasTexture(c);
}

interface Chunk { mesh: Mesh; vel: Vector3; spin: Vector3; born: number }

export class TowerScene {
  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(32, 1, 0.1, 300);
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private canvas: HTMLCanvasElement;
  private sky: Mesh<SphereGeometry, ShaderMaterial>;
  private stars: Points<BufferGeometry, PointsMaterial>;
  private clouds = new Group();
  private key: DirectionalLight;
  private tower = new Group();
  private layers: Mesh[] = [];
  private moving: Mesh<BufferGeometry, MeshPhysicalMaterial>;
  private edges: LineSegments;
  private movingKey = '';
  private chunks: Chunk[] = [];
  private ring: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private sparks: Points<BufferGeometry, PointsMaterial>;
  private sparkVel = new Float32Array(SPARKS * 3);
  private perfectAt = -1e9;
  private ringSize = 3;
  private shakeAt = -1e9;
  private landAt = -1e9;
  private size = [0, 0];
  private fitDist = 20;
  private camY = 0;
  private dist = 20;
  private last = 0;
  private lost = false;
  private night = 0;
  /** Miss: frame the whole tower. */
  private overview = false;
  private slow = { since: 0, frames: 0, total: 0 };
  private tmp = new Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const r = (this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(devicePixelRatio, 2));
    r.toneMapping = ACESFilmicToneMapping;
    r.toneMappingExposure = 0.95;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFSoftShadowMap;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
    });
    // The environment map is a render target: a restored context comes back without it.
    canvas.addEventListener('webglcontextrestored', () => {
      this.lost = false;
      this.light();
    });

    const s = this.scene;
    this.light();
    s.environmentIntensity = 0.3;
    s.fog = new Fog(0x2a1c55, 16, 46);

    this.sky = new Mesh(new SphereGeometry(120, 32, 16), new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { top: { value: new Color() }, mid: { value: new Color() }, low: { value: new Color() } },
      vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform vec3 top, mid, low; varying vec3 vP;
        void main(){ float h = vP.y; vec3 c = mix(mid, top, smoothstep(0.05, 0.75, h));
          c = mix(c, low, pow(1. - clamp(abs(h + 0.08) * 3.2, 0., 1.), 2.2));
          gl_FragColor = vec4(c, 1.); }`,
    }));
    s.add(this.sky);

    const rnd = mulberry(7);
    const p: number[] = [];
    for (let i = 0; i < 700; i++) {
      const a = rnd() * Math.PI * 2;
      const y = 0.15 + rnd() * 0.85;
      const rr = Math.sqrt(1 - y * y);
      p.push(Math.cos(a) * rr * 100, y * 100, Math.sin(a) * rr * 100);
    }
    const sg = new BufferGeometry();
    sg.setAttribute('position', new Float32BufferAttribute(p, 3));
    this.stars = new Points(sg, new PointsMaterial({ color: 0xffffff, size: 0.45, transparent: true, opacity: 0.3, fog: false, depthWrite: false }));
    this.sky.add(this.stars);

    const cloudTex = radial(128, [[0, 'rgba(255,214,230,0.9)'], [0.5, 'rgba(230,170,220,0.35)'], [1, 'rgba(200,150,220,0)']]);
    const r3 = mulberry(11);
    for (let i = 0; i < 26; i++) {
      const c = new Sprite(new SpriteMaterial({ map: cloudTex, transparent: true, depthWrite: false, fog: false }));
      c.userData.alpha = 0.32 + r3() * 0.25;
      const a = r3() * Math.PI * 2;
      const d = 5 + r3() * 18;
      c.position.set(Math.cos(a) * d, -r3() * 5, Math.sin(a) * d);
      c.scale.set(7 + r3() * 9, 2.5 + r3() * 2.5, 1);
      this.clouds.add(c);
    }
    s.add(this.clouds);

    const ped = new Mesh(new RoundedBoxGeometry(3.7, 14, 3.7, 3, 0.12), new MeshPhysicalMaterial({ color: 0x1b1540, roughness: 0.45, clearcoat: 0.6 }));
    ped.position.y = -7 - LH / 2;
    ped.receiveShadow = true;
    const trim = new Mesh(new BoxGeometry(3.74, 0.05, 3.74), new MeshBasicMaterial({ color: 0x6ff2ff }));
    trim.position.y = -LH / 2 - 0.06;
    s.add(ped, trim, this.tower);

    s.add(new HemisphereLight(0xa9b8ff, 0x2a1240, 0.6));
    const key = (this.key = new DirectionalLight(0xffd6b0, 1.7));
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 30 });
    key.shadow.radius = 4;
    key.shadow.bias = -0.0005;
    const rim = new DirectionalLight(0x8f6bff, 1.8);
    rim.position.set(-7, 3, -6);
    s.add(key, key.target, rim);

    this.moving = new Mesh(new BufferGeometry(), this.slabMat(colorAt(0), 0.12));
    this.moving.castShadow = true;
    this.edges = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0xbff9ff, transparent: true, opacity: 0.9 }));
    this.moving.add(this.edges);
    s.add(this.moving);

    const ringTex = radial(256, [[0, 'rgba(255,255,255,0)'], [0.55, 'rgba(255,255,255,0)'], [0.78, 'rgba(160,250,255,0.95)'], [0.86, 'rgba(255,255,255,1)'], [1, 'rgba(255,255,255,0)']]);
    this.ring = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: ringTex, transparent: true, blending: AdditiveBlending, depthWrite: false, color: 0xaafcff, opacity: 0 }));
    this.ring.rotation.x = -Math.PI / 2;
    const spg = new BufferGeometry();
    spg.setAttribute('position', new BufferAttribute(new Float32Array(SPARKS * 3), 3));
    const dot = radial(64, [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(180,250,255,0.8)'], [1, 'rgba(180,250,255,0)']]);
    this.sparks = new Points(spg, new PointsMaterial({ map: dot, size: 0.22, transparent: true, blending: AdditiveBlending, depthWrite: false, color: 0xd8fdff, opacity: 0 }));
    s.add(this.ring, this.sparks);

    this.composer = new EffectComposer(r);
    this.composer.addPass(new RenderPass(s, this.camera));
    this.bloom = new UnrealBloomPass(new Vector2(256, 256), BLOOM, 0.5, 0.95);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
  }

  private light(): void {
    const pm = new PMREMGenerator(this.renderer);
    this.scene.environment?.dispose();
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose();
  }

  private slabMat(c: Color, glow = 0.07): MeshPhysicalMaterial {
    return new MeshPhysicalMaterial({ color: c, roughness: 0.55, specularIntensity: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.4, emissive: c, emissiveIntensity: glow });
  }

  private slab(s: Slab, i: number, glow?: number): Mesh {
    const m = new Mesh(new RoundedBoxGeometry(s.w * U, LH, s.d * U, 3, 0.055), this.slabMat(colorAt(i), glow));
    m.position.set(s.x * U, i * LH, s.z * U);
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  private static dispose(m: Mesh): void {
    m.geometry.dispose();
    (m.material as MeshPhysicalMaterial).dispose();
  }

  /** Rebuilds the tower from scratch (new round, or a rebuild after a miss). */
  reset(r: Run): void {
    for (const m of this.layers) TowerScene.dispose(m);
    this.tower.clear();
    this.layers = [];
    this.overview = false;
    this.movingKey = '';
    this.sync(r);
  }

  /** Adds new layers and places the sliding slab. */
  sync(r: Run): void {
    while (this.layers.length < r.layers.length) {
      const i = this.layers.length;
      const m = this.slab(r.layers[i], i);
      this.layers.push(m);
      this.tower.add(m);
    }
    const playing = !r.dead && r.doneAt < 0;
    this.moving.visible = playing;
    if (!playing) return;
    const c = r.cur;
    const i = r.layers.length;
    const k = `${c.w}x${c.d}x${i}`;
    if (k !== this.movingKey) {
      this.movingKey = k;
      this.moving.geometry.dispose();
      this.moving.geometry = new RoundedBoxGeometry(c.w * U, LH, c.d * U, 3, 0.055);
      this.edges.geometry.dispose();
      this.edges.geometry = new EdgesGeometry(new BoxGeometry(c.w * U + 0.01, LH + 0.01, c.d * U + 0.01));
      const col = colorAt(i);
      this.moving.material.color.copy(col);
      this.moving.material.emissive.copy(col);
    }
    this.moving.position.set(c.x * U, i * LH, c.z * U);
  }

  /** Effects for the drop the run just made: the cut piece falls, a perfect rings. */
  drop(r: Run, now: number): void {
    const d = r.last;
    if (!d) return;
    this.sync(r);
    const i = r.dead ? r.layers.length : r.layers.length - 1;
    if (d.cut) {
      const m = this.slab(d.cut, i);
      const t = r.layers[r.layers.length - 1];
      const dir = new Vector3(d.cut.x - t.x, 0, d.cut.z - t.z).normalize();
      this.scene.add(m);
      this.chunks.push({
        mesh: m,
        vel: dir.multiplyScalar(1.2).setY(0.6),
        spin: new Vector3(dir.z * 2.4, (Math.random() - 0.5) * 1.5, -dir.x * 2.4),
        born: now,
      });
      this.shakeAt = now;
    }
    if (r.dead) {
      this.overview = true;
      return;
    }
    this.landAt = now;
    if (d.perfect) {
      this.perfectAt = now;
      const top = r.layers[i];
      this.ring.position.set(top.x * U, i * LH + LH / 2 + 0.01, top.z * U);
      this.ringSize = Math.max(top.w, top.d) * U * 1.55;
      const pos = this.sparks.geometry.attributes.position as BufferAttribute;
      for (let k = 0; k < SPARKS; k++) {
        const a = Math.random() * Math.PI * 2;
        const rr = (Math.max(top.w, top.d) * U) / 2;
        pos.setXYZ(k, top.x * U + Math.cos(a) * rr, i * LH + LH / 2, top.z * U + Math.sin(a) * rr);
        const sp = 0.6 + Math.random() * 1.2;
        this.sparkVel.set([Math.cos(a) * sp, 0.8 + Math.random() * 1.6, Math.sin(a) * sp], k * 3);
      }
      pos.needsUpdate = true;
    }
  }

  private fit(): boolean {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h) return false;
    if (w === this.size[0] && h === this.size[1]) return true;
    this.size = [w, h];
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const vf = MathUtils.degToRad(this.camera.fov) / 2;
    const hf = Math.atan(Math.tan(vf) * this.camera.aspect);
    this.fitDist = Math.max(7 / 2 / Math.tan(hf), 11 / 2 / Math.tan(vf));
    return true;
  }

  /** Draws a frame; `r` drives the camera and the sky. Skips a 0-size or lost canvas. */
  render(r: Run, now: number): void {
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000);
    this.last = now;
    if (this.lost || !this.fit()) return;
    this.watchSpeed(dt);

    const h = height(r);
    const topY = h * LH;
    const vf = MathUtils.degToRad(this.camera.fov) / 2;
    const ease = 1 - Math.exp(-dt * 3);
    const wantY = this.overview ? topY / 2 - 0.6 : topY - 1;
    const wantDist = this.overview ? Math.max(this.fitDist, (topY + 5) / 2 / Math.tan(vf)) : this.fitDist;
    this.camY += (wantY - this.camY) * ease;
    this.dist += (wantDist - this.dist) * ease;
    const sway = 0.82 + Math.sin(now * 0.00025) * 0.12;
    const dir = new Vector3(Math.sin(sway) * 1.45, 0.78, Math.cos(sway) * 1.45).normalize();
    const look = new Vector3(0, this.camY, 0);
    this.camera.position.copy(look).addScaledVector(dir, this.dist);
    const shake = Math.max(0, 1 - (now - this.shakeAt) / 150) * 0.08;
    if (shake) this.camera.position.add(new Vector3(Math.random() - 0.5, Math.random() - 0.5, 0).multiplyScalar(shake));
    this.camera.lookAt(look);
    const fog = this.scene.fog as Fog;
    fog.near = this.dist * 0.95;
    fog.far = this.dist * 2.4;

    this.night += (Math.min(1, h / NIGHT_AT) - this.night) * ease;
    const u = this.sky.material.uniforms;
    u.top.value.set(0x1a1050).lerp(new Color(0x050317), this.night);
    u.mid.value.set(0x4a2c80).lerp(new Color(0x1d1450), this.night);
    u.low.value.set(0xff8f86).lerp(new Color(0x7a3a9a), this.night);
    this.stars.material.opacity = 0.25 + 0.7 * this.night;
    this.sky.position.y = this.camY;
    this.clouds.position.y += (topY - 5 - this.clouds.position.y) * ease;
    this.clouds.rotation.y += dt * 0.01;
    // Clouds close to the camera would wash the whole frame out.
    for (const c of this.clouds.children as Sprite[]) {
      const near = c.getWorldPosition(this.tmp).distanceTo(this.camera.position);
      c.material.opacity = c.userData.alpha * MathUtils.smoothstep(near, 8, 14);
    }

    this.key.position.set(5, this.camY + 11, 6);
    this.key.target.position.set(0, this.camY - 1, 0);

    const land = Math.min(1, (now - this.landAt) / 140);
    const lastLayer = this.layers[this.layers.length - 1];
    if (lastLayer && this.layers.length > 1) lastLayer.scale.y = 1 - 0.25 * Math.sin(land * Math.PI);

    const pf = (now - this.perfectAt) / 600;
    this.ring.visible = pf < 1;
    if (pf < 1) {
      this.ring.scale.setScalar(this.ringSize * (0.9 + pf * 0.9));
      this.ring.material.opacity = 0.8 * (1 - pf);
    }
    const sparkLife = (now - this.perfectAt) / 900;
    this.sparks.visible = sparkLife < 1;
    if (sparkLife < 1) {
      const pos = this.sparks.geometry.attributes.position as BufferAttribute;
      for (let k = 0; k < SPARKS; k++) {
        this.sparkVel[k * 3 + 1] -= dt * 2.2;
        pos.setXYZ(k, pos.getX(k) + this.sparkVel[k * 3] * dt, pos.getY(k) + this.sparkVel[k * 3 + 1] * dt, pos.getZ(k) + this.sparkVel[k * 3 + 2] * dt);
      }
      pos.needsUpdate = true;
      this.sparks.material.opacity = 1 - sparkLife;
    }
    this.bloom.strength = this.bloom.enabled ? BLOOM + 0.35 * Math.max(0, 1 - pf) : 0;

    this.chunks = this.chunks.filter((c) => {
      c.vel.y -= 9.8 * 0.7 * dt;
      c.mesh.position.addScaledVector(c.vel, dt);
      c.mesh.rotation.x += c.spin.x * dt;
      c.mesh.rotation.y += c.spin.y * dt;
      c.mesh.rotation.z += c.spin.z * dt;
      if (now - c.born < 4000 && c.mesh.position.y > this.camY - 25) return true;
      this.scene.remove(c.mesh);
      TowerScene.dispose(c.mesh);
      return false;
    });

    if (this.bloom.enabled) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  /** Slow device: after 2 s of frames over 40 ms, drop bloom, then shadows (a 30 Hz-throttled frame is not slow). */
  private watchSpeed(dt: number): void {
    const s = this.slow;
    s.frames++;
    s.total += dt;
    if ((s.since += dt) < 2) return;
    const avg = s.total / s.frames;
    s.since = s.frames = s.total = 0;
    if (avg <= 0.04) return;
    if (this.bloom.enabled) this.bloom.enabled = false;
    else if (this.key.castShadow) this.key.castShadow = false;
  }
}
