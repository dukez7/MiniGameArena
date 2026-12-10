// Neon Bumpers: everyone on one floor. Round 1: two autopilots and an idle player; one is eliminated and then watches
// round 2 live. The final ends when one blob is left (or at the limit) and has a podium.
import assert from 'node:assert/strict';
import { gameFrame, log, playSumo, podium, sleep, withTournament } from './arena.mjs';

const shots = process.env.SHOT_DIR;
const shot = async (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png` });
const rounds = [{ game: 'sumo', limit: 45 }, { game: 'sumo', limit: 45 }];
await withTournament(process.env.E2E_PORT ?? '3464', async ({ host, bob, cat }) => {
  const [fh, fb, fc] = [await gameFrame(host), await gameFrame(bob), await gameFrame(cat)];
  assert.match(await host.textContent('#countdown'), /WASD/, 'the countdown shows the controls');
  await Promise.all([playSumo(fh), playSumo(fb)]);
  await fc.waitForFunction(() => window.__sumo.started);
  await fh.waitForFunction(() => window.__sumo.snaps().length > 5, null, { timeout: 15000 });
  assert.equal(await fh.evaluate(() => window.__sumo.snaps().at(-1).b.length), 12, 'three blobs on the floor');
  await sleep(3000);
  await shot(host, 'r1-host');
  await shot(bob, 'r1-bob');
  // Cat never moves: the floor shrinks under it or someone bumps it off; it then watches with no dash button.
  await fc.waitForFunction(() => document.getElementById('btnDash').hidden && !document.getElementById('watch').hidden, null, { timeout: 60000, polling: 250 });
  await shot(cat, 'r1-cat-fell');
  await host.waitForFunction(() => document.querySelector('#banner')?.textContent.length, null, { timeout: 60000 });
  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 60000 });
  log('round 1:', (await host.textContent('#rankList')).replace(/\s+/g, ' '));

  // Round 2 (final): Cat is out but sees the match live, in watch mode.
  const fc2 = await gameFrame(cat);
  await fc2.waitForFunction(() => window.__sumo?.started, null, { timeout: 30000 });
  assert.equal(await fc2.evaluate(() => window.__sumo.me), -1, 'an eliminated player only watches');
  assert.ok(await fc2.isVisible('#watch'));
  assert.ok(await fc2.isHidden('#btnDash'));
  const [fh2, fb2] = [await gameFrame(host), await gameFrame(bob)];
  await Promise.all([playSumo(fh2), playSumo(fb2)]);
  await sleep(4000);
  await shot(cat, 'r2-cat-watch');
  await shot(bob, 'r2-bob');
  if (shots) {
    // The crown and confetti play on the stage before the final card.
    const one = () => { const s = window.__sumo.snaps().at(-1); return s && s.b.filter((_, i) => i % 4 === 3).filter((f) => !(f & 1)).length <= 1; };
    if (await fc2.waitForFunction(one, null, { timeout: 60000 }).catch(() => null)) {
      await sleep(1600);
      await shot(cat, 'r2-crown');
      await shot(bob, 'r2-crown-bob');
    }
  }
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 70000 });
  const top = await podium(host);
  assert.equal(top.length, 2, 'top 2 on the podium');
  log('podium:', top.join(', '));
}, rounds);
console.log('e2e sumo: PASS');
