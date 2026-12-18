// Sunset Drift: round 1 is a one-lap race. Real arrow keys and Shift steer and drift the kart, the other racers show
// up as ghosts, Host and Bob finish, Host then watches, and idle Cat is out at the limit.
// Final: Bob stops driving after 3 s, so Host wins the race.
import assert from 'node:assert/strict';
import { gameFrame, log, playDrift, podium, shots, sleep, spectating, withTournament } from './arena.mjs';

const keysOf = (f) => f.evaluate(() => window.__drift.run.keys);

const rounds = [{ game: 'drift', limit: 75, goal: 1, map: 'space' }, { game: 'drift', limit: 75, goal: 1 }];
await withTournament(process.env.E2E_PORT ?? '3465', async ({ host, bob, cat }) => {
  await sleep(1500);
  await shots(bob, 'drift-countdown');
  assert.ok(await host.locator('#countdown .lights i').count() === 5, 'the countdown shows the start lights');
  assert.match(await host.textContent('#countdown .race-map'), /không gian/i, 'round 1 is on the space map the host picked');
  const [fh, fb] = [await gameFrame(host), await gameFrame(bob)];
  await fh.waitForFunction(() => window.__drift?.started, null, { timeout: 30000 });
  assert.equal(await fh.evaluate(() => window.__drift.run.goal), 1, 'the host set one lap');

  await host.keyboard.down('ArrowLeft');
  await sleep(150);
  assert.equal((await keysOf(fh)) & 1, 1, 'ArrowLeft steers left');
  await host.keyboard.down('Shift');
  await sleep(150);
  assert.equal((await keysOf(fh)) & 8, 8, 'Shift holds a drift');
  await host.keyboard.up('Shift');
  await host.keyboard.up('ArrowLeft');
  await sleep(150);
  assert.equal(await keysOf(fh), 0, 'letting go clears the keys');

  await Promise.all([playDrift(fh), playDrift(fb)]);
  await sleep(4000);
  const ghosts = await fh.evaluate(() => [...window.__drift.ghosts.values()].map((g) => [g.run.slot, g.run.tick]));
  log('ghosts on Host', ghosts);
  assert.ok(ghosts.some(([, tick]) => tick > 60), "Bob's kart moves on Host's page as a ghost");
  await shots(host, 'drift-play');

  const wf = await spectating(host, 70000);
  log('watch loading shown', await host.evaluate(() => !document.getElementById('watchLoad').hidden));
  await host.waitForSelector('#watchLoad', { state: 'hidden', timeout: 15000 });
  await shots(host, 'drift-watch');
  assert.ok(await wf.evaluate(() => location.hash === '#watch'), 'the watch frame loads with #watch');
  const t1 = await wf.evaluate(() => window.__drift.run.tick);
  await sleep(1200);
  assert.ok((await wf.evaluate(() => window.__drift.run.tick)) > t1, 'the watched kart moves');
  assert.ok(await wf.evaluate(() => {
    const n = window.__drift.run.keys;
    window.__drift.press(1);
    return window.__drift.run.keys === n;
  }), 'presses in a watch frame do nothing');
  log('events on Host', await wf.evaluate(() => window.__drift.run.events.length));

  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 90000 });
  log('round 1:', (await host.textContent('#rankList')).replace(/\s+/g, ' '));
  await cat.waitForFunction(() => document.getElementById('arena').classList.contains('spectate') && !document.getElementById('countdown').hidden, null, { timeout: 30000 });
  await shots(cat, 'drift-watch-countdown');

  const [gh, gb] = [await gameFrame(host), await gameFrame(bob)];
  await gh.waitForFunction(() => window.__drift?.started, null, { timeout: 30000 });
  await Promise.all([playDrift(gh), playDrift(gb, 3000)]);
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 110000 });
  const top = await podium(host);
  log('podium', top);
  assert.equal(top.length, 2);
  assert.match(top[0], /Host/);
  await shots(host, 'drift-final');
}, rounds);
console.log('e2e drift: PASS');
