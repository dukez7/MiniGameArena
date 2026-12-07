// Full tournament: Cat idles in round 1 and is eliminated; Bob wins round 2; everyone sees the same podium.
import assert from 'node:assert/strict';
import { gameFrame, log, podium, solveLiquid, solveNut, withTournament } from './arena.mjs';

await withTournament(process.env.E2E_PORT ?? '3458', async ({ host, bob, cat }) => {
  const [fh, fb] = [await gameFrame(host), await gameFrame(bob)];
  await gameFrame(cat);
  log('round 1 moves', await Promise.all([solveLiquid(fh), solveLiquid(fb, 1500)]));
  await host.waitForSelector('#ranking:not([hidden]) .rank-list li', { timeout: 10000 });
  // Cat still races, so the finished card waits on the others and shows the host's rank.
  await host.waitForSelector('#winCard:not([hidden])');
  assert.match(await host.textContent('#winCard'), /Hoàn thành![\s\S]*Đang chờ 1 người/);
  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 70000 });
  assert.match(await host.textContent('#banner'), /Bạn đi tiếp/);
  // The card stays up between rounds with the verdict; the idle player gets one too.
  assert.match(await host.textContent('#winCard'), /Hoàn thành![\s\S]*Bạn đi tiếp/);
  assert.match(await cat.textContent('#winCard'), /Hết giờ![\s\S]*Bạn đã bị loại/);

  const [fh2, fb2] = [await gameFrame(host), await gameFrame(bob)];
  assert.equal(await host.isVisible('#winCard'), false, 'last round card covers the new round');
  assert.equal(await cat.$('iframe.game-frame'), null, 'eliminated player still has a game frame');
  log('round 2 moves', await Promise.all([solveNut(fb2), solveNut(fh2, 1500)]));
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 20000 });
  assert.deepEqual(await podium(host), ['Bob', 'Host']); // top 2 on the podium
  assert.deepEqual(await podium(cat), ['Bob', 'Host']); // top 2 on the podium
});
console.log('e2e tournament: PASS');
