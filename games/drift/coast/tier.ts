import type { TexSize } from './keys.ts';

export type Tier = 'low' | 'medium' | 'high';

export const TIERS: Record<Tier, { tex: TexSize; grass: number; shadow: number; gtao: boolean }> = {
  low: { tex: 512, grass: 6000, shadow: 1024, gtao: false },
  medium: { tex: 1024, grass: 14000, shadow: 2048, gtao: false },
  high: { tex: 1024, grass: 30000, shadow: 2048, gtao: true },
};

/** From the device: phones only reach medium when they report 8+ cores and 6+ GB. */
export function pickTier(o: { coarse: boolean; cores: number; mem?: number }): Tier {
  if (o.cores <= 4 || (o.mem !== undefined && o.mem <= 4)) return 'low';
  if (!o.coarse) return 'high';
  return o.cores >= 8 && (o.mem ?? 0) >= 6 ? 'medium' : 'low';
}

export const lower = (t: Tier): Tier => (t === 'high' ? 'medium' : 'low');

export const deviceTier = (): Tier => pickTier({
  coarse: matchMedia('(pointer: coarse)').matches,
  cores: navigator.hardwareConcurrency || 4,
  mem: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
});
