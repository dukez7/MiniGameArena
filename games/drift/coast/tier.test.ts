import { expect, it } from 'vitest';
import { lower, pickTier, TIERS } from './tier.ts';

it('picks a tier from the device', () => {
  expect(pickTier({ coarse: true, cores: 4, mem: 8 })).toBe('low');
  expect(pickTier({ coarse: false, cores: 4 })).toBe('low');
  expect(pickTier({ coarse: true, cores: 8, mem: 4 })).toBe('low');
  expect(pickTier({ coarse: true, cores: 8, mem: 8 })).toBe('medium');
  expect(pickTier({ coarse: true, cores: 8 })).toBe('low');
  expect(pickTier({ coarse: false, cores: 8, mem: 8 })).toBe('high');
  expect(pickTier({ coarse: false, cores: 12 })).toBe('high');
});

it('steps down one tier at a time', () => {
  expect(lower('high')).toBe('medium');
  expect(lower('medium')).toBe('low');
  expect(lower('low')).toBe('low');
  expect(TIERS.low.tex).toBe(512);
  expect(TIERS.high.gtao).toBe(true);
});
