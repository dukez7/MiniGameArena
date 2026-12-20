import { BufferGeometry, DoubleSide, Float32BufferAttribute, MeshBasicMaterial } from 'three';

/** Shallows band: ground from 1.6 below the water to 0.5 above it. */
const DEEP = 1.6, DRY = 0.5;

/**
 * A flat sheet 3 cm over the water on the terrain cells that cross the shallows, with `depth` = water − ground per
 * vertex. `pos` is the terrain grid ((GX+1)·(GY+1) vertices, x, height, z).
 */
export function shoreGeometry(pos: Float32Array, GX: number, GY: number, water: number): BufferGeometry {
  const out: number[] = [], depth: number[] = [], idx: number[] = [];
  const at = new Map<number, number>();
  const vert = (k: number) => {
    let v = at.get(k);
    if (v === undefined) {
      v = out.length / 3;
      at.set(k, v);
      out.push(pos[k * 3], water + 0.03, pos[k * 3 + 2]);
      depth.push(water - pos[k * 3 + 1]);
    }
    return v;
  };
  for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
    const a = j * (GX + 1) + i, cell = [a, a + 1, a + GX + 1, a + GX + 2];
    const hs = cell.map((k) => water - pos[k * 3 + 1]);
    if (Math.max(...hs) < -DRY || Math.min(...hs) > DEEP) continue;
    const [p, q, r, s] = cell.map(vert);
    idx.push(p, q, r, q, s, r);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(out, 3));
  g.setAttribute('depth', new Float32BufferAttribute(depth, 1));
  g.setIndex(idx);
  return g;
}

/** Foam that washes up and back over the shallows and keeps a thin line where water meets sand; soft shader noise. */
export function foamMaterial(time: { value: number }): MeshBasicMaterial {
  const m = new MeshBasicMaterial({ color: 0xfff8ee, transparent: true, depthWrite: false, side: DoubleSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.time = time;
    s.vertexShader = `attribute float depth;\nvarying float vDepth;\nvarying vec2 vFoamUv;\n${s.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDepth = depth;\nvFoamUv = position.xz;');
    s.fragmentShader = `uniform float time;\nvarying float vDepth;\nvarying vec2 vFoamUv;
      float fh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float fn(vec2 p) {
        vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
        return mix(mix(fh(i), fh(i + vec2(1, 0)), u.x), mix(fh(i + vec2(0, 1)), fh(i + vec2(1, 1)), u.x), u.y);
      }
      ${s.fragmentShader}`
      .replace('#include <alphamap_fragment>', `
        vec2 q = vFoamUv * 0.35 + vec2(time * 0.04, -time * 0.03);
        float f = fn(q) * 0.55 + fn(q * 2.3 + 7.1) * 0.3 + fn(q * 5.1 - 3.7) * 0.15;
        float wash = 0.25 + 0.3 * sin(time * 0.7);
        float band = smoothstep(wash - 0.5, wash, vDepth) * (1.0 - smoothstep(wash, wash + 0.9, vDepth));
        float line = 1.0 - smoothstep(0.0, 0.2, abs(vDepth - 0.04));
        float lace = smoothstep(0.42, 0.7, f);
        diffuseColor.a *= clamp(band * lace * 0.9 + line * (0.3 + 0.4 * f), 0.0, 0.8) * smoothstep(-0.5, 0.0, vDepth);`);
  };
  return m;
}
