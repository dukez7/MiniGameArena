// Full tournament: Cat idles in round 1 and is eliminated; Bob wins round 2; everyone sees the same podium.
import assert from 'node:assert/strict';
import { gameFrame, log, podium, shots, solveLiquid, solveNut, spectating, withTournament } from './arena.mjs';

await withTournament(process.env.E2E_PORT ?? '3458', async ({ host, bob, cat }) => {
  const [fh, fb] = [await gameFrame(host), await gameFrame(bob)];
  await gameFrame(cat);
  const bobSolve = solveLiquid(fb, 4000);
  const hostMoves = await solveLiquid(fh);
  await host.waitForSelector('#ranking:not([hidden]) .rank-list li', { timeout: 10000 });
  // Bob and Cat still race, so the finished card waits on the others and shows the host's rank.
  await host.waitForSelector('#winCard:not([hidden])');
  assert.match(await host.textContent('#winCard'), /Hoàn thành![\s\S]*Đang chờ 2 người/);
  // After 3 s the card gives way to the board of the one still playing: Cat, idle.
  await spectating(host);
  log('round 1 moves', [hostMoves, await bobSolve]);
  assert.match(await host.textContent('#watchBar'), /Đang xem: Cat/);
  await shots(host, 'watch-liquid');
  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 70000 });
  assert.match(await host.textContent('#banner'), /Bạn đi tiếp/);
  // The card stays up between rounds with the verdict; the idle player gets one too.
  assert.match(await host.textContent('#winCard'), /Hoàn thành![\s\S]*Bạn đi tiếp/);
  assert.match(await cat.textContent('#winCard'), /Hết giờ![\s\S]*Bạn đã bị loại/);

  const [fh2, fb2] = [await gameFrame(host), await gameFrame(bob)];
  assert.equal(await host.isVisible('#winCard'), false, 'last round card covers the new round');
  // Cat is out and watches the final: the leader's nuts move on Cat's screen.
  const solving = Promise.all([solveNut(fb2, 300), solveNut(fh2, 1500)]);
  const fc2 = await spectating(cat);
  await fc2.waitForFunction(() => window.__nut?.game?.moves().length > 0, null, { timeout: 20000 });
  log('cat watched', await cat.textContent('#watchBar'));
  await shots(cat, 'watch-nut');
  log('round 2 moves', await solving);
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 20000 });
  assert.deepEqual(await podium(host), ['Bob', 'Host']); // top 2 on the podium
  assert.deepEqual(await podium(cat), ['Bob', 'Host']); // top 2 on the podium
});
console.log('e2e tournament: PASS');
