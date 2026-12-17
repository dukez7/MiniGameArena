// Shared setup for the multi-player tournament checks: a built server, three players, and the given rounds
// (default: Liquid then Nut, 60 s each).
// Each player gets its own browser context; Bob plays at 390×844 so the mobile layout is covered too.
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/** Runs `body({ host, bob, cat })` with a fresh server and three players already in one lobby with the rounds set. */
/** `rounds`: `{ game, limit, diff?, goal?, map? }` (map: Sunset Drift's coast or space; goal: Rat Smash or Block Drop points, typed in the lobby like a host would). */
export async function withTournament(port, body, rounds = [{ game: 'liquid', limit: 60 }, { game: 'nut', limit: 60 }]) {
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
    await host.waitForFunction(() => document.querySelectorAll('#lobby .players li:not(.sep)').length === 3);

    // Round setup through the UI, the way a host does it.
    for (const [i, { game, limit, diff, goal, photo, map }] of rounds.entries()) {
      const li = `#rounds li[data-i="${i}"]`;
      if (i > 0) {
        await host.click('#btnAddRound');
        await host.waitForSelector(li);
      }
      await host.click(`${li} [data-act=pick]`);
      await host.click(`#gamePicker .game-card[data-g=${game}]`);
      await host.waitForSelector(`${li} [data-act=pick][data-g=${game}]`);
      if (diff) {
        const d = `${li} [data-act=diff][data-v=${diff}]`;
        await host.click(d);
        await host.waitForSelector(`${d}[aria-pressed=true]`);
      }
      if (photo) {
        // Xếp hình: the host picks a file; the page uploads it and the row shows it.
        const [chooser] = await Promise.all([host.waitForEvent('filechooser'), host.click(`${li} [data-act=photo]`)]);
        await chooser.setFiles(photo);
        await host.waitForSelector(`${li} .photo:not(.empty):not(.busy) img`);
      }
      const input = `${li} input[data-k=limitSec]`;
      await host.fill(input, String(limit));
      await host.press(input, 'Tab');
      await host.waitForFunction(([s, v]) => document.querySelector(s).value === v, [input, String(limit)]);
      if (map) {
        const b = `${li} [data-act=map][data-v=${map}]`;
        await host.click(b);
        await host.waitForSelector(`${b}[aria-pressed=true]`);
      }
      if (goal && game === 'drift') {
        const g = `${li} select[data-k=goal]`;
        await host.selectOption(g, String(goal));
        await host.waitForFunction(([s, v]) => document.querySelector(s).value === v, [g, String(goal)]);
      } else if (goal) {
        const g = `${li} input[data-k=goal]`;
        await host.fill(g, String(goal));
        await host.press(g, 'Tab');
        await host.waitForFunction(([s, v]) => document.querySelector(s).value === v, [g, String(goal)]);
      }
    }
    await bob.waitForFunction((n) => document.querySelectorAll('#rounds li').length === n, rounds.length);
    // Three players with the default top 3 would never eliminate anyone; these scripts test eliminations.
    await host.selectOption('#finalists', '2');
    await bob.waitForFunction(() => document.getElementById('finalists').value === '2');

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

/** Waits until `page` spectates (its stage replays another player) and returns the watched game's frame. */
export async function spectating(page, timeout = 20000) {
  await page.waitForSelector('.arena.spectate #watchBar:not([hidden])', { timeout });
  const h = await page.waitForSelector('iframe.game-frame[src*="watch"]', { timeout });
  return h.contentFrame();
}

/** With SHOTS set: screenshots of `page` at its size and at 390×844, as `${name}.png` and `${name}-phone.png`. */
export async function shots(page, name) {
  if (!process.env.SHOTS) return;
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await sleep(500);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}-phone.png` });
  await page.setViewportSize(size);
}

/** Final standings: names of the prize places (at most three), 1st first. */
export const podium = (page) =>
  page.$$eval('.fs-rows li.prize .nm-t', (els) => els.slice(0, 3).map((e) => e.textContent.trim()));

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

/** Rat Smash: once the round has started the autopilot smashes a `hitRate` share of the rats, `reactMs` after each pops. */
export const playWhack = (frame, reactMs = 250, hitRate = 1) =>
  frame.evaluate(async ([reactMs, hitRate]) => {
    while (!window.__whack?.started) await new Promise((r) => setTimeout(r, 50));
    window.__whack.auto(Infinity, reactMs, hitRate);
  }, [reactMs, hitRate]);

/** Lets the runner's autopilot play for `ms` once the round has started (Infinity: until the round ends). */
export const playRunner = (frame, ms = Infinity) =>
  frame.evaluate(async (ms) => {
    while (!window.__runner?.started) await new Promise((r) => setTimeout(r, 50));
    window.__runner.auto(ms);
  }, ms);

/** Lets Block Drop's autopilot play for `ms` once the round has started (Infinity: until the round ends). */
export const playStack = (frame, ms = Infinity) =>
  frame.evaluate(async (ms) => {
    while (!window.__stack?.started) await new Promise((r) => setTimeout(r, 50));
    window.__stack.auto(ms);
  }, ms);

/** Lets Gold Claw's autopilot play for `ms` once the round has started (Infinity: until the round ends). */
export const playHook = (frame, ms = Infinity) =>
  frame.evaluate(async (ms) => {
    while (!window.__hook?.started) await new Promise((r) => setTimeout(r, 50));
    window.__hook.auto(ms);
  }, ms);

/** Lets Sky Tower's autopilot play for `ms` once the round has started (Infinity: until the round ends). */
export const playTower = (frame, ms = Infinity) =>
  frame.evaluate(async (ms) => {
    while (!window.__tower?.started) await new Promise((r) => setTimeout(r, 50));
    window.__tower.auto(ms);
  }, ms);

export const playDrift = (frame, ms = Infinity) =>
  frame.evaluate(async (ms) => {
    while (!window.__drift?.started) await new Promise((r) => setTimeout(r, 50));
    window.__drift.auto(ms);
  }, ms);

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

/** Xếp hình: waits `delay` ms after the round starts, then joins every piece through the page's debug hook. */
export const solveJigsaw = (frame, delay = 0) =>
  frame.evaluate(async (delay) => {
    while (!window.__jigsaw?.started) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, delay));
    // The server rejects a solve faster than 120 ms a move.
    return window.__jigsaw.solveAll(150);
  }, delay);

/** Neon Bumpers: once the round has started the autopilot steers this player's blob for `ms`. */
export const playSumo = (frame, ms = Infinity) =>
  frame.evaluate(async (ms) => {
    while (!window.__sumo?.started) await new Promise((r) => setTimeout(r, 50));
    window.__sumo.auto(ms);
  }, ms);
