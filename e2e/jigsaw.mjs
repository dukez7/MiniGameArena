// Xếp hình: the host uploads a photo, the round shows it, the first finisher cuts the clock to 10 s, and the idle
// player is eliminated; the final (no photo: the sample picture) decides the podium.
import assert from 'node:assert/strict';
import { gameFrame, log, podium, solveJigsaw, withTournament } from './arena.mjs';

const rounds = [
  { game: 'jigsaw', limit: 120, photo: 'public/thumbs/whack.jpg' },
  { game: 'jigsaw', limit: 120 },
];

await withTournament(process.env.E2E_PORT ?? '3463', async ({ host, bob, cat }) => {
  const [fh, fb] = [await gameFrame(host), await gameFrame(bob)];
  await gameFrame(cat);
  // The frame loads its photo during the countdown, before any listener here could see the request.
  const photos = await fb.evaluate(async () => {
    while (!window.__jigsaw?.started) await new Promise((r) => setTimeout(r, 50));
    return performance.getEntriesByType('resource').map((e) => e.name);
  });
  // Bob first, the host a few seconds later; Cat never moves.
  const done = Promise.all([solveJigsaw(fb), solveJigsaw(fh, 3000)]);
  await bob.waitForSelector('#winCard:not([hidden])', { timeout: 20000 });
  const left = await cat.evaluate(() => {
    const [m, s] = document.querySelector('#timeLeft').textContent.split(':').map(Number);
    return m * 60 + s;
  });
  assert.ok(left <= 10, `the first finish cuts the clock to 10 s, Cat sees ${left} s`);
  log('round 1 moves', await done.catch(() => 'frame closed'));
  assert.ok(photos.some((u) => /\/api\/room\/\w+\/images\//.test(u)), 'the round loads the uploaded photo');
  await cat.waitForFunction(() => document.querySelector('#banner')?.textContent.includes('Bạn đã bị loại'), null, { timeout: 30000 });

  const [fh2, fb2] = [await gameFrame(host), await gameFrame(bob)];
  log('final moves', await Promise.all([solveJigsaw(fh2), solveJigsaw(fb2, 2000)]).catch(() => 'frame closed'));
  await host.waitForFunction(() => document.querySelector('#stageMsg')?.textContent.includes('Vô địch'), null, { timeout: 30000 });
  assert.deepEqual(await podium(host), ['Host', 'Bob']); // top 2 on the podium
}, rounds);
console.log('e2e jigsaw: PASS');
