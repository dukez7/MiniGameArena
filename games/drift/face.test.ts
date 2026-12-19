import { beforeEach, describe, expect, it } from 'vitest';
import { createRun, type Run } from './core/sim.ts';
import { exprFor, newFaceMem, type FaceMem } from './face.ts';

describe('exprFor', () => {
  let r: Run, m: FaceMem;
  const f = () => exprFor(r, m);
  beforeEach(() => { r = createRun('hard', 4, 1); m = newFaceMem(); f(); });

  it('races by default', () => { r.tick = 200; expect(f()).toBe('race'); });

  it('winces at a wall for 40 ticks', () => {
    r.tick = 100; r.wallAt = 90; expect(f()).toBe('bump');
    r.tick = 131; expect(f()).toBe('race');
  });

  it('a crate is a bump even though it spins the kart', () => {
    r.tick = 300; r.cratesGone[0] = true; r.stun = 30; r.hitAt = 300;
    expect(f()).toBe('bump');
    r.tick = 320; r.stun = 10; expect(f()).toBe('bump');
  });

  it('a barrel is a bump', () => {
    r.tick = 300; r.barrelHit[0] = 300; r.stun = 15; r.knockAt = 300;
    expect(f()).toBe('bump');
  });

  it('a missile spin-out is a hit', () => {
    r.tick = 300; r.stun = 30; r.hitAt = 300;
    expect(f()).toBe('hit');
  });

  it('frozen and floating away are hits', () => {
    r.tick = 300; r.frozen = 10; expect(f()).toBe('hit');
    r.frozen = 0; r.lost = 20; expect(f()).toBe('hit');
    r.lost = 0; expect(f()).toBe('race');
  });

  it('grins for 50 ticks after using an item', () => {
    r.tick = 10; r.item = 3; expect(f()).toBe('race');
    r.tick = 11; r.item = 0; expect(f()).toBe('item');
    r.tick = 61; expect(f()).toBe('item');
    r.tick = 62; expect(f()).toBe('race');
  });

  it('finish beats everything and stays', () => {
    r.tick = 500; r.doneAt = 500; r.wallAt = 500; r.stun = 30;
    expect(f()).toBe('finish');
    r.tick = 900; expect(f()).toBe('finish');
  });
});
