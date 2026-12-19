import type { Run } from './core/sim.ts';

export type Expr = 'race' | 'bump' | 'item' | 'hit' | 'finish';

/** What the previous frame saw, so a face can react to changes in the run. */
export interface FaceMem { item: number; usedAt: number; crates: number; barrels: number; bumpAt: number }

export const newFaceMem = (): FaceMem => ({ item: 0, usedAt: -1, crates: -1, barrels: 0, bumpAt: -1 });

const since = (r: Run, t: number, n: number) => t >= 0 && r.tick >= t && r.tick - t <= n;

export function exprFor(r: Run, m: FaceMem): Expr {
  const crates = r.cratesGone.reduce((n, g) => n + (g ? 1 : 0), 0);
  const barrels = r.barrelHit.reduce((s, t) => s + t, 0);
  // crates = -1: first look, which only learns the counts so a face built mid-race does not wince at old hits.
  if (m.crates < 0) m.crates = crates, m.barrels = barrels;
  if (crates > m.crates || barrels !== m.barrels) m.bumpAt = r.tick;
  if (m.item !== 0 && r.item === 0) m.usedAt = r.tick;
  m.crates = crates; m.barrels = barrels; m.item = r.item;

  if (r.doneAt >= 0) return 'finish';
  if (since(r, r.wallAt, 40) || since(r, m.bumpAt, 40)) return 'bump';
  if (r.stun > 0 || r.frozen > 0 || r.lost > 0 || since(r, r.knockAt, 45)) return 'hit';
  if (since(r, m.usedAt, 50)) return 'item';
  return 'race';
}
