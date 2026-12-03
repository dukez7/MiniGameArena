// Neon Runner: survivors all go through, whoever falls is out; the final ends as soon as one runner is left.
import assert from 'node:assert/strict';
import { gameFrame, log, playRunner, podium, sleep, withTournament } from './arena.mjs';

const rounds = [{ game: 'runner', limit: 30 }, { game: 'runner', limit: 120 }];
await withTournament(process.env.E2E_PORT ?? '3460', async ({ host, bob, cat }) => {
  // Round 1: Host and Bob survive the 30 s, Cat never jumps.
  const [fh, fb] = [await gameFrame(host), await gameFrame(bob)];
  await gameFrame(cat);
  await Promise.all([playRunner(fh), playRunner(fb)]);
  await cat.waitForSelector('#winCard:not([hidden])', { timeout: 20000 });
  assert.match(await cat.textContent('#winCard'), /Bạn đã ngã!/);
  assert.match(await host.textContent('#finishedCount'), /2\/3 còn chạy/);
  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 40000 });
  assert.match(await host.textContent('#banner'), /Bạn đi tiếp/);
  assert.match(await bob.textContent('#banner'), /Bạn đi tiếp/);
  log('round 1:', (await host.textContent('#rankList')).replace(/\s+/g, ' '));

  // Final: Bob stops after ~8 s; the round must end right after he falls, long before its 120 s.
  const [fh2, fb2] = [await gameFrame(host), await gameFrame(bob)];
  const t0 = Date.now();
  await Promise.all([playRunner(fh2), playRunner(fb2, 8000)]);
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 40000 });
  const tookMs = Date.now() - t0;
  log('final decided after', Math.round(tookMs / 1000), 's');
  assert.ok(tookMs < 40000, `final should end when Bob falls, took ${tookMs} ms`);
  assert.deepEqual(await podium(host), ['Host', 'Bob', 'Cat']);
  assert.match(await host.textContent('.pod-1'), /Trụ đến cuối/);
  await sleep(200);
}, rounds);
console.log('e2e runner: PASS');
