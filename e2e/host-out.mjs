// The host idles in round 1 and is eliminated: the tournament must go on, the host must watch the next round
// start, and still be able to start a new tournament from the final.
import assert from 'node:assert/strict';
import { gameFrame, log, podium, solveLiquid, solveNut, withTournament } from './arena.mjs';

await withTournament(process.env.E2E_PORT ?? '3459', async ({ host, bob, cat }) => {
  const [fb, fc] = [await gameFrame(bob), await gameFrame(cat)];
  await gameFrame(host);
  log('round 1 moves', await Promise.all([solveLiquid(fb), solveLiquid(fc, 1500)]));
  await host.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 70000 });

  await host.waitForSelector('#countdown:not([hidden])', { timeout: 15000 });
  assert.match(await host.textContent('#countdown'), /Màn 2/);
  assert.equal(await host.$('iframe.game-frame'), null, 'eliminated host still has a game frame');
  const [fb2, fc2] = [await gameFrame(bob), await gameFrame(cat)];
  await host.waitForFunction(() => document.querySelector('#rankingTitle')?.textContent.includes('màn 2'), null, { timeout: 10000 });
  log('round 2 moves', await Promise.all([solveNut(fc2), solveNut(fb2, 1500)]));
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 20000 });
  assert.deepEqual(await podium(host), ['Cat', 'Bob']); // top 2 on the podium

  await host.click('#btnReset');
  await host.waitForSelector('#lobby:not([hidden])');
  await bob.waitForSelector('#lobby:not([hidden])');
});
console.log('e2e host eliminated: PASS');
