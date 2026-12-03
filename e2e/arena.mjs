// Shared setup for the multi-player tournament checks: a built server, three players, two rounds (Liquid, Nut).
// Each player gets its own browser context; Bob plays at 390×844 so the mobile layout is covered too.
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/** Runs `body({ host, bob, cat })` with a fresh server and three players already in one lobby with two rounds set. */
export async function withTournament(port, body) {
  const server = spawn('node', ['server/index.ts'], { env: { ...process.env, PORT: port, LOG_LEVEL: 'warn' }, stdio: 'inherit' });
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
  const errors = [];
  try {
    const pages = [];
    for (const name of ['Host', 'Bob', 'Cat']) {
      const ctx = await browser.newContext({ viewport: name === 'Bob' ? { width: 390, height: 844 } : { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
      for (let i = 0; ; i++) {
        try {
          await page.goto(`http://localhost:${port}/?debug`);
          break;
        } catch (e) {
          if (i > 20) throw e; // server still starting
          await sleep(250);
        }
      }
      await page.fill('#nameInput', name);
      pages.push(page);
    }
    const [host, bob, cat] = pages;

    await host.click('#btnCreate');
    await host.waitForSelector('#lobby:not([hidden])');
    const code = (await host.textContent('#roomCode')).trim();
    for (const p of [bob, cat]) {
      await p.fill('#codeInput', code);
      await p.click('#joinForm button[type=submit]');
      await p.waitForSelector('#lobby:not([hidden])');
    }
    await host.waitForFunction(() => document.querySelectorAll('#players li').length === 3);

    // Round setup through the UI: round 1 Liquid 60 s, round 2 Nut 60 s.
    const setLimit = async (i) => {
      const input = `#rounds li[data-i="${i}"] input[data-k=limitSec]`;
      await host.fill(input, '60');
      await host.press(input, 'Tab');
      await host.waitForFunction((s) => document.querySelector(s).value === '60', input);
    };
    await setLimit(0);
    await host.click('#btnAddRound');
    await host.waitForSelector('#rounds li[data-i="1"]');
    await host.selectOption('#rounds li[data-i="1"] select[data-k=game]', 'nut');
    await host.waitForFunction(() => document.querySelector('#rounds li[data-i="1"] select[data-k=game]').value === 'nut');
    await setLimit(1);
    await bob.waitForFunction(() => document.querySelector('#rounds').textContent.includes('Nut Sort'));

    await host.click('#btnStart');
    await host.waitForSelector('#countdown:not([hidden])');
    await body({ host, bob, cat });
    if (errors.length) throw new Error('page errors: ' + errors.join(' | '));
  } finally {
    await browser.close();
    server.kill();
  }
}

export async function gameFrame(page) {
  const h = await page.waitForSelector('iframe.game-frame', { timeout: 15000 });
  return h.contentFrame();
}

/** Podium names ordered 1st, 2nd, 3rd. */
export const podium = (page) =>
  page.$$eval('.pod-1 .pn, .pod-2 .pn, .pod-3 .pn', (els) =>
    els.map((e) => [e.closest('.pod').className, e.textContent.trim()]).sort().map((x) => x[1]));

export const solveLiquid = (frame, delay = 0) =>
  frame.evaluate(async (delay) => {
    while (!window.__clt) await new Promise((r) => setTimeout(r, 50));
    const h = window.__clt;
    while (h.game.pending) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, delay));
    const moves = h.solve(h.game.state.map((t) => t.slice()), h.game.cap);
    for (const [a, b] of moves) {
      while (h.scene.animating) await new Promise((r) => setTimeout(r, 30));
      h.scene.onTap(a);
      h.scene.onTap(b);
    }
    return moves.length;
  }, delay);

export const solveNut = (frame, delay = 0) =>
  frame.evaluate(async (delay) => {
    while (!window.__nut) await new Promise((r) => setTimeout(r, 50));
    const h = window.__nut;
    while (h.game?.phase !== 'playing') await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, delay));
    const c = h.stage.renderer.domElement;
    // Find a point the game itself resolves to bolt i (front rows can cover a back bolt's middle).
    const tap = (i) => {
      const p = h.boltScreen(i);
      const sel = h.game.selected;
      let lifted = null;
      if (sel !== null) {
        const st = h.game.state[sel];
        let k = 1;
        while (k < st.length && st[st.length - 1 - k] === st[st.length - 1]) k++;
        lifted = { bolt: sel, count: k };
      }
      let y = p.y;
      for (let d = 0; d <= 400; d += 6) {
        if (h.board.boltIndexAt(p.x, p.y - d, lifted) === i) { y = p.y - d; break; }
      }
      c.dispatchEvent(new PointerEvent('pointerdown', { clientX: p.x, clientY: y, button: 0, bubbles: true }));
    };
    const wait = () => new Promise((r) => setTimeout(r, 150));
    let n = 0;
    let plan = [];
    for (let guard = 0; guard < 200 && h.game.phase !== 'won'; guard++) {
      if (h.game.selected !== null) { tap(h.game.selected); await wait(); continue; }
      // Plan once; re-plan only after a tap missed (the DFS can oscillate if asked every move).
      if (!plan.length) plan = h.solve(h.game.state.map((b) => b.slice()), h.game.cap);
      const [from, to] = plan[0];
      const before = h.game.history.length;
      tap(from);
      await wait();
      tap(to);
      n++;
      if (h.game.history.length > before) plan.shift();
      else plan = [];
      // The round closes (and this frame is removed) as soon as the last player finishes.
      if (h.game.phase === 'won') break;
      await wait();
    }
    return n;
  }, delay);
