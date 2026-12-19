// Imported by the arena page for prefetching: keep this file free of other imports.
const ALL = ['bear', 'bunny', 'frog', 'pig', 'penguin', 'cat', 'panda', 'fox'];
const NOSED = ['bear', 'bunny', 'cat', 'panda', 'fox'];

export function meshKeys(): string[] {
  const k: string[] = [];
  for (const s of ALL) k.push(`${s}-head`, `${s}-body`, `${s}-head-lo`, `${s}-body-lo`);
  for (const s of NOSED) k.push(`${s}-nose`);
  k.push('penguin-beak', 'hull', 'hull-lo');
  return k;
}

export const meshUrl = (key: string): string => `/drift/meshes/${key}.bin`;
