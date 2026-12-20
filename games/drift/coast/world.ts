import { BoxGeometry, DoubleSide, InstancedMesh, Mesh, MeshStandardMaterial, Object3D, Vector2 } from 'three';
import { VERGE } from '../core/track.ts';
import type { Track } from '../core/track.ts';
import type { TexSize } from './keys.ts';
import { tex } from './load.ts';
import { profileStrip } from './strip.ts';

/** Rail line from the centre, past the road: the sim walls the kart's centre at VERGE, so half a kart further out. */
export const RAIL_AT = VERGE + 0.9;

/** W-beam cross-section [outward offset, height]: two humps facing the road, a flat back. */
const BEAM: [number, number][] = [[0, 0.48], [-0.05, 0.56], [0.02, 0.62], [0.02, 0.68], [-0.05, 0.74], [0, 0.82], [0.06, 0.82], [0.06, 0.48]];

/** Crowned asphalt, raised kerbs and W-beam rails on posts, both sides of the loop. */
export function coastRoad(t: Track, size: TexSize): Object3D[] {
  const hw = t.hw, out: Object3D[] = [];
  const crown: [number, number, number][] = Array.from({ length: 9 }, (_, i) => {
    const u = i / 8, d = (u * 2 - 1) * hw;
    return [-d, 0.02 + 0.06 * (1 - (d / hw) ** 2), u];
  });
  const road = new Mesh(profileStrip(t, crown, 12), new MeshStandardMaterial({
    map: tex(`asphalt-map-${size}`), roughnessMap: tex(`asphalt-rough-${size}`), normalMap: tex(`asphalt-normal-${size}`),
    normalScale: new Vector2(0.6, 0.6), roughness: 1, metalness: 0,
  }));
  road.receiveShadow = true;
  out.push(road);

  const kerbMat = new MeshStandardMaterial({ map: tex('kerb'), roughness: 0.55 });
  const steel = new MeshStandardMaterial({ color: 0xc7cad0, metalness: 0.9, roughness: 0.32, side: DoubleSide });
  for (const s of [1, -1]) {
    const prof = ([[hw - 0.05, 0.02, 0], [hw + 0.15, 0.1, 0.3], [hw + 0.95, 0.1, 0.7], [hw + 1.1, -0.06, 1]] as const).map(([d, y, u]) => [s * d, y, u] as [number, number, number]);
    // Profiles run from +d to -d so the faces wind upwards.
    const kerb = new Mesh(profileStrip(t, s > 0 ? prof.reverse() : prof, 3), kerbMat);
    kerb.receiveShadow = true;
    const off = hw + RAIL_AT;
    const rail = new Mesh(profileStrip(t, BEAM.map(([dx, y], i) => [s * (off + dx), y, i / (BEAM.length - 1)] as [number, number, number]), 4), steel);
    rail.castShadow = rail.receiveShadow = true;
    out.push(kerb, rail);
  }

  const o = new Object3D(), posts: Object3D[] = [];
  for (const s of [1, -1]) for (let i = 0; i < t.n; i += 2) {
    const off = s * (hw + RAIL_AT + 0.15);
    o.position.set(t.x[i] - t.ty[i] * off, t.z[i], -(t.y[i] + t.tx[i] * off));
    o.rotation.y = Math.atan2(t.ty[i], t.tx[i]);
    posts.push(o.clone());
  }
  const post = new InstancedMesh(new BoxGeometry(0.16, 3.95, 0.12).translate(0, -1.03, 0), new MeshStandardMaterial({ color: 0x8e929a, metalness: 0.7, roughness: 0.4 }), posts.length);
  posts.forEach((p, i) => { p.updateMatrix(); post.setMatrixAt(i, p.matrix); });
  post.castShadow = true;
  out.push(post);
  return out;
}
