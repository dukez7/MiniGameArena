import { Color, MeshDepthMaterial, MeshPhysicalMaterial } from 'three';

/** Shell fur for an InstancedMesh with `shells` identity instances: instance i is layer i / shells, pushed out along the normal. */
export function furMaterial(len: number, shells: number, sheen: number): MeshPhysicalMaterial {
  const m = new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.92, sheen: 1, sheenRoughness: 0.45, sheenColor: new Color(sheen) });
  m.userData.shells = { value: shells };
  m.onBeforeCompile = (s) => {
    s.uniforms.furLen = { value: len };
    s.uniforms.density = { value: 1 / 0.0042 };
    s.uniforms.shells = m.userData.shells;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float furLen, shells; varying vec3 vBase; varying float vLayer;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vLayer = float(gl_InstanceID) / shells;
        vBase = position;
        transformed += normal * furLen * vLayer;
        transformed.y -= furLen * 0.45 * vLayer * vLayer;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float density; varying vec3 vBase; varying float vLayer;
        float fh(vec3 c) { return fract(sin(dot(c, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        float strand = 1.0;
        if (vLayer > 0.0) {
          vec3 p = vBase * density;
          float best = 9.0, h = 0.0;
          for (int k = 0; k < 2; k++) {
            vec3 q = p + float(k) * 0.5;
            vec3 c = floor(q), f = fract(q) - 0.5;
            float d = length(f);
            if (d < best) { best = d; h = fh(c + float(k) * 17.0); }
          }
          float top = 0.45 + 0.55 * h;
          if (vLayer > top || best > 0.62 * (1.0 - vLayer / top) + 0.04) discard;
          strand = h;
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(0.0, 0.9, vLayer)) * (0.92 + 0.16 * strand);`);
  };
  return m;
}

let depth: MeshDepthMaterial | null = null;
/** Shadow pass for a fur coat: only layer 0 is drawn, the shells would add little but cost a full pass each. */
export function furDepth(): MeshDepthMaterial {
  if (depth) return depth;
  depth = new MeshDepthMaterial();
  depth.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  if (gl_InstanceID > 0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);');
  };
  return depth;
}
