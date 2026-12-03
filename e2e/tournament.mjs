// Full tournament: Cat idles in round 1 and is eliminated; Bob wins round 2; everyone sees the same podium.
import assert from 'node:assert/strict';
import { gameFrame, log, podium, solveLiquid, solveNut, withTournament } from './arena.mjs';

await withTournament(process.env.E2E_PORT ?? '3458', async ({ host, bob, cat }) => {
  const [fh, fb] = [await gameFrame(host), await gameFrame(bob)];
  await gameFrame(cat);
  log('round 1 moves', await Promise.all([solveLiquid(fh), solveLiquid(fb, 1500)]));
  await host.waitForSelector('#ranking:not([hidden]) .rank-list li', { timeout: 10000 });
  await host.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bị loại'), null, { timeout: 70000 });
  assert.match(await cat.textContent('#banner'), /Bạn đã bị loại/);

  const [fh2, fb2] = [await gameFrame(host), await gameFrame(bob)];
  assert.equal(await cat.$('iframe.game-frame'), null, 'eliminated player still has a game frame');
  log('round 2 moves', await Promise.all([solveNut(fb2), solveNut(fh2, 1500)]));
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 20000 });
  assert.deepEqual(await podium(host), ['Bob', 'Host', 'Cat']);
  assert.deepEqual(await podium(cat), ['Bob', 'Host', 'Cat']);
});
console.log('e2e tournament: PASS');
