// Bots that join a live room and play every round they are alive in.
// Usage: node e2e/bots.mjs <base url> <room code> [count] [name prefix], or paste the invite link instead of the
// first two: node e2e/bots.mjs https://host/?room=123456 15 Bot. How long runner bots last and how fast
// Rat Smash bots react: e2e/bots-tune.json.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
// Re-read every round, so how long bots last can change while they sit in a running tournament.
const tune = () => JSON.parse(readFileSync(new URL('./bots-tune.json', import.meta.url), 'utf8'));
import { playRunner, playStack, playSumo, playWhack, solveJigsaw, solveLiquid, solveNut } from './arena.mjs';

const args = process.argv.slice(2);
// An invite link carries the room code itself.
const invite = /^https?:\/\//.test(args[0] ?? '') ? new URL(args[0]) : null;
if (invite?.searchParams.get('room')) args.splice(0, 1, invite.origin, invite.searchParams.get('room'));
const [rawBase, code, count = '3', prefix = ''] = args;
// A trailing slash would make `${base}/?room=` a `//` path, which some hosts (Render) refuse with 403.
const base = rawBase?.replace(/\/+$/, '');
if (!base || !/^\d{6}$/.test(code ?? '')) {
  console.error('Usage: node e2e/bots.mjs <server link> <6-digit room code> [count] [name prefix]');
  console.error('   or: node e2e/bots.mjs <invite link with ?room=> [count] [name prefix]');
  process.exit(1);
}
// A single bot takes the given name as is ("1 duke" → "duke").
const names = prefix && count === '1' ? [prefix] : prefix ? Array.from({ length: Number(count) }, (_, i) => `${prefix} ${i + 1}`) : ['Bot An', 'Bot Bình', 'Bot Chi', 'Bot Dũng', 'Bot Giang', 'Bot Hà', 'Bot Khoa', 'Bot Lan', 'Bot Minh', 'Bot Nga'].slice(0, Number(count));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const browser = await chromium.launch({ channel: 'msedge' });

async function bot(name, i) {
  // Dev tunnels show an anti-phishing page to browsers unless this header is sent.
  const ctx = await browser.newContext({ extraHTTPHeaders: { 'X-Tunnel-Skip-AntiPhishing-Page': 'true' } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => log(name, 'pageerror', e.message));
  await page.goto(`${base}/?room=${code}&debug`);
  await page.fill('#nameInput', name);
  await page.fill('#codeInput', code);
  await page.click('#joinForm button[type=submit]');
  await page.waitForSelector('#lobby:not([hidden])', { timeout: 60000 });
  log(name, 'joined room', code);
  for (;;) {
    const h = await page.waitForSelector('iframe.game-frame:not([src*="watch"])', { timeout: 0 });
    const src = await h.getAttribute('src');
    const frame = await h.contentFrame();
    // Think for 15-50% of the round's clock so bots finish inside short limits too.
    const [m, s] = ((await page.textContent('#timeLeft')) ?? '').split(':').map(Number);
    const limit = Number.isFinite(m) && Number.isFinite(s) && m * 60 + s > 0 ? (m * 60 + s) * 1000 : 30000;
    const delay = limit * (0.15 + Math.random() * 0.3 + i * 0.02);
    log(name, 'round started', src, `thinking ${(delay / 1000).toFixed(0)}s`);
    if (src.includes('/whack')) {
      // Each bot reacts at its own speed, drawn per round, so they reach the goal at different times.
      const t = tune();
      const pick = ([lo, hi]) => lo + Math.random() * (hi - lo);
      const react = Math.round(pick(t.whackReactMs));
      // The goal is 60% of the round's rats, so a bot going for a share h of them reaches it at about 0.6/h of the round.
      const rate = pick(t.whackHitRate ?? [1, 1]);
      log(name, 'smashing rats, reaction', react, 'ms, going for', Math.round(rate * 100) + '%');
      await playWhack(frame, react, rate).catch((e) => log(name, 'whack:', e.message.split('\n')[0]));
      await page.waitForFunction(() => !document.querySelector('iframe.game-frame'), null, { timeout: 0 }).catch(() => {});
      continue;
    }
    if (src.includes('/sumo')) {
      // Half the bots steer the whole round, the rest let go at a random time and drift off the shrinking floor.
      await playSumo(frame, Math.random() < 0.5 ? Infinity : limit * (0.2 + Math.random() * 0.6)).catch((e) => log(name, 'sumo:', e.message.split('\n')[0]));
      await page.waitForFunction(() => !document.querySelector('iframe.game-frame'), null, { timeout: 0 }).catch(() => {});
      continue;
    }
    if (src.includes('/stack')) {
      // Block Drop: half the bots stack all round, the rest stop at a random time and top out.
      await playStack(frame, Math.random() < 0.5 ? Infinity : limit * (0.2 + Math.random() * 0.6)).catch((e) => log(name, 'stack:', e.message.split('\n')[0]));
      await page.waitForFunction(() => !document.querySelector('iframe.game-frame'), null, { timeout: 0 }).catch(() => {});
      continue;
    }
    if (src.includes('/runner')) {
      // Final (one life): about a third survive, the rest stop steering at a random time.
      // Goal rounds: each try steers for a random while; after a fall the bot restarts like a person would.
      await frame.evaluate(async ([limit, t]) => {
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        while (!window.__runner?.started) await wait(50);
        const h = window.__runner;
        if (!h.session.goal) return h.auto(Math.random() < t.finalSurvive ? Infinity : limit * (t.finalStop[0] + Math.random() * (t.finalStop[1] - t.finalStop[0])));
        const goalMs = (h.session.goal * 1000) / 60;
        for (;;) {
          h.auto(goalMs * (t.goalTry[0] + Math.random() * (t.goalTry[1] - t.goalTry[0])));
          while (!h.run.dead && h.session.doneAt < 0) await wait(100);
          if (h.session.doneAt >= 0) return;
          await wait(700 + Math.random() * 1500);
          h.press(4);
        }
      }, [limit, tune()]).catch((e) => log(name, 'runner:', e.message.split('\n')[0]));
      await page.waitForFunction(() => !document.querySelector('iframe.game-frame'), null, { timeout: 0 }).catch(() => {});
      continue;
    }
    try {
      const n = await (src.includes('/nut') ? solveNut(frame, delay) : src.includes('/jigsaw') ? solveJigsaw(frame, delay) : solveLiquid(frame, delay));
      log(name, 'solved in', n, 'moves');
    } catch (e) {
      log(name, 'round ended before solving:', e.message.split('\n')[0]);
    }
    await h.waitForElementState('hidden').catch(() => {});
    await page.waitForFunction(() => !document.querySelector('iframe.game-frame'), null, { timeout: 0 }).catch(() => {});
  }
}

await Promise.all(names.map((n, i) => bot(n, i).catch((e) => log(n, 'stopped:', e.message.split('\n')[0]))));
await browser.close();
