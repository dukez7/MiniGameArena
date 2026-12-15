// Sky Tower: round 1 races to the height goal. Real Space and dock taps place a slab, a miss shows the rebuild
// button and a real click rebuilds; Host and Bob reach the goal, Host then watches, and idle Cat is out at the limit.
// Final (no host goal): one life. Bob stops playing and his slab falls off, Host is the last builder standing.
import assert from 'node:assert/strict';
import { gameFrame, log, playTower, podium, shots, sleep, spectating, withTournament } from './arena.mjs';

const towerOf = (f) => f.evaluate(() => {
  const r = window.__tower.run;
  return { layers: r.layers.length, dead: r.dead, tries: r.tries, tick: r.tick };
});
/** Waits until the sliding slab is at least (`far`) or at most (`!far`) `dist` units from the tower's centre. */
const slabAt = (f, dist, far = false) =>
  f.waitForFunction(([d, far]) => {
    const r = window.__tower.run;
    return !r.dead && (far ? Math.abs(r.off) >= d : Math.abs(r.off) <= d);
  }, [dist, far], { timeout: 15000, polling: 16 });

const rounds = [{ game: 'tower', limit: 60, diff: 'medium' }, { game: 'tower', limit: 90, diff: 'medium' }];
await withTournament(process.env.E2E_PORT ?? '3464', async ({ host, bob, cat }) => {
  await sleep(1500);
  await shots(bob, 'tower-countdown');
  const [fh, fb] = [await gameFrame(host), await gameFrame(bob)];
  await fh.waitForFunction(() => window.__tower?.started, null, { timeout: 20000 });
  assert.equal(await fh.evaluate(() => window.__tower.run.goal > 0), true, 'round 1 has a height goal');

  await slabAt(fh, 350);
  await host.keyboard.press('Space');
  assert.equal((await towerOf(fh)).layers, 2, 'Space should place a slab');

  // Bob at 390×844: a tap while the slab is far out misses, the rebuild button comes up and rebuilds.
  await fb.waitForFunction(() => window.__tower?.started);
  await slabAt(fb, 1200, true);
  await fb.click('#btnDrop');
  assert.equal((await towerOf(fb)).dead, true, 'a drop far off the tower is a miss');
  await fb.waitForSelector('#missed:not([hidden])');
  await shots(bob, 'tower-missed');
  await fb.click('#btnRestart:not([disabled])');
  const rebuilt = await towerOf(fb);
  assert.deepEqual([rebuilt.dead, rebuilt.tries, rebuilt.layers], [false, 1, 1], 'the rebuild button starts a new tower');
  await slabAt(fb, 350);
  await fb.click('#btnDrop');
  assert.equal((await towerOf(fb)).layers, 2, 'the dock button should place a slab');

  await Promise.all([playTower(fh), playTower(fb)]);
  await sleep(4000);
  await shots(host, 'tower-play');
  const wf = await spectating(host, 40000);
  assert.ok(await wf.evaluate(() => location.hash === '#watch'), 'the watch frame loads with #watch');
  assert.ok(await wf.evaluate(() => document.querySelector('footer.dock').hidden), 'no controls while watching');
  const t1 = (await towerOf(wf)).tick;
  await sleep(1200);
  assert.ok((await towerOf(wf)).tick > t1, 'the watched run should move');
  assert.ok(await wf.evaluate(() => {
    const n = window.__tower.run.layers.length;
    window.__tower.press(0);
    return window.__tower.run.layers.length === n;
  }), 'presses in a watch frame do nothing');

  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 70000 });
  log('round 1:', (await host.textContent('#rankList')).replace(/\s+/g, ' '));

  // Final: one life. Bob plays a few seconds, then his idle slab falls off.
  const [gh, gb] = [await gameFrame(host), await gameFrame(bob)];
  await gh.waitForFunction(() => window.__tower?.started, null, { timeout: 30000 });
  assert.equal(await gh.evaluate(() => window.__tower.run.goal), 0, 'the final is one life');
  await Promise.all([playTower(gh), playTower(gb, 4000)]);
  const cw = await spectating(cat, 30000);
  assert.ok((await towerOf(cw)).tick >= 0, 'Cat watches the final');
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 60000 });
  const top = await podium(host);
  log('podium', top);
  assert.equal(top.length, 2);
  assert.match(top[0], /Host/);
  await shots(host, 'tower-final');
}, rounds);
console.log('e2e tower: PASS');
