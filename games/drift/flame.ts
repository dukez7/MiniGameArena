// Nitro flame out of the exhaust: a soft cone, white-blue core into orange, flickering noise rushing out of the pipe.
import { AdditiveBlending, CylinderGeometry, DoubleSide, ShaderMaterial } from 'three';

/** Unit cone from the pipe's mouth backwards, tilted up like the exhaust tubes; scale x = length, y/z = radius. */
export const FLAME_GEO = new CylinderGeometry(1, 0.02, 1, 18, 6, true).translate(0, -0.5, 0).rotateZ(-Math.PI / 2 - 0.15);
export const FLAME_TIME = { value: 0 };

export function flameMaterial(core: boolean): ShaderMaterial {
  const [shape, col, gain] = core
    ? ['1.0', 'mix(vec3(0.55, 0.75, 1.0), vec3(1.0, 0.98, 0.9), body)', '1.6']
    : ['1.6', 'mix(vec3(1.0, 0.25, 0.04), vec3(1.0, 0.72, 0.3), body)', '1.9'];
  return new ShaderMaterial({
    uniforms: { time: FLAME_TIME, k: { value: 0 }, seed: { value: Math.random() * 10 } },
    transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
    vertexShader: `
      varying vec2 vUv; varying float vFace;
      void main() {
        vUv = uv;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vFace = abs(dot(normalize(normalMatrix * normal), normalize(-mv.xyz)));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float time, k, seed; varying vec2 vUv; varying float vFace;
      float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        float along = 1.0 - vUv.y;
        float n = n2(vec2(vUv.x * 7.0 + seed, along * 5.0 - time * 16.0)) * 0.6 + n2(vec2(vUv.x * 15.0, along * 11.0 - time * 27.0)) * 0.4;
        float body = pow(1.0 - along, 1.6) * smoothstep(0.0, 0.08, along);
        float a = body * mix(0.45, 1.0, pow(vFace, ${shape})) * (0.55 + 0.75 * n) * k;
        gl_FragColor = vec4(${col} * a * ${gain}, a);
      }`,
  });
}
