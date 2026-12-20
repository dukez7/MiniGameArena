// Drift map texture keys and URLs; no imports, so the arena page can prefetch them.
export type TexSize = 1024 | 512;

/** Every PNG a map needs at a texture size: the road or deck set comes in that size, the rest in one size. */
export const texKeys = (size: TexSize, space = false): string[] => space
  ? [`deck-map-${size}`, `deck-rough-${size}`, `deck-normal-${size}`]
  : [`asphalt-map-${size}`, `asphalt-rough-${size}`, `asphalt-normal-${size}`, 'grain', 'terrain-normal', 'kerb', 'leaf'];

export const texUrl = (key: string): string => `/drift/tex/${key}.png`;
