// Sunset Drift's Three.js view: a coastal track at sunset, or a deck floating in space. Draws runs, never changes them. Sim (x, y) maps to world (x, 0, -y).
import {
  ACESFilmicToneMapping, AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, ConeGeometry,
  DirectionalLight, DoubleSide, DynamicDrawUsage, Float32BufferAttribute, FogExp2,
  Group, HemisphereLight, InstancedMesh, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  type Material, Object3D, PCFShadowMap, PerspectiveCamera, PlaneGeometry, PMREMGenerator, Points, PointsMaterial,
  Scene, ShaderMaterial, SphereGeometry, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { EDGE, level, STUN_TICKS, TICK_MS, VBOOST, VMAX, type Run } from './core/sim.ts';
import { canvasTex, Props, type Car } from './props.ts';
import { Fx } from './fx.ts';
import { Decor } from './decor.ts';
import { rampMaterials, Space } from './space.ts';
import { turnSigns } from './signs.ts';
import { heightAt, RAMP_H, RAMP_LEN, STEP, type Track } from './core/track.ts';
import { exprFor } from './face.ts';
import { TIERS, deviceTier, lower, type Tier } from './coast/tier.ts';
import { coastRoad, RAIL_AT } from './coast/world.ts';
import { scatter } from './coast/scatter.ts';
import { palm, rock as rockGeometry, shrub } from './coast/flora.ts';
import { foamMaterial, shoreGeometry } from './coast/foam.ts';
import { sway } from './coast/wind.ts';
import { tex } from './coast/load.ts';
import { animateCar, CAR_COLORS, fadeCar, makeKart, REAR_X, REAR_Z, type CarView } from './kart.ts';

export { CAR_COLORS };
const CHARGE_COLORS = [0xffffff, 0x4fb4ff, 0xffa031, 0xff4fd8];
const SPARKS = 220;
const SMOKE = 120;
const SKIDS = 700;
const WATER_Y = -1.4;
const COAST_EXPOSURE = 0.6;

/** Ambient occlusion that skips cut-out and see-through things (leaves, grass, foam): its normal pass ignores alpha. */
function gtao(scene: Scene, camera: PerspectiveCamera, size: number[]): GTAOPass {
  const p = new GTAOPass(scene, camera, size[0], size[1]);
  const hidden = p as unknown as { _overrideVisibility: () => void; _visibilityCache: Object3D[] };
  const base = hidden._overrideVisibility.bind(p);
  hidden._overrideVisibility = () => {
    base();
    scene.traverse((o) => {
      const m = (o as Mesh).material as Material | undefined;
      if (o.visible && m && !Array.isArray(m) && (m.transparent || m.alphaTest > 0)) {
        o.visible = false;
        hidden._visibilityCache.push(o);
      }
    });
  };
  p.blendIntensity = 0.8;
  return p;
}
/** Sun direction: low in the west, golden hour. */
const SUN = new Vector3().setFromSphericalCoords(1, MathUtils.degToRad(81), MathUtils.degToRad(200));
/** Space: the star's direction, high and to the side. */
const SPACE_SUN = new Vector3(800, 900, 400).normalize();

/** Where to draw a car this frame (between two sim ticks). */
/** `air`: height above the road off a jump ramp. */
export interface Pose { x: number; y: number; hx: number; hy: number; air?: number }

function mulberry(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise in about [0, 1] (display only). */
function makeNoise(seed: number) {
  const h = (x: number, y: number) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const n = (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = h(ix, iy), b = h(ix + 1, iy), c = h(ix, iy + 1), d = h(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  return (x: number, y: number) => n(x, y) * 0.5 + n(x * 2.1, y * 2.1) * 0.27 + n(x * 4.3, y * 4.3) * 0.15 + n(x * 8.7, y * 8.7) * 0.08;
}

const radial = (stops: [number, string][]) => canvasTex(64, 64, (g) => {
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, col] of stops) gr.addColorStop(at, col);
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
}, false);

/** A strip along the track from offset `a` to `b` (left of travel positive), `v` repeating every `rep` metres. */
function ribbon(t: Track, a: number, b: number, y: number, rep: number): BufferGeometry {
  const n = t.n + 1;
  const pos = new Float32Array(n * 6);
  const uv = new Float32Array(n * 4);
  const idx: number[] = [];
  for (let k = 0; k < n; k++) {
    const i = k % t.n;
    const nx = -t.ty[i];
    const ny = t.tx[i];
    pos.set([t.x[i] + nx * a, y + t.z[i], -(t.y[i] + ny * a), t.x[i] + nx * b, y + t.z[i], -(t.y[i] + ny * b)], k * 6);
    const v = (k * t.length) / t.n / rep;
    uv.set([0, v, 1, v], k * 4);
    if (k < n - 1) idx.push(k * 2, k * 2 + 2, k * 2 + 1, k * 2 + 1, k * 2 + 2, k * 2 + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A jump ramp from point `r`: the striped top rising to the lip (`top`) and its side and back faces (`sides`). */
function rampGeometry(t: Track, r: number, hw: number): { top: BufferGeometry; sides: BufferGeometry } {
  const top: number[] = [];
  const uv: number[] = [];
  const sides: number[] = [];
  const at = (k: number, off: number, lift: number): [number, number, number] => {
    const i = (r + k) % t.n;
    return [t.x[i] - t.ty[i] * off, t.z[i] + 0.03 + lift, -(t.y[i] + t.tx[i] * off)];
  };
  const lift = (k: number) => (RAMP_H * k) / RAMP_LEN;
  for (let k = 0; k < RAMP_LEN; k++) {
    const [a, b, c, d] = [at(k, hw, lift(k)), at(k, -hw, lift(k)), at(k + 1, hw, lift(k + 1)), at(k + 1, -hw, lift(k + 1))];
    top.push(...a, ...b, ...c, ...c, ...b, ...d);
    uv.push(0, k / RAMP_LEN, 1, k / RAMP_LEN, 0, (k + 1) / RAMP_LEN, 0, (k + 1) / RAMP_LEN, 1, k / RAMP_LEN, 1, (k + 1) / RAMP_LEN);
    for (const off of [hw, -hw]) {
      const [p, q, u, w] = [at(k, off, 0), at(k, off, lift(k)), at(k + 1, off, 0), at(k + 1, off, lift(k + 1))];
      sides.push(...p, ...q, ...u, ...u, ...q, ...w);
    }
  }
  const [p, q, u, w] = [at(RAMP_LEN, hw, 0), at(RAMP_LEN, hw, RAMP_H), at(RAMP_LEN, -hw, 0), at(RAMP_LEN, -hw, RAMP_H)];
  sides.push(...p, ...q, ...u, ...u, ...q, ...w);
  const g = (v: number[], uvs?: number[]) => {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(v, 3));
    if (uvs) geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
    geo.computeVertexNormals();
    return geo;
  };
  return { top: g(top, uv), sides: g(sides) };
}

/** One palm: a bent trunk and drooping fronds, as two geometries (trunk, leaves) for instancing. */

interface Spark { life: number; vx: number; vy: number; vz: number; floor?: number }
interface Driven { pose: Pose; run: Run }
interface Bit { life: number; vx: number; vy: number; vz: number }
const CONFETTI = 700;
const FIREWORK = 4 * 180;
/** Cut scene time: the first 0.9 s run at 30% speed, then real time. */
const warp = (t: number) => (t < 0.9 ? t * 0.3 : 0.27 + (t - 0.9));
const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export class DriftScene {
  private renderer: WebGLRenderer;
  tier: Tier = deviceTier();
  /** Which chain the composer was built for: 'bloom' (space) or 'gtao' (coast, high tier). */
  private chain = '';
  private grass: InstancedMesh | null = null;
  private scene = new Scene();
  private camera = new PerspectiveCamera(60, 1, 0.3, 4000);
  private fx = new Fx();
  private props = new Props(this.fx);
  private decor = new Decor();
  private space = new Space(this.fx);
  private spaceOn = false;
  private hemi: HemisphereLight;
  private fog = new FogExp2(0xe3ad90, 0.00055);
  /** Bloom, in space only; dropped on a slow device. */
  private composer: EffectComposer | null = null;
  private bloomCut = false;
  /** Where the camera stays while the followed kart floats away. */
  private hold: Vector3 | null = null;
  private shadowsCut = false;
  private canvas: HTMLCanvasElement;
  private world = new Group();
  private sky = new Sky();
  private sun: DirectionalLight;
  private water: Mesh<PlaneGeometry, ShaderMaterial>;
  private padTex: CanvasTexture;
  private me: CarView | null = null;
  private ghosts: CarView[] = [];
  private sparks: Points<BufferGeometry, PointsMaterial>;
  private spark: Spark[] = [];
  private smoke: Points<BufferGeometry, PointsMaterial>;
  private smokeLife = new Float32Array(SMOKE);
  private smokeVel = new Float32Array(SMOKE * 3);
  private skids: Mesh<BufferGeometry, MeshBasicMaterial>;
  private skidAt = 0;
  private lastRear: [Vector3, Vector3] | null = null;
  private skidSeen = 0;
  private shoreTime = { value: 0 };
  private camPos = new Vector3();
  private camDir = new Vector3();
  private camInit = false;
  private fovBoost = 0;
  private shake = 0;
  private seen = { wall: -1, boost: -1, land: -1 };
  private size = [0, 0];
  private last = 0;
  private lost = false;
  private slow = { since: 0 };
  private tmp = new Vector3();
  private track: Track | null = null;
  private cineAt = 0;
  /** The cut scene's road point and height under the coasting kart. */
  private cineSeg = 0;
  private cineY = 0;
  /** Chase camera height, eased so it rides over bumps smoothly. */
  private camY = 0;
  private cine: { at: number; x: number; y: number; hx: number; hy: number; seg: number; off: number; v: number; fired: number } | null = null;
  private confetti: Points<BufferGeometry, PointsMaterial>;
  private conf: Bit[] = [];
  private fireworks: Points<BufferGeometry, PointsMaterial>;
  private fw: (Bit & { r: number; g: number; b: number })[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const r = (this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    r.toneMapping = ACESFilmicToneMapping;
    r.toneMappingExposure = COAST_EXPOSURE;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;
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
    s.fog = this.fog;

    const u = this.sky.material.uniforms;
    u.turbidity.value = 10;
    u.rayleigh.value = 2.6;
    u.mieCoefficient.value = 0.006;
    u.mieDirectionalG.value = 0.86;
    // The sky's sun sits lower than the light, for a deep sunset sky without darkening the ground.
    u.sunPosition.value.setFromSphericalCoords(1, MathUtils.degToRad(87.6), MathUtils.degToRad(200));
    u.cloudCoverage.value = 0.32;
    u.cloudDensity.value = 0.35;
    this.sky.scale.setScalar(3500);
    s.add(this.sky);
    this.light();

    this.water = new Mesh(new PlaneGeometry(8000, 8000), new ShaderMaterial({
      fog: false,
      uniforms: {
        time: { value: 0 },
        sunDir: { value: SUN },
        deep: { value: new Color(0x173a5c) },
        horizon: { value: new Color(0xd9a08c) },
        zenith: { value: new Color(0x7d6aa6) },
        sunCol: { value: new Color(0xffa860) },
        fogCol: { value: new Color(0xe8a98a) },
      },
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `uniform float time; uniform vec3 sunDir, deep, horizon, zenith, sunCol, fogCol; varying vec3 vW;
        vec2 wave(vec2 p, vec2 d, float f, float s, float a){ float ph = dot(p, d) * f + time * s; return d * cos(ph) * f * a; }
        void main(){
          vec2 p = vW.xz;
          vec2 g = wave(p, normalize(vec2(1., .3)), .11, 1.3, .5) + wave(p, normalize(vec2(-.4, 1.)), .19, 1.7, .3)
                 + wave(p, normalize(vec2(.7, -.8)), .43, 2.3, .12) + wave(p, normalize(vec2(-.9, -.2)), .87, 3.1, .05)
                 + wave(p, normalize(vec2(.2, .95)), 1.7, 4.3, .02);
          vec3 n = normalize(vec3(-g.x, 1., -g.y));
          vec3 v = normalize(cameraPosition - vW);
          float fr = .04 + .96 * pow(1. - max(dot(n, v), 0.), 5.);
          vec3 r = reflect(-v, n);
          vec3 sky = mix(horizon, zenith, smoothstep(0., .45, r.y));
          float sd = max(dot(r, sunDir), 0.);
          vec3 c = mix(deep, sky, fr) + sunCol * (pow(sd, 600.) * 30. + pow(sd, 40.) * .35);
          float d = distance(vW.xz, cameraPosition.xz);
          c = mix(c, fogCol, smoothstep(300., 2200., d));
          gl_FragColor = vec4(c, 1.); }`,
    }));
    this.water.rotation.x = -Math.PI / 2;
    this.water.position.y = WATER_Y;
    s.add(this.water, this.world);

    s.add((this.hemi = new HemisphereLight(0xffc09a, 0x5a4a50, 1.3)));
    const sun = (this.sun = new DirectionalLight(0xffa066, 3.4));
    sun.castShadow = true;
    sun.shadow.mapSize.setScalar(TIERS[this.tier].shadow);
    Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 10, far: 400 });
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    s.add(sun, sun.target);

    this.padTex = canvasTex(64, 128, (g) => {
      g.clearRect(0, 0, 64, 128);
      g.strokeStyle = '#ffffff';
      g.lineWidth = 12;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const y of [30, 94]) {
        g.beginPath();
        g.moveTo(10, y + 20);
        g.lineTo(32, y - 8);
        g.lineTo(54, y + 20);
        g.stroke();
      }
    });

    const spg = new BufferGeometry();
    spg.setAttribute('position', new BufferAttribute(new Float32Array(SPARKS * 3), 3).setUsage(DynamicDrawUsage));
    spg.setAttribute('color', new BufferAttribute(new Float32Array(SPARKS * 3), 3).setUsage(DynamicDrawUsage));
    this.sparks = new Points(spg, new PointsMaterial({
      map: radial([[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.7)'], [1, 'rgba(255,255,255,0)']]),
      size: 0.4, vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false,
    }));
    this.sparks.frustumCulled = false;
    for (let i = 0; i < SPARKS; i++) this.spark.push({ life: 0, vx: 0, vy: 0, vz: 0 });
    const smg = new BufferGeometry();
    smg.setAttribute('position', new BufferAttribute(new Float32Array(SMOKE * 3), 3).setUsage(DynamicDrawUsage));
    this.smoke = new Points(smg, new PointsMaterial({
      map: radial([[0, 'rgba(255,248,240,0.6)'], [0.5, 'rgba(240,230,225,0.25)'], [1, 'rgba(230,220,215,0)']]),
      size: 2.4, transparent: true, depthWrite: false, opacity: 0.38,
    }));
    this.smoke.frustumCulled = false;
    const skg = new BufferGeometry();
    skg.setAttribute('position', new BufferAttribute(new Float32Array(SKIDS * 4 * 3), 3).setUsage(DynamicDrawUsage));
    const sidx: number[] = [];
    for (let i = 0; i < SKIDS; i++) sidx.push(i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2);
    skg.setIndex(sidx);
    skg.setAttribute('uv', new BufferAttribute(new Float32Array(SKIDS * 8).map((_, k) => (k % 2 ? 0 : (k >> 1) % 2)), 2));
    // Soft rubber edges across the mark, no hard-edged strips.
    const rubber = canvasTex(32, 4, (g) => {
      const gr = g.createLinearGradient(0, 0, 32, 0);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(0.5, 'rgba(255,255,255,1)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 32, 4);
    }, false);
    this.skids = new Mesh(skg, new MeshBasicMaterial({ color: 0x0c0c0c, alphaMap: rubber, transparent: true, opacity: 0.4, depthWrite: false, side: DoubleSide }));
    this.skids.frustumCulled = false;
    const pool = (n: number) => {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(n * 3).fill(-50), 3).setUsage(DynamicDrawUsage));
      g.setAttribute('color', new BufferAttribute(new Float32Array(n * 3), 3).setUsage(DynamicDrawUsage));
      return g;
    };
    this.confetti = new Points(pool(CONFETTI), new PointsMaterial({ size: 0.2, vertexColors: true }));
    this.fireworks = new Points(pool(FIREWORK), new PointsMaterial({
      map: radial([[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,255,255,0.8)'], [1, 'rgba(255,255,255,0)']]),
      size: 1.1, vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false,
    }));
    this.confetti.frustumCulled = this.fireworks.frustumCulled = false;
    for (let i = 0; i < CONFETTI; i++) this.conf.push({ life: 0, vx: 0, vy: 0, vz: 0 });
    for (let i = 0; i < FIREWORK; i++) this.fw.push({ life: 0, vx: 0, vy: 0, vz: 0, r: 0, g: 0, b: 0 });
    s.add(this.sparks, this.smoke, this.skids, this.confetti, this.fireworks);
    s.add(this.props.group, this.fx.group, this.decor.group, this.space.sky, this.space.group);
    this.space.sky.visible = this.space.group.visible = false;
  }

  /** Environment map from the sky, so paint and glass reflect the sunset (or the nebula and the star). */
  private light(): void {
    const pm = new PMREMGenerator(this.renderer);
    const env = new Scene();
    if (this.spaceOn) {
      const neb = this.space.sky.children[0].clone();
      neb.scale.setScalar(50 / 3000);
      const star = new Mesh(new SphereGeometry(4, 16, 8), new MeshBasicMaterial({ color: new Color(0xfff0e0).multiplyScalar(6) }));
      star.position.copy(SPACE_SUN).multiplyScalar(40);
      const fill = new Mesh(new SphereGeometry(10, 16, 8), new MeshBasicMaterial({ color: new Color(0x6a4cff).multiplyScalar(0.8) }));
      fill.position.set(-30, 10, 20);
      env.add(neb, star, fill);
    } else {
      const sky = new Sky();
      sky.scale.setScalar(1000);
      sky.material.uniforms = this.sky.material.uniforms;
      env.add(sky);
    }
    this.scene.environment?.dispose();
    this.scene.environment = pm.fromScene(env, 0.02).texture;
    this.scene.environmentIntensity = this.spaceOn ? 0.9 : 0.7;
    pm.dispose();
  }

  /** Coast or space: sky, sea, fog, lights and exposure. */
  private theme(space: boolean): void {
    if (space === this.spaceOn && this.scene.environment) return;
    this.spaceOn = space;
    this.sky.visible = this.water.visible = this.decor.group.visible = !space;
    this.space.sky.visible = this.space.group.visible = space;
    this.scene.fog = space ? null : this.fog;
    this.hemi.color.set(space ? 0x8fb4ff : 0xffc09a);
    this.hemi.groundColor.set(space ? 0x2a1840 : 0x5a4a50);
    this.hemi.intensity = space ? 1.1 : 1.3;
    this.sun.color.set(space ? 0xfff0e0 : 0xffa066);
    this.sun.intensity = space ? 3 : 3.4;
    this.renderer.toneMappingExposure = space ? 0.95 : COAST_EXPOSURE;
    this.light();
  }

  /** Starts the finish cut scene for the followed car (display only: the run is over). */
  finish(now: number): void {
    this.cineAt = now;
  }

  /** Builds the track, the world around it and the cars: `cars[0]` is the followed car, the rest are ghosts. */
  setTrack(t: Track, cars: { slot: number; name?: string }[]): void {
    this.track = t;
    this.cineAt = 0;
    this.cine = null;
    this.world.traverse((o) => {
      const m = o as Mesh;
      if (m.geometry) m.geometry.dispose();
    });
    this.world.clear();
    this.camInit = false;
    this.lastRear = null;
    this.theme(t.space);
    const hw = t.hw;
    if (t.space) this.space.build(t, this.world, TIERS[this.tier].tex);
    else this.coastWorld(t);
    this.world.add(turnSigns(t));

    // Start/finish: chequered strip and a gantry with a banner.
    const check = canvasTex(128, 32, (g) => {
      for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) {
        g.fillStyle = (i + j) % 2 ? '#141418' : '#f4f4f4';
        g.fillRect(i * 8, j * 8, 8, 8);
      }
    }, false);
    const gate = new Group();
    const line = new Mesh(new PlaneGeometry(2.4, 2 * hw), new MeshStandardMaterial({ map: check, roughness: 0.7 }));
    line.rotation.x = -Math.PI / 2;
    line.position.y = 0.04;
    line.receiveShadow = true;
    const metal = new MeshStandardMaterial({ color: 0x2b2e36, metalness: 0.8, roughness: 0.35 });
    const span = t.space ? 2 * (hw + EDGE) + 1 : 2 * (hw + RAIL_AT) + 2;
    for (const z of [span / 2, -span / 2]) {
      const p = new Mesh(new BoxGeometry(0.5, 7.5, 0.5), metal);
      p.position.set(0, 3.75, z);
      p.castShadow = true;
      gate.add(p);
    }
    const banner = canvasTex(1024, 128, (g) => {
      g.fillStyle = '#d7263d';
      g.fillRect(0, 0, 1024, 128);
      for (let i = 0; i < 64; i++) {
        g.fillStyle = i % 2 ? '#111' : '#fff';
        g.fillRect(i * 16, 0, 16, 14);
        g.fillStyle = i % 2 ? '#fff' : '#111';
        g.fillRect(i * 16, 114, 16, 14);
      }
      g.font = '800 64px "Be Vietnam Pro", system-ui, sans-serif';
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText('START  ·  FINISH', 512, 66);
    }, false);
    const bannerMat = new MeshStandardMaterial({ map: banner, roughness: 0.6 });
    // Box faces: +x, -x, +y, -y, +z, -z; the banner faces along the track (±x).
    const beam = new Mesh(new BoxGeometry(0.5, 1.4, span), [bannerMat, bannerMat, metal, metal, metal, metal]);
    beam.position.y = 7.2;
    beam.castShadow = true;
    gate.add(line, beam);
    gate.position.set(t.x[0], t.z[0], -t.y[0]);
    gate.rotation.y = Math.atan2(t.ty[0], t.tx[0]);
    this.world.add(gate);

    // Jump ramps: a yellow and black striped kicker across the road (glowing pink chevrons in space).
    const chevron = canvasTex(128, 128, (g) => {
      g.fillStyle = '#1d1a1f';
      g.fillRect(0, 0, 128, 128);
      g.fillStyle = '#ffc21a';
      for (let k = -1; k < 3; k++) {
        g.beginPath();
        g.moveTo(0, 128 - k * 64);
        g.lineTo(64, 64 - k * 64);
        g.lineTo(128, 128 - k * 64);
        g.lineTo(128, 160 - k * 64);
        g.lineTo(64, 96 - k * 64);
        g.lineTo(0, 160 - k * 64);
        g.fill();
      }
    });
    chevron.repeat.set(3, 1);
    const { top: rampTop, side: rampSide } = t.space ? rampMaterials() : {
      top: new MeshStandardMaterial({ map: chevron, roughness: 0.6, side: DoubleSide }),
      side: new MeshStandardMaterial({ color: 0x3a3236, roughness: 0.8, side: DoubleSide }),
    };
    for (const r of t.ramps) {
      const { top, sides } = rampGeometry(t, r, t.space ? hw + EDGE - 0.3 : hw - 0.4);
      const m = new Mesh(top, rampTop);
      const sd = new Mesh(sides, rampSide);
      m.castShadow = m.receiveShadow = sd.castShadow = true;
      this.world.add(m, sd);
    }

    this.props.build(t);
    this.me = null;
    this.ghosts = [];
    cars.forEach((car, i) => {
      const view = makeKart(car.slot, i > 0, i > 0 ? car.name : undefined);
      this.world.add(view.root);
      if (i === 0) this.me = view;
      else this.ghosts.push(view);
    });
  }

  /** The coast: road, kerbs, guardrails, boost pads, terrain, palms, islands and the trackside decor. */
  private coastWorld(t: Track): void {
    const hw = t.hw;
    const rnd = mulberry(t.n * 31 + Math.round(t.x[0] * 7));
    const noise = makeNoise(t.n);
    const o = new Object3D();

    this.world.add(...coastRoad(t, TIERS[this.tier].tex));
    const dirt = canvasTex(256, 256, (g) => {
      g.fillStyle = '#c7a678';
      g.fillRect(0, 0, 256, 256);
      const r = mulberry(8);
      for (let i = 0; i < 5000; i++) {
        g.fillStyle = r() < 0.5 ? `rgba(150,120,80,${0.3 + r() * 0.3})` : `rgba(230,210,170,${0.3 + r() * 0.3})`;
        g.fillRect(r() * 256, r() * 256, 2, 2);
      }
    });
    const verge = new MeshStandardMaterial({ map: dirt, roughness: 1 });
    const strips = [
      new Mesh(ribbon(t, hw, hw + RAIL_AT + 0.6, 0.012, 12), verge),
      new Mesh(ribbon(t, -hw - RAIL_AT - 0.6, -hw, 0.012, 12), verge),
    ];
    for (const m of strips) m.receiveShadow = true;
    this.world.add(...strips);

    for (const p of t.pads) {
      const m = new Mesh(new PlaneGeometry(6, 4), new MeshBasicMaterial({
        map: this.padTex, color: new Color(0xffb020).multiplyScalar(1.6), transparent: true, depthWrite: false, blending: AdditiveBlending,
      }));
      m.rotation.order = 'YXZ';
      m.rotation.y = Math.atan2(t.ty[p.i], t.tx[p.i]) - Math.PI / 2;
      const i = (p.i + 1) % t.n;
      m.rotation.x = -Math.PI / 2 + Math.atan2(t.z[(i + 1) % t.n] - t.z[(i - 1 + t.n) % t.n], 2 * STEP);
      m.position.set(t.x[i] - t.ty[i] * p.off, t.z[i] + 0.05, -(t.y[i] + t.tx[i] * p.off));
      this.world.add(m);
    }

    // Terrain: flat by the track, hills inside the loop, a beach sloping into the sea outside it.
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < t.n; i++) {
      minX = Math.min(minX, t.x[i]); maxX = Math.max(maxX, t.x[i]);
      minY = Math.min(minY, t.y[i]); maxY = Math.max(maxY, t.y[i]);
    }
    const pad = 420;
    const W = maxX - minX + 2 * pad;
    const H = maxY - minY + 2 * pad;
    const GX = 230;
    const GY = Math.round((GX * H) / W);
    const pts: [number, number, number][] = [];
    for (let i = 0; i < t.n; i += 2) pts.push([t.x[i], t.y[i], i]);
    const inside = (x: number, y: number) => {
      let c = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i];
        const [xj, yj] = pts[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const dist = (x: number, y: number) => {
      let d2 = Infinity;
      for (const [px, py] of pts) d2 = Math.min(d2, (px - x) ** 2 + (py - y) ** 2);
      return Math.sqrt(d2);
    };
    const flat = hw + RAIL_AT + 3;
    const reach = (flat + 1.5 * Math.max(W / GX, H / GY)) ** 2;
    /**
     * Distance to the nearest track point, and the lowest road height within a grid cell of the flat strip: a cell
     * spans road at several heights on slopes and in tight bends, and its triangles must stay under all of it.
     */
    const near = (x: number, y: number): [number, number] => {
      let d2 = Infinity;
      let low = Infinity;
      let nz = 0;
      for (let i = 0; i < t.n; i++) {
        const e = (t.x[i] - x) ** 2 + (t.y[i] - y) ** 2;
        if (e < d2) [d2, nz] = [e, t.z[i]];
        if (e < reach && t.z[i] < low) low = t.z[i];
      }
      return [Math.sqrt(d2), Math.min(low, nz)];
    };
    const pos = new Float32Array((GX + 1) * (GY + 1) * 3);
    const col = new Float32Array((GX + 1) * (GY + 1) * 3);
    const uv = new Float32Array((GX + 1) * (GY + 1) * 2);
    const heights = new Float32Array((GX + 1) * (GY + 1));
    const lush = new Float32Array((GX + 1) * (GY + 1));
    const grass = new Color(0x56782c), grass2 = new Color(0x8b9a45), dry = new Color(0xb59f5c), sand = new Color(0xe6cd98), wet = new Color(0xa48660), rock = new Color(0x8a7f74);
    const c = new Color();
    for (let j = 0; j <= GY; j++) {
      for (let i = 0; i <= GX; i++) {
        const x = minX - pad + (i / GX) * W;
        const y = minY - pad + (j / GY) * H;
        const [dd, low] = near(x, y);
        const d = Math.max(0, dd - flat);
        const n = noise(x / 90, y / 90);
        const inn = inside(x, y);
        const rise = MathUtils.smoothstep(d, 0, 35);
        const wild = (inn
          ? rise * (2 + n * 22 * MathUtils.smoothstep(d, 10, 90))
          : rise * (0.6 + n * 3) - MathUtils.smoothstep(d, 30 + n * 40, 120 + n * 60) * 7) - 0.06;
        // By the road the ground follows its height, then bends back to the hills or the beach: banks and cuttings.
        const road = low - 0.25;
        const b = MathUtils.smoothstep(d, 0, 30);
        const h = road + (wild - road) * b;
        const bank = Math.abs(wild - road) * Math.min(1, b * 3) * (1 - b);
        const k = j * (GX + 1) + i;
        heights[k] = h;
        pos.set([x, h, -y], k * 3);
        uv.set([x / 6, y / 6], k * 2);
        const n2 = noise(x / 25 + 9, y / 25);
        c.copy(grass).lerp(grass2, n2).lerp(dry, MathUtils.smoothstep(noise(x / 60 - 4, y / 60), 0.55, 0.85) * 0.7);
        const sandy = inn ? 0 : MathUtils.smoothstep(d, 18 + n2 * 30, 45 + n2 * 30);
        const damp = h < WATER_Y + 0.6 ? MathUtils.smoothstep(WATER_Y + 0.6 - h, 0, 0.8) : 0;
        const rocky = Math.max(h > 9 ? MathUtils.smoothstep(h, 9, 18) * 0.8 : 0, MathUtils.smoothstep(bank, 1.2, 4) * 0.85);
        c.lerp(sand, sandy).lerp(wet, damp).lerp(rock, rocky);
        lush[k] = (1 - sandy) * (1 - damp) * (1 - rocky);
        col.set([c.r, c.g, c.b], k * 3);
      }
    }
    const idx: number[] = [];
    for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
      const a = j * (GX + 1) + i;
      idx.push(a, a + 1, a + GX + 1, a + 1, a + GX + 2, a + GX + 1);
    }
    const tg = new BufferGeometry();
    tg.setAttribute('position', new Float32BufferAttribute(pos, 3));
    tg.setAttribute('color', new Float32BufferAttribute(col, 3));
    tg.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    tg.setIndex(idx);
    tg.computeVertexNormals();
    const ground = new Mesh(tg, new MeshStandardMaterial({
      vertexColors: true, roughness: 0.95, map: tex('grain'), normalMap: tex('terrain-normal'), normalScale: new Vector2(0.8, 0.8),
    }));
    ground.receiveShadow = true;
    this.world.add(ground);
    const hAt = (x: number, y: number) => {
      const u = ((x - (minX - pad)) / W) * GX, v = ((y - (minY - pad)) / H) * GY;
      const i = Math.floor(u), j = Math.floor(v);
      if (i < 0 || j < 0 || i >= GX || j >= GY) return -9;
      const [fu, fv, k] = [u - i, v - j, j * (GX + 1) + i];
      // Same diagonal as the terrain's triangles (a+1 to a+GX+1), so things sit on the drawn surface.
      return fu + fv <= 1
        ? heights[k] + (heights[k + 1] - heights[k]) * fu + (heights[k + GX + 1] - heights[k]) * fv
        : heights[k + GX + 2] + (heights[k + GX + 1] - heights[k + GX + 2]) * (1 - fu) + (heights[k + 1] - heights[k + GX + 2]) * (1 - fv);
    };
    const lushAt = (x: number, y: number) => {
      const i = Math.round(((x - (minX - pad)) / W) * GX);
      const j = Math.round(((y - (minY - pad)) / H) * GY);
      return i < 0 || j < 0 || i > GX || j > GY ? 0 : lush[j * (GX + 1) + i];
    };
    const tufts = scatter(TIERS[this.tier].grass, rnd, (x, y) => dist(x, y) > hw + RAIL_AT + 1.6 && lushAt(x, y) > 0.7 && hAt(x, y) > WATER_Y + 0.3,
      [minX - 60, minY - 60, maxX + 60, maxY + 60]);
    const grassMesh = new InstancedMesh(tuftGeometry(), sway(new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: DoubleSide }), this.shoreTime, 0.12, 'position.y'), tufts.length / 2);
    for (let i = 0; i < tufts.length; i += 2) {
      o.position.set(tufts[i], hAt(tufts[i], tufts[i + 1]) - 0.05, -tufts[i + 1]);
      o.rotation.set(0, rnd() * Math.PI * 2, 0);
      o.scale.setScalar(0.6 + rnd() * 0.7);
      o.updateMatrix();
      grassMesh.setMatrixAt(i / 2, o.matrix);
      grassMesh.setColorAt(i / 2, c.setHSL(0.2 + rnd() * 0.05, 0.4, 0.4 + rnd() * 0.15));
    }
    grassMesh.name = 'grass';
    this.grass = grassMesh;
    grassMesh.receiveShadow = true;
    this.world.add(grassMesh);

    // Palms, shrubs and boulders in a few seeded shapes; nothing within reach of the road.
    const palms = [0, 1, 2].map(() => palm(rnd));
    const shrubs = [0, 1].map(() => shrub(rnd));
    const stones = [0, 1, 2].map(() => rockGeometry(rnd));
    const PALMS = 60, SHRUBS = 140, ROCKS = 50;
    const trunkMat = new MeshStandardMaterial({ color: 0x9a7b58, vertexColors: true, roughness: 0.92 });
    const leaf = () => new MeshStandardMaterial({ map: tex('leaf'), alphaTest: 0.3, side: DoubleSide, roughness: 0.75 });
    const leafMat = sway(leaf(), this.shoreTime, 0.28, 'pow(1.0 - uv.y, 2.0)');
    const bushMat = sway(leaf(), this.shoreTime, 0.07, '1.0 - uv.y');
    const rockMat = new MeshStandardMaterial({ color: 0x9a8f82, vertexColors: true, roughness: 0.95 });
    const trunks = palms.map((p) => new InstancedMesh(p.trunk, trunkMat, PALMS));
    const crowns = palms.map((p) => new InstancedMesh(p.leaves, leafMat, PALMS));
    const clumps = shrubs.map((g) => new InstancedMesh(g, bushMat, SHRUBS));
    const boulders = stones.map((g) => new InstancedMesh(g, rockMat, ROCKS));
    const np = [0, 0, 0], ns = [0, 0], nr = [0, 0, 0];
    const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
    const clear = hw + RAIL_AT + 3.5;
    for (let tries = 0; tries < 12000 && (sum(np) < 3 * PALMS || sum(ns) < 2 * SHRUBS || sum(nr) < 3 * ROCKS); tries++) {
      const x = minX - 160 + rnd() * (maxX - minX + 320);
      const y = minY - 160 + rnd() * (maxY - minY + 320);
      const d = dist(x, y);
      const h = hAt(x, y);
      if (d < clear || h < WATER_Y + 0.2) continue;
      const kind = rnd();
      o.position.set(x, h, -y);
      o.rotation.set(0, rnd() * Math.PI * 2, 0);
      if (kind < 0.4 && d > clear + 2 && h < 6) {
        const v = Math.floor(rnd() * 3);
        if (np[v] >= PALMS) continue;
        o.position.y -= 0.1;
        o.scale.setScalar(0.85 + rnd() * 0.35);
        o.updateMatrix();
        trunks[v].setMatrixAt(np[v], o.matrix);
        crowns[v].setMatrixAt(np[v], o.matrix);
        crowns[v].setColorAt(np[v]++, c.setHSL(0.2 + rnd() * 0.05, 0.35, 0.82 + rnd() * 0.18));
      } else if (kind < 0.75) {
        const v = Math.floor(rnd() * 2);
        if (ns[v] >= SHRUBS) continue;
        o.scale.setScalar(0.8 + rnd() * 0.8);
        o.updateMatrix();
        clumps[v].setMatrixAt(ns[v], o.matrix);
        clumps[v].setColorAt(ns[v]++, c.setHSL(0.18 + rnd() * 0.07, 0.4, 0.7 + rnd() * 0.25));
      } else if (h > 4 || h < 0.5) {
        const v = Math.floor(rnd() * 3);
        if (nr[v] >= ROCKS) continue;
        o.scale.set(0.6 + rnd() * 2.2, 0.5 + rnd() * 1.3, 0.6 + rnd() * 2.2);
        // Sink a little so the flat base never shows a gap on a slope.
        o.position.y -= 0.15 * o.scale.y;
        o.updateMatrix();
        boulders[v].setMatrixAt(nr[v]++, o.matrix);
      }
    }
    o.scale.setScalar(1);
    o.rotation.set(0, 0, 0);
    palms.forEach((_, v) => { trunks[v].count = crowns[v].count = np[v]; });
    clumps.forEach((m, v) => { m.count = ns[v]; });
    boulders.forEach((m, v) => { m.count = nr[v]; });
    for (const m of [...trunks, ...crowns, ...clumps, ...boulders]) m.castShadow = m.receiveShadow = true;
    this.world.add(...trunks, ...crowns, ...clumps, ...boulders);

    // Foam washing over the shallows.
    const foamSheet = new Mesh(shoreGeometry(pos, GX, GY, WATER_Y), foamMaterial(this.shoreTime));
    foamSheet.renderOrder = 1;
    this.world.add(foamSheet);

    // Islands on the horizon and a few sailboats.
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const islandMat = new MeshStandardMaterial({ color: 0x6f7f68, roughness: 1, flatShading: true });
    for (let k = 0; k < 7; k++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.max(W, H) * 0.8 + 500 + rnd() * 900;
      const isl = new Mesh(new ConeGeometry(120 + rnd() * 260, 50 + rnd() * 120, 9, 1), islandMat);
      isl.scale.y = 0.6;
      isl.position.set(cx + Math.cos(a) * r, WATER_Y + 10, -(cy + Math.sin(a) * r));
      this.world.add(isl);
    }
    const sailMat = new MeshStandardMaterial({ color: 0xfaf6ee, side: DoubleSide, roughness: 0.7 });
    const hullMat = new MeshStandardMaterial({ color: 0x24324a, roughness: 0.5 });
    for (let k = 0; k < 6; k++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.max(W, H) * 0.55 + rnd() * 300;
      const boat = new Group();
      const sail = new Mesh(new ConeGeometry(2.2, 9, 3, 1, true), sailMat);
      sail.position.set(0.5, 5.2, 0);
      sail.scale.z = 0.08;
      boat.add(new Mesh(new BoxGeometry(6, 1.2, 2), hullMat), sail);
      boat.position.set(cx + Math.cos(a) * r, WATER_Y + 0.3, -(cy + Math.sin(a) * r));
      boat.rotation.y = rnd() * Math.PI;
      this.world.add(boat);
    }

    this.decor.build(t, { rnd, hAt, dist, inside, water: WATER_Y });
  }

  resize(): void {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (!w || !h || (w === this.size[0] && h === this.size[1])) return;
    this.size = [w, h];
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
  }

  private place(car: CarView, p: Pose, r: Run, dt: number, now: number): void {
    const t = this.track!;
    const u = car.root.userData;
    this.blink(car, r.safe > 0 ? 0.55 + 0.45 * Math.cos(now / 70) : 1);
    if (r.lost > 0) {
      this.float(car, p, r, now, dt);
      return;
    }
    u.lostAt = -1;
    const air = p.air ?? 0;
    car.root.position.set(p.x, heightAt(t, r.seg, p.x, p.y) + air, -p.y);
    // Nose up or down with the slope under the kart; in the air it follows its flight path.
    const up = heightAt(t, r.seg, p.x + p.hx * 1.4, p.y + p.hy * 1.4) - heightAt(t, r.seg, p.x - p.hx * 1.4, p.y - p.hy * 1.4);
    const fw = Math.max(0.1, r.vx * p.hx + r.vy * p.hy);
    const pitch = air > 0 ? Math.max(-0.45, Math.min(0.35, Math.atan2(r.vz, fw))) : Math.atan2(up, 2.8);
    car.root.rotation.order = 'YZX';
    car.root.rotation.z += (pitch - car.root.rotation.z) * Math.min(1, dt * (air > 0 ? 8 : 20));
    car.root.rotation.x = 0;
    // A spin-out turns the kart twice round, ending where it points; timed by the clock so it stays smooth between ticks.
    if (r.hitAt !== u.hitAt) [u.hitAt, u.spinAt] = [r.hitAt, now - (r.tick - r.hitAt) * TICK_MS];
    const k = r.stun > 0 ? Math.min(1, (now - u.spinAt) / (STUN_TICKS * TICK_MS)) : 0;
    car.root.rotation.y = Math.atan2(p.hy, p.hx) + k * (2 - k) * Math.PI * 4;
    animateCar(car, {
      f: r.vx * p.hx + r.vy * p.hy, lat: r.vy * p.hx - r.vx * p.hy, yaw: r.yaw, steer: (r.keys & 1 ? 1 : 0) - (r.keys & 2 ? 1 : 0),
      braking: (r.keys & 4) !== 0, boost: r.boost > 0, offroad: r.offroad, expr: exprFor(r, car.face), dt, now,
    });
  }

  /** Off the deck in space: the kart drifts away from the track, tumbling slowly, until the respawn. */
  private float(car: CarView, p: Pose, r: Run, now: number, dt: number): void {
    const t = this.track!;
    const u = car.root.userData;
    if (u.lostAt !== r.lostAt) {
      u.lostAt = r.lostAt;
      u.lostT = now - (r.tick - r.lostAt) * TICK_MS;
      u.lostY = car.root.position.y;
      u.lostYaw = car.root.rotation.y;
    }
    const s = (now - u.lostT) / 1000;
    const v = Math.hypot(r.vx, r.vy);
    // Off an edge: away from the road; into a gap: on along the kart's path, sinking a little below the deck.
    const [dx, dy] = r.lostSide ? [-t.ty[r.seg] * r.lostSide, t.tx[r.seg] * r.lostSide] : [r.vx / (v || 1), r.vy / (v || 1)];
    const d = (Math.max(0.2, v) * 60 * 0.35 + 2.5) * s;
    car.root.position.set(p.x + dx * d, u.lostY + (r.lostSide ? 0.7 : -0.9) * s, -(p.y + dy * d));
    car.root.rotation.order = 'YZX';
    car.root.rotation.y = u.lostYaw + s * 0.9 * (r.lostSide || 1);
    car.root.rotation.z = s * 1.7;
    car.root.rotation.x = s * 1.1;
    animateCar(car, { f: 0, lat: 0, yaw: 0, steer: 0, braking: false, boost: false, offroad: false, expr: 'hit', dt, now });
  }

  /** Fades a kart in and out (the blink after a respawn); the followed kart is opaque, so it turns transparent only while blinking. */
  private blink(car: CarView, k: number): void {
    const u = car.root.userData;
    if (k === (u.blink ?? 1)) return;
    u.blink = k;
    for (const m of car.mats) {
      m.userData.solid ??= !m.transparent;
      if (m.userData.solid && m.transparent !== k < 1) {
        m.transparent = k < 1;
        m.needsUpdate = true;
      }
    }
    fadeCar(car, k);
  }

  private emit(pos: Vector3, color: number, n: number, speed: number, up: number): void {
    const col = new Color(color);
    const pa = this.sparks.geometry.attributes.position as BufferAttribute;
    const ca = this.sparks.geometry.attributes.color as BufferAttribute;
    for (let k = 0, i = 0; k < n && i < SPARKS; i++) {
      const s = this.spark[i];
      if (s.life > 0) continue;
      s.life = 0.2 + Math.random() * 0.3;
      s.vx = (Math.random() - 0.5) * speed;
      s.vz = (Math.random() - 0.5) * speed;
      s.vy = up * (0.5 + Math.random());
      s.floor = pos.y - 0.05;
      pa.setXYZ(i, pos.x, pos.y, pos.z);
      ca.setXYZ(i, col.r * 2, col.g * 2, col.b * 2);
      k++;
    }
  }

  private puff(pos: Vector3, vx: number, vz: number): void {
    const pa = this.smoke.geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < SMOKE; i++) {
      if (this.smokeLife[i] > 0) continue;
      this.smokeLife[i] = 1;
      pa.setXYZ(i, pos.x, pos.y + 0.3, pos.z);
      this.smokeVel.set([vx * 0.25 + (Math.random() - 0.5) * 1.6, 0.6 + Math.random() * 0.8, vz * 0.25 + (Math.random() - 0.5) * 1.6], i * 3);
      return;
    }
  }

  private skid(a: Vector3, b: Vector3): void {
    if (this.lastRear) {
      const pa = this.skids.geometry.attributes.position as BufferAttribute;
      for (const [k, cur] of [[0, a], [1, b]] as const) {
        const prev = this.lastRear[k];
        const i = this.skidAt;
        this.skidAt = (this.skidAt + 1) % SKIDS;
        const dx = cur.x - prev.x;
        const dz = cur.z - prev.z;
        const l = Math.hypot(dx, dz) || 1;
        const nx = (-dz / l) * 0.15;
        const nz = (dx / l) * 0.15;
        // Just under the wheel line: the crowned road rises to 0.08 above foot height.
        pa.setXYZ(i * 4, prev.x + nx, prev.y - 0.005, prev.z + nz);
        pa.setXYZ(i * 4 + 1, prev.x - nx, prev.y - 0.005, prev.z - nz);
        pa.setXYZ(i * 4 + 2, cur.x + nx, cur.y - 0.005, cur.z + nz);
        pa.setXYZ(i * 4 + 3, cur.x - nx, cur.y - 0.005, cur.z - nz);
      }
      pa.needsUpdate = true;
    }
    this.lastRear = [a.clone(), b.clone()];
  }

  /** Draws a frame: `me` is the followed car (this player or the one watched), `others` the ghosts in setTrack order. */
  render(me: Driven, others: Driven[], now: number, at = me.run.tick): void {
    if (this.lost || !this.me) return;
    this.resize();
    if (!this.size[0]) return;
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0.016);
    this.last = now;
    this.guard(dt);
    const { run: r } = me;
    let p = me.pose;
    let T = -1;
    if (this.cineAt && this.track) {
      if (!this.cine) {
        this.cine = { at: this.cineAt, x: p.x, y: p.y, hx: p.hx, hy: p.hy, seg: r.seg, off: 0, v: Math.max(0.2, r.vx * p.hx + r.vy * p.hy), fired: 0 };
        const t = this.track;
        this.cine.off = (p.x - t.x[r.seg]) * -t.ty[r.seg] + (p.y - t.y[r.seg]) * t.tx[r.seg];
      }
      T = (now - this.cine.at) / 1000;
      p = this.coast(T);
      const c = this.me;
      this.cineY = heightAt(this.track, this.cineSeg, p.x, p.y);
      c.root.position.set(p.x, this.cineY, -p.y);
      c.root.rotation.y = Math.atan2(p.hy, p.hx);
      const v = this.cine.v * Math.exp(-2 * warp(T));
      animateCar(c, { f: v, lat: 0, yaw: 0, steer: 0, braking: false, boost: false, offroad: false, cheer: T > 0.25, dt: dt * (T < 0.9 ? 0.3 : 1), now });
      this.celebrate(p, T, dt * (T < 0.9 ? 0.3 : 1));
    } else this.place(this.me, p, r, dt, now);
    const fur = this.shadowsCut ? 0.5 : 1;
    this.me.driver.detail(fur);
    others.forEach((o, i) => {
      const g = this.ghosts[i];
      if (!g) return;
      this.place(g, o.pose, o.run, dt, now);
      // Fade by distance to the camera: a ghost just behind this car must not cover the road.
      const d = this.camera.position.distanceTo(g.root.position);
      g.root.visible = o.run.tick > 0 && d > 9;
      fadeCar(g, Math.min(1, (d - 9) / 10) * (g.root.userData.blink ?? 1));
      g.driver.detail(fur * Math.min(1, Math.max(0, (45 - d) / 30)));
    });

    const cars: Car[] = [{ run: r, pose: p, root: this.me.root }];
    others.forEach((o, i) => this.ghosts[i] && cars.push({ run: o.run, pose: o.pose, root: this.ghosts[i].root }));
    // Before the props lift a kart into a swap portal: the camera and the wheel effects stay on the road.
    const footY = this.me.root.position.y;
    this.props.update(r, at, cars, now);
    if (this.spaceOn) this.space.update(r, at, cars, this.camera, now);
    this.fx.update(dt * (T >= 0 && T < 0.9 ? 0.3 : 1), this.camera);
    this.decor.update(now);

    if (T >= 0) {
      this.stepParticles(dt * (T < 0.9 ? 0.3 : 1));
      this.cineCamera(p, T);
    } else {
    // Rear wheels in world space, for sparks, smoke and skid marks. Local +z is the car's right.
    const c = p.hx;
    const sn = p.hy;
    const gy = footY;
    const rear = (z: number) => new Vector3(p.x + REAR_X * c + z * sn, gy + 0.1, -p.y - REAR_X * sn + z * c);
    const rl = rear(-REAR_Z);
    const rr = rear(REAR_Z);
    const v = Math.hypot(r.vx, r.vy);
    const slide = Math.abs(r.vy * p.hx - r.vx * p.hy);
    if (r.drift) {
      const lv = level(r.charge);
      const outer = r.drift > 0 ? rr : rl;
      if (lv) this.emit(outer, CHARGE_COLORS[lv], 2 + lv, 5, 2.5);
      if (Math.random() < 0.35 && !this.spaceOn) this.puff(Math.random() < 0.5 ? rl : rr, r.vx * 60, -r.vy * 60);
    }
    // No rubber marks on the space deck. A slide that flickers for a frame or two keeps one unbroken mark.
    if ((r.drift || slide > 0.1) && !r.lost && !r.flying && !this.spaceOn) {
      this.skid(rl, rr);
      this.skidSeen = now;
    } else if (now - this.skidSeen > 150) this.lastRear = null;
    if (r.offroad && v > 0.15 && Math.random() < 0.6) this.puff(Math.random() < 0.5 ? rl : rr, r.vx * 60, -r.vy * 60);
    if (r.wallAt !== this.seen.wall && r.wallAt > r.tick - 3) {
      this.seen.wall = r.wallAt;
      this.shake = Math.min(1, this.shake + v * 1.4);
      this.emit(new Vector3(p.x + 2 * c, gy + 0.6, -p.y - 2 * sn), 0xffc070, 12, 10, 3);
    }
    if (r.landAt !== this.seen.land && r.landAt >= 0) {
      this.seen.land = r.landAt;
      this.shake = Math.min(1, this.shake + 0.35);
      for (let k = 0; k < 6; k++) this.puff(k % 2 ? rl : rr, r.vx * 30, -r.vy * 30);
    }
    if (r.boostAt !== this.seen.boost && r.boostAt >= 0) {
      this.seen.boost = r.boostAt;
      this.fovBoost = 1;
    }
    this.stepParticles(dt);

    // Chase camera fixed to the (interpolated) car; only its direction is eased, so it never jitters.
    // In a drift it looks between the nose and the travel, so the slide shows.
    const aim = this.tmp.set(p.hx, 0, -p.hy);
    if (r.drift && v > 0.05) aim.lerp(new Vector3(r.vx / v, 0, -r.vy / v), 0.55);
    aim.normalize();
    if (!this.camInit) {
      this.camDir.copy(aim);
      this.camY = gy;
      this.camInit = true;
    }
    this.camY += (gy - this.camY) * Math.min(1, dt * 6);
    this.camDir.lerp(aim, 1 - Math.exp(-dt * 7)).normalize();
    const d = this.camDir;
    const portrait = this.camera.aspect < 1;
    const back = portrait ? 9.5 : 7.6;
    this.camPos.set(p.x - d.x * back, this.camY + (portrait ? 3.9 : 3.1), -p.y - d.z * back);
    const look = new Vector3(p.x + d.x * 8, this.camY + 1.3, -p.y + d.z * 8);
    this.fovBoost = Math.max(r.boost > 0 ? 0.6 : 0, this.fovBoost - dt * 1.5);
    const speedFov = Math.min(1, v / VMAX) * 6 + Math.max(0, (v - VMAX) / (VBOOST - VMAX)) * 6;
    const baseFov = portrait ? 76 : 58;
    this.camera.fov += (baseFov + speedFov + this.fovBoost * 10 - this.camera.fov) * Math.min(1, dt * 6);
    this.camera.updateProjectionMatrix();
    this.shake = Math.max(0, this.shake - dt * 3);
    if (r.lost > 0) {
      // Floating away: the camera stays put and watches the kart go.
      this.hold ??= this.camera.position.clone();
      this.camera.position.copy(this.hold);
      this.camera.lookAt(this.me.root.position);
    } else {
      this.hold = null;
      this.camera.position.copy(this.camPos);
      if (this.shake > 0) this.camera.position.add(new Vector3((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake * 0.6, 0));
      this.camera.lookAt(look);
    }

    }

    // The sun's shadow box follows the car.
    const sy = this.me.root.position.y;
    const sd = this.spaceOn ? SPACE_SUN : SUN;
    this.sun.position.set(p.x + sd.x * 200, sy + sd.y * 200, -p.y + sd.z * 200);
    this.sun.target.position.set(p.x, sy, -p.y);
    this.padTex.offset.y = -now / 600;
    this.water.material.uniforms.time.value = now / 1000;
    this.shoreTime.value = now / 1000;
    this.sky.material.uniforms.time.value = now / 1000;

    const want = this.spaceOn ? (this.bloomCut ? '' : 'bloom') : TIERS[this.tier].gtao ? 'gtao' : '';
    if (want !== this.chain) {
      this.composer?.dispose();
      this.composer = null;
      this.chain = want;
      if (want) {
        const c = (this.composer = new EffectComposer(this.renderer));
        c.addPass(new RenderPass(this.scene, this.camera));
        if (want === 'bloom') c.addPass(new UnrealBloomPass(new Vector2(256, 256), 0.7, 0.5, 0.85));
        else c.addPass(gtao(this.scene, this.camera, this.size));
        c.addPass(new OutputPass());
        c.setSize(this.size[0], this.size[1]);
      }
    }
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  /** Pose of the coasting car `T` seconds into the cut scene: it slows down along the track and drifts to its centre. */
  private coast(T: number): Pose {
    const c = this.cine!;
    const t = this.track!;
    const k = 2;
    const tau = warp(T);
    const d = ((c.v * 60) / k) * (1 - Math.exp(-k * tau));
    const fi = c.seg + d / STEP;
    const i = Math.floor(fi) % t.n;
    const j = (i + 1) % t.n;
    const fr = fi - Math.floor(fi);
    this.cineSeg = i;
    const tx = t.tx[i] + (t.tx[j] - t.tx[i]) * fr;
    const ty = t.ty[i] + (t.ty[j] - t.ty[i]) * fr;
    const off = c.off * Math.exp(-k * tau);
    const w = Math.min(1, tau * 2.5);
    const hx = c.hx + (tx - c.hx) * w;
    const hy = c.hy + (ty - c.hy) * w;
    const l = Math.hypot(hx, hy);
    return { x: t.x[i] + (t.x[j] - t.x[i]) * fr - ty * off, y: t.y[i] + (t.y[j] - t.y[i]) * fr + tx * off, hx: hx / l, hy: hy / l };
  }

  /** Swings from the chase position round to the front of the car, closing in, then keeps circling slowly. */
  private cineCamera(p: Pose, T: number): void {
    const s = ease(T / 2.6);
    const a = Math.atan2(p.hy, p.hx) + Math.PI + s * Math.PI * 0.8 + Math.max(0, T - 2.6) * 0.12;
    const dist = this.camera.aspect < 1 ? 10 - 3 * s : 7.6 - 3 * s;
    this.camera.position.set(p.x + Math.cos(a) * dist, this.cineY + 3.1 - 1.5 * s, -(p.y + Math.sin(a) * dist));
    this.camera.lookAt(p.x, this.cineY + 1.0 + 0.3 * s, -p.y);
    this.camera.fov += (52 - this.camera.fov) * 0.08;
    this.camera.updateProjectionMatrix();
  }

  /** Confetti from two cannons beside the car, fireworks in the sky in front of the camera. */
  private celebrate(p: Pose, T: number, dt: number): void {
    const c = this.cine!;
    const cols = [...CAR_COLORS, 0xffffff, 0xffd34a].map((h) => new Color(h));
    const shots = [0.08, 1.3, 0.5, 1.2, 1.9, 2.6].sort((a, b) => a - b);
    const cannons = [0.08, 1.3];
    while (c.fired < shots.length && T >= shots[c.fired]) {
      const at = shots[c.fired++];
      const k = c.fired - 1 - cannons.filter((x) => x < at).length;
      if (cannons.includes(at)) {
        const half = at === cannons[0] ? 0 : 1;
        const ca = this.confetti.geometry.attributes.color as BufferAttribute;
        const pa = this.confetti.geometry.attributes.position as BufferAttribute;
        this.conf.forEach((b, i) => {
          if ((i < CONFETTI / 2 ? 0 : 1) !== half) return;
          const side = i % 2 ? 1 : -1;
          const sx = p.hy * side;
          const sy = -p.hx * side;
          b.life = 5 + Math.random() * 2;
          const out = 2 + Math.random() * 5;
          const fwd = (Math.random() - 0.3) * 6;
          b.vx = -sx * out + p.hx * fwd + (Math.random() - 0.5) * 2;
          b.vz = -(-sy * out + p.hy * fwd) + (Math.random() - 0.5) * 2;
          b.vy = 7 + Math.random() * 7;
          pa.setXYZ(i, p.x + sx * 2.6, this.cineY + 0.4, -(p.y + sy * 2.6));
          const col = cols[i % cols.length];
          ca.setXYZ(i, col.r, col.g, col.b);
        });
        ca.needsUpdate = true;
      } else {
        const fwd = this.camera.getWorldDirection(new Vector3());
        const at = this.camera.position.clone().addScaledVector(fwd, 42);
        at.x += (Math.random() - 0.5) * 30;
        at.y = this.camera.position.y + 9 + Math.random() * 5;
        const col = cols[(k * 3) % cols.length].clone().multiplyScalar(2.2);
        const pa = this.fireworks.geometry.attributes.position as BufferAttribute;
        for (let n = 0; n < 180; n++) {
          const i = k * 180 + n;
          const b = this.fw[i];
          const u = Math.random() * 2 - 1;
          const th = Math.random() * Math.PI * 2;
          const r = Math.sqrt(1 - u * u);
          const sp = 9 + Math.random() * 4;
          b.vx = r * Math.cos(th) * sp;
          b.vy = u * sp;
          b.vz = r * Math.sin(th) * sp;
          b.life = 1.6 + Math.random() * 0.4;
          b.r = col.r;
          b.g = col.g;
          b.b = col.b;
          pa.setXYZ(i, at.x, at.y, at.z);
        }
      }
    }
    const pa = this.confetti.geometry.attributes.position as BufferAttribute;
    const drag = Math.exp(-1.6 * dt);
    this.conf.forEach((b, i) => {
      if (b.life <= 0) return;
      b.life -= dt;
      b.vx *= drag;
      b.vz *= drag;
      b.vy = Math.max(-2.2, b.vy - 9 * dt);
      const y = pa.getY(i) + b.vy * dt;
      if (y <= 0.03) b.life = Math.min(b.life, 1.5);
      const flutter = Math.sin(T * 9 + i) * 0.8 * dt;
      pa.setXYZ(i, pa.getX(i) + b.vx * dt + flutter, b.life > 0 ? Math.max(0.03, y) : -50, pa.getZ(i) + b.vz * dt + flutter);
    });
    pa.needsUpdate = true;
    const fa = this.fireworks.geometry.attributes.position as BufferAttribute;
    const fc = this.fireworks.geometry.attributes.color as BufferAttribute;
    const fdrag = Math.exp(-1.8 * dt);
    this.fw.forEach((b, i) => {
      if (b.life <= 0) {
        fa.setY(i, -50);
        return;
      }
      b.life -= dt;
      b.vx *= fdrag;
      b.vy = b.vy * fdrag - 3 * dt;
      b.vz *= fdrag;
      fa.setXYZ(i, fa.getX(i) + b.vx * dt, fa.getY(i) + b.vy * dt, fa.getZ(i) + b.vz * dt);
      const k = Math.max(0, Math.min(1, b.life / 1.2));
      fc.setXYZ(i, b.r * k, b.g * k, b.b * k);
    });
    fa.needsUpdate = true;
    fc.needsUpdate = true;
  }

  private stepParticles(dt: number): void {
    const pa = this.sparks.geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < SPARKS; i++) {
      const s = this.spark[i];
      if (s.life <= 0) {
        pa.setY(i, -50);
        continue;
      }
      s.life -= dt;
      s.vy -= 14 * dt;
      pa.setXYZ(i, pa.getX(i) + s.vx * dt, Math.max(s.floor ?? 0.05, pa.getY(i) + s.vy * dt), pa.getZ(i) + s.vz * dt);
    }
    pa.needsUpdate = true;
    (this.sparks.geometry.attributes.color as BufferAttribute).needsUpdate = true;
    const sm = this.smoke.geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < SMOKE; i++) {
      if (this.smokeLife[i] <= 0) {
        sm.setY(i, -50);
        continue;
      }
      this.smokeLife[i] -= dt * 1.1;
      const v = this.smokeVel;
      sm.setXYZ(i, sm.getX(i) + v[i * 3] * dt, sm.getY(i) + v[i * 3 + 1] * dt, sm.getZ(i) + v[i * 3 + 2] * dt);
    }
    sm.needsUpdate = true;
  }

  /** Slow device: after 2 s of frames over 40 ms, drop to pixel ratio 1 and a smaller shadow map (a 30 Hz-throttled frame is not slow). */
  private guard(dt: number): void {
    const s = this.slow;
    if (dt < 0.04) {
      s.since = 0;
      return;
    }
    s.since += dt;
    // Bloom goes first, then the pixel ratio and shadow size.
    if (s.since > 2 && this.spaceOn && !this.bloomCut) {
      this.bloomCut = true;
      s.since = 0;
      return;
    }
    if (s.since > 2 && !this.shadowsCut) {
      this.shadowsCut = true;
      this.renderer.setPixelRatio(1);
      this.composer?.setPixelRatio(1);
      this.sun.shadow.mapSize.set(1024, 1024);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      this.size = [0, 0];
      s.since = 0;
      return;
    }
    // Then a step down the quality tiers: GTAO off, half the grass.
    if (s.since > 2 && this.tier !== 'low') {
      this.tier = lower(this.tier);
      if (this.grass) this.grass.count = Math.min(this.grass.count, Math.floor(this.grass.count / 2));
      s.since = 0;
    }
  }
}

/** Five thin blades fanned out, darker at the root. */
function tuftGeometry(): BufferGeometry {
  const pos: number[] = [], col: number[] = [];
  for (let b = 0; b < 5; b++) {
    const a = (b / 5) * Math.PI, lean = 0.15 + (b % 3) * 0.1, h = 0.45 + (b % 2) * 0.2;
    const cx = Math.cos(a) * 0.06, cz = Math.sin(a) * 0.06;
    pos.push(-cx, 0, -cz, cx, 0, cz, Math.cos(a + 1.6) * lean, h, Math.sin(a + 1.6) * lean);
    col.push(0.35, 0.35, 0.35, 0.35, 0.35, 0.35, 1, 1, 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
