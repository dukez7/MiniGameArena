// Rat Smash: a goal round where an idle player times out and is eliminated, then a final that is also a
// race to the goal.
import assert from 'node:assert/strict';
import { gameFrame, log, playWhack, podium, sleep, spectating, withTournament } from './arena.mjs';

// Round 1 has a points goal set by the host; the final is medium, so Juejue (golden rats) pops too.
const rounds = [{ game: 'whack', limit: 45, goal: 8 }, { game: 'whack', limit: 45, diff: 'medium' }];
await withTournament(process.env.E2E_PORT ?? '3462', async ({ host, bob, cat }) => {
  // Round 1: Host reacts fast, Bob slower (at 390×844), Cat never taps.
  const [fh, fb] = [await gameFrame(host), await gameFrame(bob)];
  await gameFrame(cat);
  await fh.waitForFunction(() => window.__whack?.session);
  assert.equal(await fh.evaluate(() => window.__whack.session.goal), 8, 'the goal the host typed');
  assert.match(await bob.textContent('#rounds'), /8 điểm/);
  await Promise.all([playWhack(fh, 200), playWhack(fb, 450)]);
  await host.waitForSelector('#winCard:not([hidden])', { timeout: 60000 });
  assert.match(await host.textContent('#winCard'), /Đủ điểm!/);
  // Behind the win card the board is frozen: no rats, no clock (Cat is idle, so the round is still on).
  const t0 = await fh.evaluate(() => window.__whack.session.tick);
  await sleep(600);
  assert.equal(await fh.evaluate(() => window.__whack.session.tick), t0, 'board stops once the server says done');
  // The host's leave asks in the themed dialog; "Ở lại" keeps the room.
  await host.click('#btnLeaveArena');
  await host.waitForSelector('#confirmLeave[open]');
  await host.click('#confirmLeave button[value=stay]');
  await host.waitForFunction(() => !document.getElementById('confirmLeave').open);
  assert.ok(await host.isVisible('#arena'), 'still in the round after "Ở lại"');
  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 60000 });
  assert.match(await host.textContent('#banner'), /Bạn đi tiếp/);
  assert.match(await bob.textContent('#banner'), /Bạn đi tiếp/);
  log('round 1:', (await host.textContent('#rankList')).replace(/\s+/g, ' '));

  // Final: the faster player wins the race to the goal.
  const [fh2, fb2] = [await gameFrame(host), await gameFrame(bob)];
  await fh2.waitForFunction(() => window.__whack?.started);
  assert.ok(await fh2.evaluate(() => window.__whack.session.goal > 8), 'the final computes its own goal');
  await Promise.all([playWhack(fh2, 450), playWhack(fb2, 200)]);
  // Cat is out and watches: the relayed taps score on Cat's copy of the board.
  const fc2 = await spectating(cat);
  await fc2.waitForFunction(() => window.__whack?.session?.score > 0, null, { timeout: 20000 });
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 60000 });
  assert.deepEqual(await podium(host), ['Bob', 'Host']); // top 2 on the podium

  // The host leaves (confirming in the dialog): everyone is sent home, and the invite link then says the room is gone.
  const code = (await host.textContent('#roomCode')).trim();
  await host.click('#btnLeaveFinal');
  await host.click('#confirmLeave button[value=leave]');
  await bob.waitForSelector('#home:not([hidden])');
  assert.match(await bob.textContent('#noticeBody'), /Chủ phòng đã rời đi/);
  await bob.goto(`${new URL(bob.url()).origin}/?room=${code}`);
  await bob.waitForFunction((c) => document.getElementById('noticeBody').textContent === `Phòng ${c} không tồn tại hoặc đã đóng.`, code);
  assert.equal(await bob.inputValue('#codeInput'), '', 'the dead code is cleared');
}, rounds);
console.log('e2e whack: PASS');
