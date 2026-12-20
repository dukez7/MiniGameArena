import { LinearSRGBColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader, type Texture } from 'three';
import { texUrl } from './keys.ts';

const texs = new Map<string, Texture>();
const pending = new Map<string, Promise<void>>();
const loader = new TextureLoader();
/** Colour textures; the rest (roughness, normals, grain, foam alpha) are data. */
const COLOUR = /^(asphalt-map|kerb|leaf)/;

/** Loads each key once; a failed key is tried again on the next call. */
export function loadTex(keys: string[]): Promise<void> {
  return Promise.all(keys.map((k) => {
    let p = pending.get(k);
    if (!p) {
      p = loader.loadAsync(texUrl(k)).then((t) => {
        t.wrapS = t.wrapT = RepeatWrapping;
        t.anisotropy = 8;
        t.colorSpace = COLOUR.test(k) ? SRGBColorSpace : LinearSRGBColorSpace;
        texs.set(k, t);
      });
      p.catch(() => pending.delete(k));
      pending.set(k, p);
    }
    return p;
  })).then(() => undefined);
}

export const texReady = (keys: string[]): boolean => keys.every((k) => texs.has(k));

export function tex(key: string): Texture {
  const t = texs.get(key);
  if (!t) throw new Error(`texture ${key} not loaded`);
  return t;
}
