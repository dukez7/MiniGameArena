// Gold Claw: one mode, a race to the host's points goal. Round 1: real key and dock taps fire the hook, Host reaches
// the goal first and then watches Bob, whose replayed run must end on the tick the server judged; finishing does not
// cut the clock, and the idle player is out at the time limit. Final: the eliminated player watches live, and the
// round ends once both finalists reach the goal.
import assert from 'node:assert/strict';
import { gameFrame, log, playHook, podium, shots, sleep, spectating, withTournament } from './arena.mjs';

const TICK_MS = 1000 / 60;
/** Bob's finish time in the ranking, in ms ("00:16.4"). */
const rankedMs = async (page, name) => {
  const m = (await page.textContent(`#rankList li:has-text("${name}")`)).match(/(\d\d):(\d\d)\.(\d)/);
  return m ? (Number(m[1]) * 60 + Number(m[2])) * 1000 + Number(m[3]) * 100 : NaN;
};
const watchedTick = (f) => f.evaluate(() => window.__hook?.run?.tick ?? -1).catch(() => -1);

const rounds = [{ game: 'hook', limit: 60, goal: 30 }, { game: 'hook', limit: 60, goal: 30 }];
await withTournament(process.env.E2E_PORT ?? '3463', async ({ host, bob, cat }) => {
  const [fh, fb] = [await gameFrame(host), await gameFrame(bob)];
  await fh.waitForFunction(() => window.__hook?.started);
  await host.keyboard.press('Space');
  assert.notEqual(await fh.evaluate(() => window.__hook.run.state), 0, 'Space should drop the hook');
  // Bob taps the dock at 390×844.
  await fb.waitForFunction(() => window.__hook?.started);
  await fb.click('#btnFire');
  assert.notEqual(await fb.evaluate(() => window.__hook.run.state), 0, 'the dock button should drop the hook');
  if (process.env.SHOTS) {
    await sleep(300);
    await host.screenshot({ path: `${process.env.SHOTS}/hook.png` });
    await bob.screenshot({ path: `${process.env.SHOTS}/hook-phone.png` });
  }
  // Host races ahead; Bob starts late so Host is done and watching while Bob still plays.
  await sleep(1500);
  await playHook(fh);
  await sleep(5000);
  await playHook(fb);

  // Host finishes, then (after the done card) replays the leader still racing: Bob.
  let wf = await spectating(host, 40000);
  // Bob and Cat may both still have 0 points, so the leader can be either: pick Bob in the ranking like a player would.
  if (!/Bob/.test(await host.textContent('#watchBar'))) {
    await host.click('#rankList li[data-id]:has-text("Bob")');
    await host.waitForFunction(() => /Bob/.test(document.querySelector('#watchBar').textContent));
    await host.waitForFunction(() => document.querySelector('iframe.game-frame')?.contentWindow?.__hook?.started);
    wf = await spectating(host);
  }
  assert.match(await host.textContent('#watchBar'), /Bob/);
  assert.ok(await wf.evaluate(() => location.hash === '#watch'), 'the watch frame loads with #watch');
  assert.ok(await wf.evaluate(() => document.querySelector('footer.dock').hidden), 'no controls while watching');
  const t1 = await watchedTick(wf);
  await sleep(1200);
  assert.ok((await watchedTick(wf)) > t1, 'the watched run should move');
  // The spectator cannot play the watched run.
  const ignored = await wf.evaluate(() => {
    const r = window.__hook.run;
    const before = [r.state, r.len].join();
    window.__hook.press(0);
    window.__hook.press(1);
    return before === [r.state, r.len].join();
  });
  assert.ok(ignored, 'presses in a watch frame do nothing');
  await shots(host, 'hook-watch');
  // Cat is still racing (idle, not out): no spectating for Cat yet.
  assert.equal(await cat.$('.arena.spectate'), null);

  // Bob reaches the goal: Host's replay must stop on the same tick the server judged.
  await bob.waitForFunction(() => !!document.querySelector('#winCard:not([hidden]), .arena.spectate'), null, { timeout: 40000 });
  await wf.waitForFunction(() => window.__hook.run.doneAt >= 0, null, { timeout: 5000 });
  const watched = await wf.evaluate(() => ({ doneAt: window.__hook.run.doneAt, points: window.__hook.run.points, goal: window.__hook.run.goal }));
  const ranked = await rankedMs(host, 'Bob');
  log('Bob watched done at', Math.round(watched.doneAt * TICK_MS), 'ms, ranked', ranked, 'ms, points', watched.points);
  assert.ok(watched.points >= watched.goal, 'the replay reaches the goal');
  assert.ok(Math.abs(watched.doneAt * TICK_MS - ranked) <= 100, `replay finish ${watched.doneAt * TICK_MS} vs ranked ${ranked}`);
  // Two finishers, yet the round keeps its 60 s: no cut to 10 s for this game.
  const [mm, ss] = (await host.textContent('#timeLeft')).trim().split(':').map(Number);
  assert.ok(mm * 60 + ss > 12, `clock should not be cut, ${mm}:${ss} left`);

  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 70000 });
  assert.match(await host.textContent('#banner'), /Bạn đi tiếp/);
  log('round 1:', (await host.textContent('#rankList')).replace(/\s+/g, ' '));

  // Final: Cat is out and watches a finalist live.
  const t0 = Date.now();
  await Promise.all([playHook(await gameFrame(host)), playHook(await gameFrame(bob))]);
  const p1 = await (await spectating(cat, 30000)).evaluate(() => window.__hook.run.tick);
  // The first points can take a while: read the current watch frame until they show (it may switch players).
  let seen = null;
  for (let i = 0; i < 40 && !(seen?.points > 0); i++) {
    await sleep(500);
    seen = await (await spectating(cat)).evaluate(() => ({ tick: window.__hook.run.tick, points: window.__hook.run.points })).catch(() => null);
  }
  assert.ok(seen && seen.tick > p1 && seen.points > 0, `Cat should see the finalist score, saw ${JSON.stringify(seen)}`);
  log('cat watched the final up to', seen.points, 'points');
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 70000 });
  log('final decided after', Math.round((Date.now() - t0) / 1000), 's');
  assert.equal((await podium(host)).length, 2);
  await sleep(200);
}, rounds);
console.log('e2e hook: PASS');
