// Real-click check of Liquid Tubes' undo and restart buttons (they once sat under the board canvas).
// Needs a build (`npm run e2e` does it) and Edge or Chrome; set PW_CHANNEL=chrome to switch.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const PORT = process.env.E2E_PORT ?? '3457';
const server = spawn('node', ['server/index.ts'], { env: { ...process.env, PORT, LOG_LEVEL: 'warn' }, stdio: 'inherit' });
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (let i = 0; ; i++) {
    try {
      await page.goto(`http://localhost:${PORT}/games/liquid/?debug`);
      break;
    } catch (e) {
      if (i > 20) throw e; // server still starting
      await new Promise((r) => setTimeout(r, 250));
    }
  }
  await page.waitForFunction(() => window.__clt);
  // Not framed, so window.parent === window and the page can play the arena's role itself.
  await page.evaluate(() => {
    postMessage({ type: 'arena:load', diff: 'easy', seed: 123456 }, location.origin);
    setTimeout(() => postMessage({ type: 'arena:start' }, location.origin), 100);
  });
  await page.waitForFunction(() => !window.__clt.game.pending);
  const state = () => page.evaluate(() => JSON.stringify(window.__clt.game.state));
  const moves = () => page.evaluate(() => window.__clt.game.moves.length);
  const initial = await state();
  // The board must fill the page above the dock: collapsed, the tubes vanish; overflowing, it covers the buttons.
  const board = await page.locator('#board').boundingBox();
  assert.ok(board && board.height > 844 * 0.6, `board height ${board?.height}`);

  await page.evaluate(async () => {
    const h = window.__clt;
    for (const [a, b] of h.solve(h.game.state.map((t) => t.slice()), h.game.cap).slice(0, 2)) {
      h.scene.onTap(a);
      h.scene.onTap(b);
      while (h.scene.animating) await new Promise((r) => setTimeout(r, 30));
    }
  });
  assert.equal(await moves(), 2);

  // page.click fails if anything covers the button, which is the regression this guards.
  await page.click('#btnUndo', { timeout: 5000 });
  assert.equal(await moves(), 1, 'undo removes one move');
  await page.click('#btnRestart', { timeout: 5000 });
  assert.equal(await moves(), 0, 'restart clears the moves');
  assert.equal(await state(), initial, 'restart restores the puzzle');
  assert.deepEqual(errors, []);
  console.log('e2e liquid controls: PASS');
} finally {
  await browser.close();
  server.kill();
}
