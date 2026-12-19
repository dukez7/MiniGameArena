// Imported by the arena page for prefetching: keep this file free of other imports.
const ALL = ['bear', 'bunny', 'frog', 'pig', 'penguin', 'cat', 'panda', 'fox'];
const NOSED = ['bear', 'bunny', 'cat', 'panda', 'fox'];

/** Every baked mesh. */
export function meshKeys(): string[] {
  const k: string[] = [];
  for (const s of ALL) k.push(`${s}-head`, `${s}-body`, `${s}-head-lo`, `${s}-body-lo`);
  for (const s of NOSED) k.push(`${s}-nose`);
  k.push('penguin-beak', 'hull', 'hull-lo');
  return k;
}

const parts = (s: string, lo: string) => [`${s}-head${lo}`, `${s}-body${lo}`, ...(NOSED.includes(s) ? [`${s}-nose`] : []), ...(s === 'penguin' ? ['penguin-beak'] : [])];

/** Meshes for a race seen from `slots[0]` (detailed); every other slot is drawn light. */
export function keysFor(slots: number[]): string[] {
  const k = new Set<string>();
  slots.forEach((slot, i) => {
    const lo = i ? '-lo' : '';
    for (const x of [...parts(ALL[slot % ALL.length], lo), `hull${lo}`]) k.add(x);
  });
  return [...k];
}

/** Before the round the slots are not known yet: every light mesh plus the detailed hull. */
export const lobbyKeys = (): string[] => [...new Set([...ALL.flatMap((s) => parts(s, '-lo')), 'hull', 'hull-lo'])];

export const meshUrl = (key: string): string => `/drift/meshes/${key}.bin`;
