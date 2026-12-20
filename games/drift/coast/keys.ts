// Coast texture keys and URLs; no imports, so the arena page can prefetch them.
export type TexSize = 1024 | 512;

/** Every PNG the coast needs at a texture size: the asphalt set comes in that size, the rest in one size. */
export const texKeys = (size: TexSize): string[] =>
  [`asphalt-map-${size}`, `asphalt-rough-${size}`, `asphalt-normal-${size}`, 'grain', 'terrain-normal', 'kerb', 'foam', 'leaf'];

export const texUrl = (key: string): string => `/drift/tex/${key}.png`;
