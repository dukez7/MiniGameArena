// Neon Runner: before the final, a race to one unbroken run (restarts allowed); the final is one life and ends
// as soon as one runner is left.
import assert from 'node:assert/strict';
import { gameFrame, log, playRunner, podium, sleep, spectating, withTournament } from './arena.mjs';

const rounds = [{ game: 'runner', limit: 30 }, { game: 'runner', limit: 120 }];
await withTournament(process.env.E2E_PORT ?? '3460', async ({ host, bob, cat }) => {
  // Round 1 (goal: 22.5 s in one run): Host and Bob run cleanly; Cat never jumps, falls, restarts once, falls again.
  const [fh, fb, fc] = [await gameFrame(host), await gameFrame(bob), await gameFrame(cat)];
  await Promise.all([playRunner(fh), playRunner(fb)]);
  await fc.waitForSelector('#restartBox:not([hidden])', { timeout: 30000 });
  await cat.keyboard.press('KeyR');
  await fc.waitForSelector('#restartBox', { state: 'hidden' });
  await host.waitForSelector('#winCard:not([hidden])', { timeout: 40000 });
  assert.match(await host.textContent('#winCard'), /Về đích!/);
  await bob.waitForSelector('#winCard:not([hidden])', { timeout: 10000 });
  assert.match(await host.textContent('#finishedCount'), /2\/3 đã xong/);
  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 40000 });
  assert.match(await host.textContent('#banner'), /Bạn đi tiếp/);
  assert.match(await bob.textContent('#banner'), /Bạn đi tiếp/);
  log('round 1:', (await host.textContent('#rankList')).replace(/\s+/g, ' '));

  // Final: Bob stops after ~8 s; the round must end right after he falls, long before its 120 s.
  const [fh2, fb2] = [await gameFrame(host), await gameFrame(bob)];
  const t0 = Date.now();
  await Promise.all([playRunner(fh2), playRunner(fb2, 8000)]);
  // Cat is out and watches the final run.
  const fc2 = await spectating(cat);
  await fc2.waitForFunction(() => window.__runner?.session?.tick > 60, null, { timeout: 20000 });
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 40000 });
  const tookMs = Date.now() - t0;
  log('final decided after', Math.round(tookMs / 1000), 's');
  assert.ok(tookMs < 40000, `final should end when Bob falls, took ${tookMs} ms`);
  assert.deepEqual(await podium(host), ['Host', 'Bob']); // top 2 on the podium
  assert.match(await host.textContent('.fs-rows li.p1'), /Trụ đến cuối/);
  assert.equal((await bob.textContent('.mine b')).trim(), '2/3');
  await sleep(200);
}, rounds);
console.log('e2e runner: PASS');
