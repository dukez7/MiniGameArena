// Rat Smash page on its own at phone size: every hole (12 on medium) sits above the dock, a real click on a rat scores,
// a click on an empty hole costs the point back, and the autopilot reaches the goal.
// Needs a build (`npm run e2e` does it) and Edge or Chrome; set PW_CHANNEL=chrome to switch.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const PORT = process.env.E2E_PORT ?? '3459';
const server = spawn('node', ['server/index.ts'], { env: { ...process.env, PORT, LOG_LEVEL: 'warn' }, stdio: 'inherit' });
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (let i = 0; ; i++) {
    try {
      await page.goto(`http://localhost:${PORT}/games/whack/?debug`);
      break;
    } catch (e) {
      if (i > 20) throw e; // server still starting
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  await page.waitForFunction(() => window.__whack?.ready);
  // Not framed, so window.parent === window and the page can play the arena's role itself.
  await page.evaluate(() => {
    postMessage({ type: 'arena:load', diff: 'medium', seed: 123456, goal: 10 }, location.origin);
    setTimeout(() => postMessage({ type: 'arena:start' }, location.origin), 100);
  });
  await page.waitForFunction(() => window.__whack.started);
  const startedAt = Date.now();

  const dock = await page.locator('footer.dock').boundingBox();
  const holes = await page.evaluate(() => [...Array(window.__whack.holes).keys()].map((i) => window.__whack.holeScreen(i)));
  assert.equal(holes.length, 12, 'medium has 12 holes');
  for (const [i, p] of holes.entries()) {
    assert.ok(p && p.x > 0 && p.x < 390 && p.y > 0 && p.y < dock.y, `hole ${i} at ${JSON.stringify(p)} (dock at ${dock.y})`);
  }

  /** Waits for a rat that has just popped and returns its hole. */
  const nextRat = () =>
    page.evaluate(async () => {
      const h = window.__whack;
      for (;;) {
        const s = h.session;
        const i = h.visible().find((k) => s.pops[k].kind === 0 && !s.hit[k] && s.pops[k].down - s.tick > 20);
        if (i !== undefined) return s.pops[i].hole;
        await new Promise((r) => setTimeout(r, 16));
      }
    });
  const score = () => page.evaluate(() => window.__whack.session.score);

  const hole = await nextRat();
  await page.mouse.click(holes[hole].x, holes[hole].y);
  await page.waitForFunction(() => window.__whack.session.score === 1, null, { timeout: 2000 });

  const empty = await page.evaluate(() => {
    const h = window.__whack;
    const busy = new Set(h.visible().map((k) => h.session.pops[k].hole));
    return [...Array(h.holes).keys()].find((i) => !busy.has(i));
  });
  await page.mouse.click(holes[empty].x, holes[empty].y);
  await page.waitForFunction(() => window.__whack.session.score === 0, null, { timeout: 2000 });
  assert.equal(await score(), 0);

  await page.evaluate(() => window.__whack.auto(Infinity, 200));
  await page.waitForFunction(() => window.__whack.session.doneAt >= 0, null, { timeout: 60000 });

  // The goal is only the page's own count: the board stays live until the arena (on the server's word) removes it,
  // and every tap goes up at once instead of waiting for the next half-second batch.
  await page.evaluate(() => window.__whack.auto(0));
  const before = await page.evaluate(() => window.__whack.taps);
  await page.mouse.click(holes[empty].x, holes[empty].y);
  assert.equal(await page.evaluate(() => window.__whack.taps), before + 1, 'a tap after the local goal is still logged');
  assert.equal(await page.evaluate(() => window.__whack.sent), before + 1, 'the tap is sent at once');

  // Reloading mid-round resumes at the round's clock with the taps made so far.
  const { score: kept, taps } = await page.evaluate(() => ({ score: window.__whack.session.score, taps: window.__whack.taps }));
  const elapsed = Date.now() - startedAt;
  await page.reload();
  await page.waitForFunction(() => window.__whack?.ready);
  await page.evaluate((elapsed) => {
    postMessage({ type: 'arena:load', diff: 'medium', seed: 123456, goal: 10 }, location.origin);
    postMessage({ type: 'arena:start', elapsed }, location.origin);
  }, elapsed + 300);
  await page.waitForFunction(() => window.__whack.started);
  const back = await page.evaluate(() => ({ tick: window.__whack.session.tick, score: window.__whack.session.score, taps: window.__whack.taps }));
  assert.ok(Math.abs(back.tick - Math.round((elapsed + 300) / (1000 / 60))) < 60, `resumed at tick ${back.tick}, expected about ${Math.round((elapsed + 300) / (1000 / 60))}`);
  assert.equal(back.taps, taps, 'tap log restored');
  assert.equal(back.score, kept, 'score restored');
  assert.deepEqual(errors, []);
  console.log('e2e whack page: PASS');
} finally {
  await browser.close();
  server.kill();
}
