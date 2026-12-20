import type { Material } from 'three';

/** Bends instanced foliage in the wind: `weight` is a GLSL expression, 0 where the plant is rooted. */
export function sway(mat: Material, time: { value: number }, amp: number, weight: string): Material {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.windTime = time;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float windTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
      vec3 windAt = instanceMatrix[3].xyz;
#else
      vec3 windAt = vec3(0.0);
#endif
      float windPh = windTime * 1.7 + windAt.x * 0.09 + windAt.z * 0.06;
      float windW = ${weight};
      float windGust = 0.6 + 0.4 * sin(windTime * 0.37 + windAt.x * 0.01);
      transformed.x += (sin(windPh) + 0.35 * sin(windPh * 2.3)) * ${amp.toFixed(3)} * windW * windGust;
      transformed.z += cos(windPh * 0.8) * ${(amp * 0.6).toFixed(3)} * windW * windGust;`);
  };
  mat.customProgramCacheKey = () => `sway${amp}${weight}`;
  return mat;
}
