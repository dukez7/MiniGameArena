// Sunset Drift's space map: the sky, the floating deck, its hazards and the space items' effects. Display only.
import {
  AdditiveBlending, BackSide, BufferAttribute, BufferGeometry, Camera, Color, ConeGeometry, CylinderGeometry, DoubleSide,
  Group, IcosahedronGeometry, InstancedMesh, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, OctahedronGeometry,
  PlaneGeometry, Points, PointsMaterial, RingGeometry, ShaderMaterial, SphereGeometry, Sprite, SpriteMaterial,
  TorusGeometry, Vector3, type Texture,
} from 'three';
import {
  armAt, EDGE, EV_FREEZE, EV_HOLE, EV_WAVE, FREEZE_FLY, HOLE_ARM, HOLE_LIFE, METEOR_R, RAIL, WAVE_DELAY, WAVE_R, type Run,
} from './core/sim.ts';
import { GAP, METEOR_EVERY, RAIL_L, RAIL_R, RAMP_LEN, STEP, type Track } from './core/track.ts';
import type { Fx } from './fx.ts';
import { canvasTex, type Car } from './props.ts';
import type { TexSize } from './coast/keys.ts';
import { tex } from './coast/load.ts';
import { asteroid } from './coast/flora.ts';

const ease = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const hot = (c: number, k: number) => new Color(c).multiplyScalar(k);
const ROCK_O = new Object3D(), ROCK_AX = new Vector3();

function mulberry(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let softTex: Texture | null = null;
/** A white radial gradient: the base of every glow. */
export function soft(): Texture {
  return (softTex ??= canvasTex(64, 64, (g) => {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.3, 'rgba(255,255,255,0.4)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 64, 64);
  }, false));
}

export function glowSprite(color: number, size: number, opacity = 1): Sprite {
  const s = new Sprite(new SpriteMaterial({ map: soft(), color, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity }));
  s.scale.setScalar(size);
  return s;
}

/** A cratered rock, the same for the same seed. */
export const rockGeometry = (seed = 1): BufferGeometry => asteroid(mulberry(seed));

/** An item crystal: a glassy octahedron with a bright core and a halo. */
export function crystal(color: number): Group {
  const g = new Group();
  const m = new Mesh(new OctahedronGeometry(0.85, 0), new MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: 0.7, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.85, flatShading: true,
  }));
  m.scale.set(1, 1.35, 1);
  const core = new Mesh(new OctahedronGeometry(0.32, 0), new MeshBasicMaterial({ color: hot(0xffffff, 2.2) }));
  g.add(m, core, glowSprite(color, 3.2, 0.55));
  return g;
}

/** Rings of colour turning about the centre of a disc (uv space); `fade` dims it. */
function swirl(inner: number, outer: number, speed: number, hole: number): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide, blending: AdditiveBlending,
    uniforms: { time: { value: 0 }, fade: { value: 1 }, a: { value: new Color(inner) }, b: { value: new Color(outer) }, hole: { value: hole } },
    vertexShader: 'varying vec2 vU; void main(){ vU = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform float time, hole, fade; uniform vec3 a, b; varying vec2 vU;
      void main(){
        float r = length(vU); if (r > 1.) discard;
        float ang = atan(vU.y, vU.x);
        float arms = .5 + .5 * sin(ang * 3. + r * 10. - time * ${speed.toFixed(1)});
        float ring = smoothstep(hole, hole + .12, r) * (1. - smoothstep(.75, 1., r)) * fade;
        vec3 col = mix(a, b, r) * (.45 + .8 * arms);
        gl_FragColor = vec4(col * ring, ring * (.55 + .45 * arms)); }`,
  });
}

/** A disc mesh whose uv spans the square around it, for `swirl`. */
const disc = (r: number, mat: ShaderMaterial) => new Mesh(new PlaneGeometry(2 * r, 2 * r), mat);

/** Ramp kicker materials: glowing pink chevrons on dark metal. */
export function rampMaterials(): { top: MeshStandardMaterial; side: MeshStandardMaterial } {
  const chevron = canvasTex(64, 128, (g) => {
    g.fillStyle = '#2b1f44';
    g.fillRect(0, 0, 64, 128);
    g.strokeStyle = '#ff5fd8';
    g.lineWidth = 10;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (let y = 10; y < 128; y += 40) {
      g.beginPath();
      g.moveTo(8, y + 24);
      g.lineTo(32, y);
      g.lineTo(56, y + 24);
      g.stroke();
    }
  });
  chevron.repeat.set(3, 1);
  return {
    top: new MeshStandardMaterial({ map: chevron, emissiveMap: chevron, emissive: 0xffffff, emissiveIntensity: 0.8, roughness: 0.4, side: DoubleSide }),
    side: new MeshStandardMaterial({ color: 0x1b1d2b, metalness: 0.8, roughness: 0.4, side: DoubleSide }),
  };
}

interface ArmView { root: Group; arm: Group; tip: Sprite }
interface MeteorView { mark: Mesh<RingGeometry, MeshBasicMaterial>; fill: Mesh<RingGeometry, MeshBasicMaterial>; rock: Mesh; tail: Mesh; glow: Sprite; shock: Mesh<PlaneGeometry, ShaderMaterial>; spot: Vector3; from: Vector3; fired: number; shockAt: number }
interface HoleView { root: Group; disk: Mesh<PlaneGeometry, ShaderMaterial>; specks: Points<BufferGeometry, PointsMaterial>; seen: number }
interface WaveView { root: Group; ring: Mesh<PlaneGeometry, ShaderMaterial>; dome: Mesh<SphereGeometry, ShaderMaterial>; seen: number }
/** `follow`: the exit portal rides with the kart, shrinking round it as it comes through. */
interface Portal { root: Group; mat: ShaderMaterial; at: number; follow: Object3D | null }
interface CarFx { warp: number; jump: number; knock: number; lost: boolean; frozen: boolean; ice: Mesh | null; flames: Group | null; trail: number }

const SPECKS = 48;

/** Light comes from here in space (the scene's sun), for the planets' day and night sides. */
const SUN_DIR = new Vector3(800, 900, 400).normalize();
const NOISE = `
  float h3(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
    return mix(mix(mix(h3(i), h3(i+vec3(1,0,0)), f.x), mix(h3(i+vec3(0,1,0)), h3(i+vec3(1,1,0)), f.x), f.y),
               mix(mix(h3(i+vec3(0,0,1)), h3(i+vec3(1,0,1)), f.x), mix(h3(i+vec3(0,1,1)), h3(i+vec3(1,1,1)), f.x), f.y), f.z); }
  float fb(vec3 p){ float s = 0., a = .5; for (int k = 0; k < 5; k++){ s += a * n3(p); p *= 2.07; a *= .5; } return s; }`;

/** 0: a banded gas giant with turbulent belts; 1: a grey cratered moon. Lit by the sun with a soft terminator. */
function planetMaterial(kind: 0 | 1): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { sun: { value: SUN_DIR } },
    vertexShader: `varying vec3 vO; varying vec3 vN;
      void main(){ vO = normalize(position); vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
    fragmentShader: `uniform vec3 sun; varying vec3 vO; varying vec3 vN; ${NOISE}
      void main(){
        vec3 c;
        if (${kind === 0 ? 'true' : 'false'}) {
          float warp = fb(vO * 3.1 + 2.) - .5;
          float lat = vO.y + warp * .22 + (fb(vO * 9. + 7.) - .5) * .05;
          float b = sin(lat * 23.) * .5 + .5, b2 = sin(lat * 61. + 1.3) * .5 + .5;
          c = mix(vec3(.42, .16, .06), vec3(.86, .52, .26), b);
          c = mix(c, vec3(.95, .8, .6), b2 * .25);
          c *= .85 + .3 * fb(vO * 14.);
        } else {
          float m = fb(vO * 4.), cr = smoothstep(.62, .7, fb(vO * 11. + 3.)) - smoothstep(.7, .78, fb(vO * 11. + 3.));
          c = vec3(.55, .57, .62) * (.7 + .5 * m) * (1. - .25 * cr);
        }
        float lit = smoothstep(-.15, .35, dot(normalize(vN), sun));
        gl_FragColor = vec4(c * (.05 + .8 * lit), 1.);
      }`,
  });
}

/** A thin glowing shell around a planet, brightest at the limb and on the day side. */
function atmosphere(color: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { sun: { value: SUN_DIR }, tint: { value: new Color(color) } },
    side: BackSide, transparent: true, depthWrite: false, blending: AdditiveBlending,
    vertexShader: `varying vec3 vN; varying vec3 vP;
      void main(){ vN = normalize(mat3(modelMatrix) * normal); vP = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`,
    fragmentShader: `uniform vec3 sun; uniform vec3 tint; varying vec3 vN; varying vec3 vP;
      void main(){
        vec3 v = normalize(cameraPosition - vP);
        // Zero at the shell's own outline, peaking just inside it: a haze, not a drawn ring.
        float a = abs(dot(normalize(vN), v));
        float rim = pow(1. - a, 2.) * smoothstep(0., .35, a);
        float day = smoothstep(-.3, .5, dot(normalize(vN), sun));
        gl_FragColor = vec4(tint * rim * (.25 + .9 * day), 1.);
      }`,
  });
}

export class Space {
  /** Sky, stars and planets: moved with the camera so they stay at the horizon. */
  readonly sky = new Group();
  readonly group = new Group();
  private fx: Fx;
  private track: Track | null = null;
  private swirls = new Set<ShaderMaterial>();
  private arms: ArmView[] = [];
  private meteors: MeteorView[] = [];
  private rocks: Group | null = null;
  /** Per asteroid: x, y, z, scale, tumble axis (3), tumble rate, bob height, phase. */
  private drift = new Float32Array(0);
  private holes = new Map<number, HoleView>();
  private waves = new Map<number, WaveView>();
  private bolts = new Map<number, Sprite>();
  private portals: Portal[] = [];
  private cars = new Map<Object3D, CarFx>();
  private last = 0;
  private iceMat = new MeshStandardMaterial({ color: 0xbfefff, emissive: 0x3aa8ff, emissiveIntensity: 0.35, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.55, flatShading: true, depthWrite: false });
  private iceGeo = new IcosahedronGeometry(1.9, 1);

  constructor(fx: Fx) {
    this.fx = fx;
    this.buildSky();
  }

  private buildSky(): void {
    const s = this.sky;
    s.add(new Mesh(new SphereGeometry(3000, 48, 24), new ShaderMaterial({
      side: BackSide, depthWrite: false,
      vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec3 vD;
        float h(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float nz(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
          return mix(mix(mix(h(i), h(i+vec3(1,0,0)), f.x), mix(h(i+vec3(0,1,0)), h(i+vec3(1,1,0)), f.x), f.y),
                     mix(mix(h(i+vec3(0,0,1)), h(i+vec3(1,0,1)), f.x), mix(h(i+vec3(0,1,1)), h(i+vec3(1,1,1)), f.x), f.y), f.z); }
        float fbm(vec3 p){ float s = 0., a = .5; for (int k = 0; k < 5; k++){ s += a * nz(p); p *= 2.03; a *= .5; } return s; }
        void main(){
          vec3 d = normalize(vD);
          vec3 c = mix(vec3(.01, .01, .04), vec3(.04, .02, .09), d.y * .5 + .5);
          float band = exp(-pow(dot(d, normalize(vec3(.3, .9, .2))) * 3.2, 2.));
          c += vec3(.55, .16, .62) * pow(fbm(d * 3. + 1.7), 3.) * 1.4 * (.35 + band);
          c += vec3(.1, .45, .8) * pow(fbm(d * 5. + 9.), 4.) * 1.6 * band;
          gl_FragColor = vec4(c, 1.); }`,
    })));
    const rnd = mulberry(77);
    const N = 5000;
    const sp = new Float32Array(N * 3);
    const sc = new Float32Array(N * 3);
    const v = new Vector3();
    const c = new Color();
    for (let k = 0; k < N; k++) {
      const z = rnd() * 2 - 1;
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(1 - z * z);
      v.set(r * Math.cos(a), z, r * Math.sin(a)).multiplyScalar(2800);
      sp.set([v.x, v.y, v.z], k * 3);
      c.setHSL(0.55 + rnd() * 0.15, 0.6, 0.7 + rnd() * 0.3);
      sc.set([c.r, c.g, c.b], k * 3);
    }
    const sg = new BufferGeometry();
    sg.setAttribute('position', new BufferAttribute(sp, 3));
    sg.setAttribute('color', new BufferAttribute(sc, 3));
    s.add(new Points(sg, new PointsMaterial({ size: 2.2, sizeAttenuation: false, vertexColors: true, depthWrite: false, fog: false })));
    // A few bright stars with a soft glow, so the field has depth instead of one dot size.
    const B = 260, bp = new Float32Array(B * 3), bc = new Float32Array(B * 3);
    for (let k = 0; k < B; k++) {
      const z = rnd() * 2 - 1, a = rnd() * Math.PI * 2, r = Math.sqrt(1 - z * z);
      v.set(r * Math.cos(a), z, r * Math.sin(a)).multiplyScalar(2750);
      bp.set([v.x, v.y, v.z], k * 3);
      c.setHSL(rnd() < 0.3 ? 0.08 : 0.6, 0.5, 0.75 + rnd() * 0.25);
      bc.set([c.r, c.g, c.b], k * 3);
    }
    const bg = new BufferGeometry();
    bg.setAttribute('position', new BufferAttribute(bp, 3));
    bg.setAttribute('color', new BufferAttribute(bc, 3));
    s.add(new Points(bg, new PointsMaterial({ map: soft(), size: 9, sizeAttenuation: false, vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false, fog: false })));

    const planet = new Mesh(new SphereGeometry(420, 96, 48), planetMaterial(0));
    planet.position.set(-1100, 420, -2200);
    planet.rotation.z = 0.35;
    const air = new Mesh(new SphereGeometry(445, 64, 32), atmosphere(0xffb27a));
    air.position.copy(planet.position);
    const ringTex = canvasTex(256, 4, (g) => {
      const gr = g.createLinearGradient(0, 0, 256, 0);
      gr.addColorStop(0, 'rgba(255,210,160,0)');
      gr.addColorStop(0.2, 'rgba(255,210,160,.55)');
      gr.addColorStop(0.45, 'rgba(200,160,130,.2)');
      gr.addColorStop(0.6, 'rgba(255,225,190,.6)');
      gr.addColorStop(1, 'rgba(255,210,160,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 256, 4);
    }, false);
    const ringGeo = new RingGeometry(540, 900, 128, 1);
    const uv = ringGeo.attributes.uv as BufferAttribute;
    const rp = ringGeo.attributes.position as BufferAttribute;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, (Math.hypot(rp.getX(k), rp.getY(k)) - 540) / 360, 0.5);
    const ring = new Mesh(ringGeo, new MeshBasicMaterial({ map: ringTex, transparent: true, side: DoubleSide, depthWrite: false, fog: false }));
    ring.position.copy(planet.position);
    ring.rotation.set(1.25, 0.2, 0.35);
    const moon = new Mesh(new SphereGeometry(80, 64, 32), planetMaterial(1));
    moon.position.set(1300, 650, -1900);
    const halo = new Mesh(new SphereGeometry(86, 48, 24), atmosphere(0x9ab8ff));
    halo.position.copy(moon.position);
    s.add(planet, air, ring, moon, halo);
  }

  private swirl(inner: number, outer: number, speed: number, hole: number): ShaderMaterial {
    const m = swirl(inner, outer, speed, hole);
    this.swirls.add(m);
    return m;
  }

  /** The deck (with no floor over the gaps), its edges and rails, the pads' plasma rings, asteroids, arms and meteor spots. */
  build(t: Track, world: Group, size: TexSize): void {
    this.track = t;
    this.group.clear();
    for (const m of this.swirls) m.dispose();
    this.swirls.clear();
    this.holes.clear();
    this.waves.clear();
    this.bolts.clear();
    this.portals = [];
    this.arms = [];
    this.meteors = [];
    this.cars.clear();
    const n = t.n;
    const hw = t.hw;
    const E = hw + EDGE;
    const rnd = mulberry(n * 17 + Math.round(t.x[0] * 3));
    const P = (i: number, off: number, dy = 0) => {
      const j = ((i % n) + n) % n;
      return new Vector3(t.x[j] - t.ty[j] * off, t.z[j] + dy, -(t.y[j] + t.tx[j] * off));
    };
    const gap = new Uint8Array(n);
    for (const r of t.ramps) for (let k = RAMP_LEN + 1; k <= RAMP_LEN + GAP; k++) gap[(r + k) % n] = 1;
    const runs = (keep: (i: number) => boolean) => {
      const out: number[][] = [];
      let cur: number[] = [];
      for (let i = 0; i < n; i++) {
        if (keep(i) && keep((i + 1) % n)) {
          if (!cur.length) cur.push(i);
          cur.push(i + 1);
        } else if (cur.length) {
          out.push(cur);
          cur = [];
        }
      }
      if (cur.length) out.push(cur);
      return out;
    };
    /** Quads along the runs from offset a to b (left positive), heights dyA/dyB over the deck; v repeats every `rep` m. */
    const strip = (segs: number[][], a: number, b: number, dyA: number, dyB: number, rep: number, along = false) => {
      const pos: number[] = [];
      const uvs: number[] = [];
      for (const run of segs) {
        for (let s = 0; s < run.length - 1; s++) {
          const [i, j] = [run[s], run[s + 1]];
          const [p0, p1, p2, p3] = [P(i, a, dyA), P(i, b, dyB), P(j, a, dyA), P(j, b, dyB)];
          pos.push(...p0.toArray(), ...p2.toArray(), ...p1.toArray(), ...p1.toArray(), ...p2.toArray(), ...p3.toArray());
          const [v0, v1] = [(i * STEP) / rep, (j * STEP) / rep];
          if (along) uvs.push(v0, 0, v1, 0, v0, 1, v0, 1, v1, 0, v1, 1);
          else uvs.push(0, v0, 0, v1, 1, v0, 1, v0, 0, v1, 1, v1);
        }
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
      g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
      g.computeVertexNormals();
      return g;
    };

    const hazard = canvasTex(64, 64, (g) => {
      g.fillStyle = '#ffb020';
      g.fillRect(0, 0, 64, 64);
      g.fillStyle = '#1a1a22';
      for (let k = -64; k < 128; k += 32) {
        g.beginPath(); g.moveTo(k, 0); g.lineTo(k + 16, 0); g.lineTo(k - 48, 64); g.lineTo(k - 64, 64); g.fill();
      }
    });
    const solid = runs((i) => !gap[i]);
    const deck = new Mesh(strip(solid, E, -E, 0, 0, 16), new MeshStandardMaterial({
      map: tex(`deck-map-${size}`), roughnessMap: tex(`deck-rough-${size}`), normalMap: tex(`deck-normal-${size}`),
      metalness: 0.7, roughness: 1, side: DoubleSide,
    }));
    deck.receiveShadow = true;
    world.add(deck, new Mesh(strip(solid, E, -E, -1.2, -1.2, 16), new MeshStandardMaterial({ color: 0x14151f, metalness: 0.7, roughness: 0.6, side: DoubleSide })));
    const wallMat = new MeshStandardMaterial({ color: 0x1b1d2b, metalness: 0.8, roughness: 0.4, side: DoubleSide });
    const edgeMat = new MeshBasicMaterial({ color: hot(0x45e0ff, 1.8) });
    const underMat = new MeshBasicMaterial({ color: hot(0xc062ff, 2) });
    const railMat = new MeshBasicMaterial({ color: hot(0x45e0ff, 0.7), transparent: true, opacity: 0.2, side: DoubleSide, blending: AdditiveBlending, depthWrite: false });
    const railTop = new MeshBasicMaterial({ color: hot(0x8ff0ff, 1.6), side: DoubleSide });
    const hazMat = new MeshStandardMaterial({ map: hazard, roughness: 0.6 });
    const R = hw + RAIL + 0.15;
    for (const s of [1, -1]) {
      const bit = s > 0 ? RAIL_L : RAIL_R;
      world.add(
        new Mesh(strip(solid, s * E, s * E, 0, -1.2, 8, true), wallMat),
        new Mesh(strip(solid, s * E, s * (E - 0.35), 0.03, 0.03, 8), edgeMat),
        new Mesh(strip(solid, s * E, s * E, -1.15, -1.25, 8, true), underMat),
      );
      const open = runs((i) => !gap[i] && !(t.rail[i] & bit));
      if (open.length) world.add(new Mesh(strip(open, s * (E - 0.45), s * (E - 1.35), 0.04, 0.04, 4), hazMat));
      const rail = runs((i) => !gap[i] && (t.rail[i] & bit) !== 0);
      if (rail.length) world.add(new Mesh(strip(rail, s * R, s * R, 0.15, 1.1, 4, true), railMat), new Mesh(strip(rail, s * R, s * R, 1.05, 1.15, 4, true), railTop));
    }
    // The landing edge across each gap glows pink, so the jump reads from afar.
    const lipMat = new MeshBasicMaterial({ color: hot(0xff5fd8, 1.5) });
    const lipGeo = new CylinderGeometry(0.08, 0.08, 2 * E, 12).rotateX(Math.PI / 2);
    for (const r of t.ramps) {
      const i = (r + RAMP_LEN + GAP + 1) % n;
      const bar = new Mesh(lipGeo, lipMat);
      bar.position.copy(P(i, 0, 0.08));
      bar.rotation.y = Math.atan2(t.ty[i], t.tx[i]);
      const g = glowSprite(0xff5fd8, 9, 0.35);
      g.position.copy(P(i, 0, 0.4));
      world.add(bar, g);
    }

    // Boost pads: a plasma ring standing over the pad.
    for (const p of t.pads) {
      const i = (p.i + 1) % n;
      const ring = new Group();
      const R2 = 2.6;
      ring.add(
        new Mesh(new TorusGeometry(R2, 0.3, 16, 64), new MeshBasicMaterial({ color: hot(0xff8a3d, 2.4) })),
        disc(R2, this.swirl(0xffd08a, 0xff5a2a, 4, 0.55)),
      );
      ring.position.copy(P(i, p.off, R2 + 0.2));
      ring.rotation.y = Math.atan2(t.ty[i], t.tx[i]) + Math.PI / 2;
      const g = glowSprite(0xff9a5a, 7, 0.4);
      g.position.copy(P(i, p.off, 0.3));
      world.add(ring, g);
    }

    // Asteroids drifting around the course.
    const ROCKS = 260;
    const rockMat = new MeshStandardMaterial({ color: 0x9a8f98, vertexColors: true, roughness: 0.9, metalness: 0.05 });
    const shapes = [3, 5, 8].map((seed) => new InstancedMesh(rockGeometry(seed), rockMat, ROCKS / 2));
    const rocks = (this.rocks = new Group());
    rocks.add(...shapes);
    this.drift = new Float32Array(ROCKS * 10);
    const ax = new Vector3();
    for (let k = 0; k < ROCKS; k++) {
      const i = Math.floor(rnd() * n);
      const p = P(i, (rnd() < 0.5 ? -1 : 1) * (hw + 40 + rnd() * 160), -50 + rnd() * 90);
      const sc = 1 + rnd() * rnd() * 9;
      ax.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
      this.drift.set([p.x, p.y, p.z, sc, ax.x, ax.y, ax.z, (0.15 + rnd() * 0.5) / Math.sqrt(sc), 0.6 + rnd() * 2.2, rnd() * 6.28], k * 10);
    }
    this.floatRocks(0);
    shapes.forEach((m, j) => { m.count = Math.floor((ROCKS - j + 2) / 3); });
    world.add(rocks);

    // Satellite arms: a pylon off the deck's edge and a beam that sweeps across the road.
    const armMat = new MeshStandardMaterial({ color: 0xc9cde0, metalness: 0.7, roughness: 0.3 });
    const darkMat = new MeshStandardMaterial({ color: 0x3a3f58, metalness: 0.8, roughness: 0.35 });
    const panelMat = new MeshStandardMaterial({ color: 0x1d3f8f, emissive: 0x0d2a66, metalness: 0.5, roughness: 0.3, side: DoubleSide });
    for (const a of t.arms) {
      const m = armAt(t, a, 0);
      const len = m.len;
      const root = new Group();
      const base = new Vector3(m.px, t.z[a.i], -m.py);
      root.position.copy(base);
      const pylon = new Mesh(new CylinderGeometry(0.5, 0.8, 4, 16), darkMat);
      pylon.position.y = -1;
      const pad = new Mesh(new CylinderGeometry(1.4, 1.4, 0.3, 24), darkMat);
      pad.position.y = 0.85;
      const arm = new Group();
      arm.position.y = 1.1;
      const beam = new Mesh(new CylinderGeometry(0.42, 0.42, len, 16).rotateZ(Math.PI / 2).translate(len / 2, 0, 0), armMat);
      beam.castShadow = true;
      const stripe = new Mesh(new CylinderGeometry(0.12, 0.12, len, 10).rotateZ(Math.PI / 2).translate(len / 2, -0.38, 0), new MeshBasicMaterial({ color: hot(0xff3d6e, 2.5) }));
      const panel = new Mesh(new PlaneGeometry(3.2, 1.6), panelMat);
      panel.position.set(len + 1.4, 0.6, 0);
      panel.rotation.x = -1.1;
      const tipBall = new Mesh(new SphereGeometry(0.3, 16, 10), new MeshBasicMaterial({ color: hot(0xff3d3d, 3) }));
      tipBall.position.set(len, 0.45, 0);
      const tip = glowSprite(0xff3d3d, 2.4);
      tip.position.copy(tipBall.position);
      arm.add(beam, stripe, panel, tipBall, tip);
      // The faint sector the beam sweeps over.
      const nx = -t.ty[a.i] * a.side;
      const ny = t.tx[a.i] * a.side;
      const inward = Math.atan2(-ny, -nx);
      const sweep = new Mesh(new RingGeometry(1, len, 48, 1, inward - 1.25, 2.5), new MeshBasicMaterial({ color: hot(0xff3d6e, 0.6), transparent: true, opacity: 0.14, blending: AdditiveBlending, side: DoubleSide, depthWrite: false }));
      sweep.rotation.x = -Math.PI / 2;
      sweep.position.y = 0.08;
      root.add(pylon, pad, arm, sweep, glowSprite(0x6fa8ff, 5, 0.25));
      this.group.add(root);
      this.arms.push({ root, arm, tip });
    }

    // Meteor spots: a red warning ring, a flaming rock that comes down on it and a shock disc.
    const markMat = () => new MeshBasicMaterial({ color: hot(0xff3b3b, 2.2), transparent: true, blending: AdditiveBlending, depthWrite: false, side: DoubleSide });
    const rockGeo = rockGeometry();
    const tailGeo = new ConeGeometry(1.2, 9, 20, 1, true);
    for (const m of t.meteors) {
      const spot = P(m.i, m.off, 0.07);
      const mark = new Mesh(new RingGeometry(METEOR_R * 0.82, METEOR_R, 64), markMat());
      const fill = new Mesh(new RingGeometry(0, METEOR_R * 0.82, 64), new MeshBasicMaterial({ color: 0xff3b3b, transparent: true, opacity: 0.14, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }));
      for (const x of [mark, fill]) {
        x.rotation.x = -Math.PI / 2;
        x.position.copy(spot);
      }
      const rk = new Mesh(rockGeo, new MeshStandardMaterial({ color: 0x4a3030, emissive: 0xff5a1a, emissiveIntensity: 0.6, roughness: 0.8, vertexColors: true }));
      rk.scale.setScalar(1.4);
      const tail = new Mesh(tailGeo, new MeshBasicMaterial({ color: hot(0xff7a2a, 1.6), transparent: true, opacity: 0.5, blending: AdditiveBlending, depthWrite: false }));
      const glow = glowSprite(0xffa04a, 5, 0.9);
      const shock = disc(1, this.swirl(0xffe0a0, 0xff5020, 0, 0.82));
      shock.rotation.x = -Math.PI / 2;
      shock.position.copy(spot).setY(spot.y + 0.1);
      const fwd = P(m.i + 1, m.off).sub(P(m.i, m.off)).normalize();
      const from = spot.clone().add(new Vector3(6, 26, 0)).addScaledVector(fwd, 6);
      tail.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), from.clone().sub(spot).normalize());
      this.group.add(mark, fill, rk, tail, glow, shock);
      this.meteors.push({ mark, fill, rock: rk, tail, glow, shock, spot, from, fired: -1, shockAt: -1e9 });
    }
  }

  /** Asteroids bob on slow swells and tumble about their own axes; big ones turn slower. */
  private floatRocks(s: number): void {
    const shapes = this.rocks!.children as InstancedMesh[], d = this.drift;
    for (let k = 0; k * 10 < d.length; k++) {
      const j = k * 10, ph = d[j + 9];
      ROCK_O.position.set(d[j] + Math.sin(s * 0.11 + ph) * 1.5, d[j + 1] + Math.sin(s * 0.35 + ph) * d[j + 8], d[j + 2] + Math.cos(s * 0.09 + ph) * 1.5);
      ROCK_AX.set(d[j + 4], d[j + 5], d[j + 6]);
      ROCK_O.quaternion.setFromAxisAngle(ROCK_AX, ph + s * d[j + 7]);
      ROCK_O.scale.setScalar(d[j + 3]);
      ROCK_O.updateMatrix();
      shapes[k % 3].setMatrixAt(Math.floor(k / 3), ROCK_O.matrix);
    }
    for (const m of shapes) m.instanceMatrix.needsUpdate = true;
  }

  /** Per frame: arms, meteors, the events' effects and the space effects on each kart. `r` is the followed run. */
  update(r: Run, tick: number, cars: Car[], cam: Camera, now: number): void {
    const t = this.track;
    if (!t) return;
    const s = now / 1000;
    const dt = Math.min(0.05, this.last ? (now - this.last) / 1000 : 0);
    this.last = now;
    this.sky.position.copy(cam.position);
    for (const m of this.swirls) m.uniforms.time.value = s;
    if (this.rocks) this.floatRocks(s);
    const fx = this.fx;

    t.arms.forEach((a, k) => {
      const m = armAt(t, a, tick);
      const v = this.arms[k];
      v.arm.rotation.y = Math.atan2(m.uy, m.ux);
      const b = 0.5 + 0.5 * Math.sin(s * 6 + k);
      v.tip.material.opacity = 0.3 + 0.7 * b * b;
    });

    t.meteors.forEach((m, k) => {
      const v = this.meteors[k];
      const left = (((m.phase - tick) % METEOR_EVERY) + METEOR_EVERY) % METEOR_EVERY;
      const warn = tick >= m.phase - 90 && left > 0 && left <= 90;
      v.mark.visible = v.fill.visible = warn;
      if (warn) {
        v.fill.scale.setScalar(0.15 + 0.85 * (1 - left / 90));
        v.mark.material.opacity = 0.65 + 0.35 * Math.sin(s * 12);
      }
      const falling = warn && left <= 45;
      v.rock.visible = v.tail.visible = v.glow.visible = falling;
      if (falling) {
        const u = 1 - left / 45;
        const p = v.from.clone().lerp(v.spot, u * u);
        v.rock.position.copy(p);
        v.rock.rotation.set(s * 2, 0, s * 1.3);
        v.glow.position.copy(p);
        v.tail.position.copy(p).addScaledVector(v.from.clone().sub(v.spot).normalize(), 4.5);
      }
      const struck = tick >= m.phase ? m.phase + Math.floor((tick - m.phase) / METEOR_EVERY) * METEOR_EVERY : -1;
      if (struck > v.fired && tick - struck < 20) {
        v.fired = struck;
        v.shockAt = now;
        const at = v.spot.clone().setY(v.spot.y + 0.6);
        for (let n = 0; n < 16; n++) fx.glowAt(at, n % 3 ? 0xff7a2a : 0xffd090, 1.6 + Math.random() * 1.4, 0.4 + Math.random() * 0.3, 8, 3, 0.5);
        fx.ring(v.spot, 0xffa040, 0.5, METEOR_R * 2.2, 0.5);
        fx.scatter(at, 14, [0x3a2a2a, 0xff5a1a, 0xffb070], 9, 0.25);
        for (let n = 0; n < 8; n++) fx.smokeAt(at, 0x6a5a66, 0.9, 0.9, 6, 0.4);
      }
      const sk = (now - v.shockAt) / 600;
      v.shock.visible = sk < 1;
      if (sk < 1) {
        v.shock.scale.setScalar(METEOR_R * 2.4 * ease(sk * 1.4));
        v.shock.material.uniforms.fade.value = 1 - sk;
      }
    });

    const poses = new Map(cars.map((c) => [c.run.slot, c.root.position]));
    const live = new Set<number>();
    for (const e of r.events) {
      const key = e[0] * 64 + e[2];
      const x = e[4] / 10;
      const y = e[5] / 10;
      if (e[1] === EV_HOLE && tick >= e[0] - HOLE_ARM && tick < e[0] + HOLE_LIFE) {
        live.add(key);
        const h = this.holes.get(key) ?? this.hole(key, x, y, poses.get(e[2])?.y);
        const grow = ease((tick - (e[0] - HOLE_ARM)) / HOLE_ARM);
        const fade = ease((e[0] + HOLE_LIFE - tick) / 40);
        h.root.scale.setScalar(Math.max(0.001, Math.min(grow, fade)));
        h.root.rotation.y = s * 0.6;
        this.specks(h, s);
        h.seen = now;
      } else if (e[1] === EV_WAVE && tick >= e[0] - WAVE_DELAY && tick < e[0] + 40) {
        live.add(key);
        const w = this.waves.get(key) ?? this.wave(key, x, y, poses.get(e[2])?.y);
        const u = (tick - e[0]) / 40;
        if (u < 0) {
          w.ring.visible = w.dome.visible = false;
          if (Math.random() < 0.3) fx.glowAt(w.root.position.clone().setY(w.root.position.y + 1), 0xbff0ff, 1.2, 0.3, 2, 0, 0.35);
        } else {
          if (w.seen < e[0]) {
            w.seen = e[0];
            fx.ring(w.root.position, 0xbff0ff, 0.5, 4, 0.3, false);
          }
          // The push lands at once in the sim, so the ring races out and then lingers.
          const k = 1 - (1 - Math.min(1, u * 4)) ** 3;
          w.ring.visible = w.dome.visible = true;
          w.ring.scale.setScalar(WAVE_R * k);
          w.dome.scale.set(WAVE_R * k, 2.6 * k, WAVE_R * k);
          w.ring.material.uniforms.fade.value = 1 - u;
          w.dome.material.uniforms.fade.value = 1 - u;
        }
      } else if (e[1] === EV_FREEZE && tick >= e[0] - FREEZE_FLY && tick < e[0] + 1) {
        live.add(key);
        const from = poses.get(e[2]);
        const to = poses.get(e[3]);
        let b = this.bolts.get(key);
        if (!b) {
          b = glowSprite(0xdff8ff, 2.2);
          this.group.add(b);
          this.bolts.set(key, b);
        }
        if (!from || !to) {
          b.visible = false;
          continue;
        }
        const u = Math.min(1, (tick - (e[0] - FREEZE_FLY)) / FREEZE_FLY);
        b.visible = true;
        b.position.copy(from).lerp(to, ease(u)).setY(from.y + (to.y - from.y) * u + 1.2 + Math.sin(u * Math.PI) * 1.5);
        fx.glowAt(b.position, u > 0.5 ? 0x9fe6ff : 0xffffff, 0.9, 0.35, 0.4, 0, 0.7);
      }
    }
    for (const [k, h] of this.holes) if (!live.has(k)) {
      this.group.remove(h.root);
      this.swirls.delete(h.disk.material);
      h.disk.material.dispose();
      this.holes.delete(k);
    }
    for (const [k, w] of this.waves) if (!live.has(k)) {
      this.group.remove(w.root);
      this.swirls.delete(w.ring.material);
      w.ring.material.dispose();
      this.waves.delete(k);
    }
    for (const [k, b] of this.bolts) if (!live.has(k)) {
      fx.ring(b.position, 0xbff4ff, 0.3, 3, 0.35, false);
      fx.scatter(b.position, 10, [0xe6fbff, 0x9fe6ff, 0xffffff], 5, 0.16);
      this.group.remove(b);
      this.bolts.delete(k);
    }

    for (const c of cars) this.car(c, now, dt);
    this.portals = this.portals.filter((p) => {
      const u = (now - p.at) / 900;
      if (u >= 1) {
        this.group.remove(p.root);
        this.swirls.delete(p.mat);
        p.mat.dispose();
        return false;
      }
      if (p.follow) {
        p.root.position.copy(p.follow.position).setY(p.follow.position.y + 1.1);
        p.root.rotation.y = p.follow.rotation.y + Math.PI / 2;
        p.root.scale.setScalar(Math.max(0.001, 1.5 * (1 - ease(u * 1.3))));
      } else p.root.scale.setScalar(Math.max(0.001, Math.min(ease(u * 5), 1 - ease((u - 0.6) / 0.4))));
      return true;
    });
  }

  /** Deck height near (x, y): the nearest point, weighing in the height of the kart that left the effect there. */
  private ground(x: number, y: number, ref?: number): number {
    const t = this.track!;
    let z = 0;
    let best = Infinity;
    for (let i = 0; i < t.n; i++) {
      const d = (t.x[i] - x) ** 2 + (t.y[i] - y) ** 2 + (ref === undefined ? 0 : 4 * (t.z[i] - ref) ** 2);
      if (d < best) [best, z] = [d, t.z[i]];
    }
    return z;
  }

  private hole(key: number, x: number, y: number, ref?: number): HoleView {
    const root = new Group();
    root.position.set(x, this.ground(x, y, ref) + 1.8, -y);
    const core = new Mesh(new SphereGeometry(1.5, 32, 16), new MeshBasicMaterial({ color: 0x000000 }));
    const disk = disc(6.5, swirl(0xfff0c0, 0x9a3cff, 6, 0.25));
    this.swirls.add(disk.material);
    disk.rotation.x = -Math.PI / 2 + 0.35;
    const rim = new Mesh(new TorusGeometry(1.6, 0.09, 10, 64), new MeshBasicMaterial({ color: hot(0xffd9a0, 3) }));
    rim.rotation.x = -Math.PI / 2 + 0.35;
    const shade = new Sprite(new SpriteMaterial({ map: soft(), color: 0x12002a, transparent: true, opacity: 0.8, depthWrite: false }));
    shade.scale.setScalar(9);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(SPECKS * 3), 3));
    const col = new Float32Array(SPECKS * 3);
    const c = new Color();
    for (let k = 0; k < SPECKS; k++) {
      c.set(k % 2 ? 0xffc0f0 : 0xb090ff).multiplyScalar(2);
      col.set([c.r, c.g, c.b], k * 3);
    }
    g.setAttribute('color', new BufferAttribute(col, 3));
    const specks = new Points(g, new PointsMaterial({ map: soft(), size: 0.45, vertexColors: true, transparent: true, blending: AdditiveBlending, depthWrite: false }));
    specks.frustumCulled = false;
    root.add(shade, disk, core, rim, specks);
    this.group.add(root);
    const h = { root, disk, specks, seen: 0 };
    this.holes.set(key, h);
    return h;
  }

  /** Specks spiralling into a hole: each starts far out and winds in, faster near the core. */
  private specks(h: HoleView, s: number): void {
    const pa = h.specks.geometry.attributes.position as BufferAttribute;
    for (let k = 0; k < SPECKS; k++) {
      const r0 = (k * 7.31) % 8;
      const rr = 1.8 + ((((r0 - s * 2.2) % 8) + 8) % 8);
      const a = k * 2.399 + s * (4 / rr);
      pa.setXYZ(k, Math.cos(a) * rr, (rr - 1.8) * 0.12 - 0.2, Math.sin(a) * rr);
    }
    pa.needsUpdate = true;
  }

  private wave(key: number, x: number, y: number, ref?: number): WaveView {
    const root = new Group();
    root.position.set(x, this.ground(x, y, ref) + 0.15, -y);
    const ring = disc(1, swirl(0x9fe0ff, 0x2a90d0, 0, 0.72));
    this.swirls.add(ring.material);
    ring.rotation.x = -Math.PI / 2;
    ring.renderOrder = 2;
    const dome = new Mesh(new SphereGeometry(1, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), new ShaderMaterial({
      transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
      uniforms: { fade: { value: 1 } },
      vertexShader: 'varying vec3 vN, vV; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vN = normalize(mat3(modelMatrix) * normal); vV = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: 'uniform float fade; varying vec3 vN, vV; void main(){ float f = pow(1. - abs(dot(vN, vV)), 3.) * fade; gl_FragColor = vec4(vec3(.4, .85, 1.) * f * .3, f * .3); }',
    }));
    root.add(ring, dome);
    this.group.add(root);
    const w = { root, ring, dome, seen: -1 };
    this.waves.set(key, w);
    return w;
  }

  private portal(at: Vector3, yaw: number, now: number, follow: Object3D | null = null): void {
    const root = new Group();
    const mat = this.swirl(0xffffff, 0x7a5cff, 8, 0.15);
    root.add(disc(2.2, mat), new Mesh(new TorusGeometry(2.2, 0.08, 10, 64), new MeshBasicMaterial({ color: hot(0xb8a4ff, 3) })), glowSprite(0x9f8aff, 7.5, 0.5));
    root.position.copy(at).setY(at.y + 1.3);
    root.rotation.y = yaw + Math.PI / 2;
    this.group.add(root);
    this.portals.push({ root, mat, at: now, follow });
  }

  /** One kart's space effects: warp portals, jet-hop flames, ice, the trail while it floats away, knocks. */
  private car(c: Car, now: number, dt: number): void {
    const q = c.run;
    const fx = this.fx;
    let f = this.cars.get(c.root);
    if (!f) {
      f = { warp: q.warpAt, jump: q.jumpAt, knock: q.knockAt, lost: q.lost > 0, frozen: q.frozen > 0, ice: null, flames: null, trail: 0 };
      this.cars.set(c.root, f);
    }
    const fresh = (at: number) => at >= 0 && at > q.tick - 8;
    const pos = c.root.position;
    if (q.warpAt !== f.warp) {
      f.warp = q.warpAt;
      if (fresh(q.warpAt)) {
        const t = this.track!;
        const yaw = Math.atan2(t.ty[q.seg], t.tx[q.seg]);
        const from = new Vector3(q.warpX, pos.y, -q.warpY);
        this.portal(from, yaw, now);
        this.portal(pos, yaw, now, c.root);
        for (let k = 0; k < 26; k++) {
          const p = from.clone().lerp(pos, k / 25);
          p.y += 0.6 + Math.random() * 1.4;
          p.x += (Math.random() - 0.5) * 2;
          p.z += (Math.random() - 0.5) * 2;
          fx.glowAt(p, k % 2 ? 0xffffff : 0xa48cff, 0.7, 0.35 + Math.random() * 0.25, 0.3, 0, 0.7);
        }
      }
    }
    if (q.jumpAt !== f.jump) {
      f.jump = q.jumpAt;
      if (q.hop && fresh(q.jumpAt)) {
        fx.ring(pos, 0x6fd6ff, 0.6, 5, 0.5);
        for (let k = 0; k < 8; k++) fx.glowAt(pos, 0xbff0ff, 1.2, 0.4, 4, 0, 0.6);
      }
    }
    const hopping = q.hop && q.flying;
    if (hopping && !f.flames) {
      const g = new Group();
      for (const side of [-0.6, 0.6]) {
        const flame = new Mesh(new ConeGeometry(0.32, 2.2, 20, 1, true), new MeshBasicMaterial({ color: hot(0x6fd6ff, 2.4), transparent: true, opacity: 0.75, blending: AdditiveBlending, depthWrite: false }));
        flame.rotation.x = Math.PI;
        flame.position.set(-0.4, -0.9, side);
        const glow = glowSprite(0x6fd6ff, 2.2, 0.8);
        glow.position.set(-0.4, -0.2, side);
        g.add(flame, glow);
      }
      c.root.add(g);
      f.flames = g;
    }
    if (f.flames) {
      f.flames.visible = hopping;
      if (hopping) f.flames.children.forEach((m, k) => m.scale.set(1, 0.85 + 0.2 * Math.sin(now / 25 + k * 2), 1));
    }
    if (q.knockAt !== f.knock) {
      f.knock = q.knockAt;
      if (fresh(q.knockAt)) {
        const at = pos.clone().setY(pos.y + 0.8);
        fx.scatter(at, 12, [0xff6fb0, 0x7ad7ff, 0xffffff], 6, 0.2);
        fx.ring(at, 0xff9fd0, 0.3, 3, 0.3, false);
      }
    }
    const frozen = q.frozen > 0;
    if (frozen && !f.ice) {
      f.ice = new Mesh(this.iceGeo, this.iceMat);
      f.ice.scale.set(1.5, 1, 1.2);
      this.group.add(f.ice);
      fx.ring(pos, 0xbff4ff, 0.4, 4, 0.4);
    }
    if (f.ice) {
      f.ice.position.copy(pos).setY(pos.y + 1);
      f.ice.rotation.y = c.root.rotation.y;
      if (!frozen) {
        fx.scatter(f.ice.position, 18, [0xe6fbff, 0x9fe6ff, 0xffffff], 7, 0.2);
        this.group.remove(f.ice);
        f.ice = null;
      } else if (Math.random() < 0.15) fx.glowAt(f.ice.position, 0xdff8ff, 0.5, 0.6, 3, 0.4, 0.6);
    }
    const lost = q.lost > 0;
    if (lost) {
      f.trail += dt;
      if (f.trail > 0.025) {
        f.trail = 0;
        fx.glowAt(pos.clone().setY(pos.y + 0.6), 0x7ad7ff, 0.45, 0.7, 0.2, 0, 0.35);
      }
    } else if (f.lost) {
      fx.ring(pos, 0x7ad7ff, 0.5, 4.5, 0.6);
      for (let k = 0; k < 14; k++) fx.glowAt(pos.clone().setY(pos.y + k * 0.25), 0xbff0ff, 1.1, 0.5, 1.2, 1.5, 0.6);
    }
    f.lost = lost;
  }
}
