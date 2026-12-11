// Neon Stack: every round is one life. Round 1: a player who slams pieces to the top is out by rank (quota);
// the final ends as soon as one player is left stacking.
import assert from 'node:assert/strict';
import { gameFrame, log, playStack, podium, sleep, withTournament } from './arena.mjs';

/** Real Space presses until the board fills up. */
const slam = async (page, frame) => {
  await frame.waitForFunction(() => window.__stack?.started);
  while (await frame.evaluate(() => !window.__stack.run.dead).catch(() => false)) {
    await page.keyboard.press('Space');
    await sleep(60);
  }
};

const rounds = [{ game: 'stack', limit: 30, diff: 'hard' }, { game: 'stack', limit: 60, diff: 'hard' }];
await withTournament(process.env.E2E_PORT ?? '3462', async ({ host, bob, cat }) => {
  const [fh, fb, fc] = [await gameFrame(host), await gameFrame(bob), await gameFrame(cat)];
  // Real arrow and rotate keys move the falling piece before the autopilots take over.
  await fh.waitForFunction(() => window.__stack?.started);
  const x0 = await fh.evaluate(() => window.__stack.run.cur.x);
  await host.keyboard.press('ArrowLeft');
  await host.keyboard.press('ArrowUp');
  assert.equal(await fh.evaluate(() => window.__stack.run.cur.x), x0 - 1);
  assert.equal(await fh.evaluate(() => window.__stack.run.cur.r), 1);
  // Bob taps the dock at 390×844 too.
  await fb.waitForFunction(() => window.__stack?.started);
  const xb = await fb.evaluate(() => window.__stack.run.cur.x);
  await fb.click('#btnRight');
  assert.equal(await fb.evaluate(() => window.__stack.run.cur.x), xb + 1);
  await Promise.all([playStack(fh), playStack(fb)]);
  await slam(cat, fc);
  await cat.waitForSelector('#winCard:not([hidden])', { timeout: 10000 });
  assert.match(await cat.textContent('#winCard'), /Bàn của bạn đã đầy!/);
  await sleep(8000);
  if (process.env.SHOTS) {
    await host.screenshot({ path: `${process.env.SHOTS}/stack-host.png` });
    await bob.screenshot({ path: `${process.env.SHOTS}/stack-bob.png` });
  }
  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 40000 });
  assert.match(await host.textContent('#banner'), /Bạn đi tiếp/);
  log('round 1:', (await host.textContent('#rankList')).replace(/\s+/g, ' '));

  // Final: Bob slams his board full; the round ends then, long before its 60 s.
  const [fh2, fb2] = [await gameFrame(host), await gameFrame(bob)];
  const t0 = Date.now();
  await playStack(fh2);
  await slam(bob, fb2);
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 30000 });
  const tookMs = Date.now() - t0;
  log('final decided after', Math.round(tookMs / 1000), 's');
  assert.ok(tookMs < 30000, `final should end when Bob tops out, took ${tookMs} ms`);
  assert.deepEqual(await podium(host), ['Host', 'Bob']);
  assert.match(await host.textContent('.pod-1'), /Trụ đến cuối/);
  await sleep(200);
}, rounds);
console.log('e2e stack: PASS');
