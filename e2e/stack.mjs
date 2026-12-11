// Block Drop: a race to the host's points goal on one life. Round 1: two reach the goal, a player who slams
// pieces to the top is out; the final ends once everyone has reached the goal or topped out.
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

const rounds = [{ game: 'stack', limit: 60, diff: 'hard', goal: 15 }, { game: 'stack', limit: 60, diff: 'hard', goal: 15 }];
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
  // Cat topped out: the stage now replays the leader's board, and a click on the other name switches to them.
  await cat.waitForSelector('.arena.spectate #watchBar:not([hidden])', { timeout: 10000 });
  assert.match(await cat.textContent('#watchBar'), /Hạng 3\/3/);
  const watchedTick = async () => (await gameFrame(cat)).evaluate(() => window.__stack?.run?.tick ?? -1);
  await cat.waitForFunction(() => document.querySelector('iframe.game-frame')?.src.includes('watch'));
  const t1 = await watchedTick();
  await sleep(1500);
  assert.ok((await watchedTick()) > t1, 'the watched board should move');
  const first = (await cat.textContent('#watchBar')).includes('Host') ? 'Bob' : 'Host';
  if (process.env.SHOTS) {
    await cat.screenshot({ path: `${process.env.SHOTS}/stack-watch.png` });
    const size = cat.viewportSize();
    await cat.setViewportSize({ width: 390, height: 844 });
    await sleep(400);
    await cat.screenshot({ path: `${process.env.SHOTS}/stack-watch-phone.png` });
    await cat.setViewportSize(size);
  }
  await cat.click(`#rankList li:has-text("${first}")`);
  await cat.waitForFunction((n) => document.querySelector('#watchBar')?.textContent.includes(n), first, { timeout: 5000 });
  await sleep(2500);
  assert.ok((await watchedTick()) > 0, 'the newly watched board should replay');
  // The watched player sees who watches them.
  const target = first === 'Host' ? host : bob;
  await target.waitForSelector('#eyes:not([hidden])', { timeout: 5000 });
  assert.match(await target.textContent('#eyes'), /1 người đang xem/);
  assert.equal(await target.getAttribute('#eyes .avatar', 'title'), 'Cat');
  if (process.env.SHOTS) await target.screenshot({ path: `${process.env.SHOTS}/eyes.png` });
  log('cat watched', first === 'Host' ? 'Bob then Host' : 'Host then Bob');
  await host.waitForFunction(() => !!document.querySelector('#winCard:not([hidden]), .arena.spectate'), null, { timeout: 40000 });
  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 40000 });
  assert.match(await host.textContent('#banner'), /Bạn đi tiếp/);
  log('round 1:', (await host.textContent('#rankList')).replace(/\s+/g, ' '));

  // Final: Bob slams his board full and Host reaches the goal; the round ends then, long before its 60 s.
  const [fh2, fb2] = [await gameFrame(host), await gameFrame(bob)];
  const t0 = Date.now();
  await playStack(fh2);
  await slam(bob, fb2);
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 30000 });
  const tookMs = Date.now() - t0;
  log('final decided after', Math.round(tookMs / 1000), 's');
  assert.ok(tookMs < 30000, `final should end once Host finishes and Bob tops out, took ${tookMs} ms`);
  assert.deepEqual(await podium(host), ['Host', 'Bob']);
  assert.match(await host.textContent('.fs-rows li.p2'), /đầy bàn ở chung kết/);
  await sleep(200);
}, rounds);
console.log('e2e stack: PASS');
