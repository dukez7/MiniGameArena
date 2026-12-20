// Sunset Drift page: embed-only controller. Runs this player's kart, replays the other racers as ghosts, draws via scene.ts.
import type { DiffKey } from '../liquid/core/types.ts';
import { isWatched, onHostMessage, sendLoaded, sendToHost, WATCH_SKIP_TICKS, WATCHED_SEND_MS, watchMode, watchPace } from '../shared/embed.ts';
import { followLang, t } from '../shared/i18n.ts';
import {
  advance, applyInput, autopilot, BOOST, BRAKE, createRun, DRIFT, EV_HIT, EV_HOLE, EV_WAVE, FREEZE, HOLE, HOP, LEFT, level,
  meteorStrikes, MISSILE, MISSILE_TICKS, RIGHT, EV_SWAP, PORT_TICKS, SWAP, swapCancelled, runOver, SENS, SHIELD, speed, standing, step, TICK_MS, TRAP, USE, VMAX, WARP, WAVE,
  wantsItem, type Ev, type Input, type Run,
} from './core/sim.ts';
import { CP, isSpace } from './core/track.ts';
import { loadMeshes, meshesReady } from './driver.ts';
import { keysFor } from './sculpt/keys.ts';
import { texKeys } from './coast/keys.ts';
import { loadTex, texReady } from './coast/load.ts';
import { TIERS } from './coast/tier.ts';
import { CAR_COLORS, DriftScene, type Pose } from './scene.ts';
import { sfx } from './sfx.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const debug = new URLSearchParams(location.search).has('debug');
const watching = watchMode();
const ui = {
  board: $('board'),
  lap: $('lap'),
  lapTime: $('lapTime'),
  pos: $('pos'),
  speed: $('speed'),
  charge: [...document.querySelectorAll<HTMLElement>('.charge i')],
  boostfx: $('boostfx'),
  item: $('item'),
  itemIcon: $('itemIcon'),
  warn: $('warn'),
  timer: $('timer'),
  finish: $('finish'),
  finPlace: $('finPlace'),
  finTime: $('finTime'),
  minimap: $<HTMLCanvasElement>('minimap'),
  itemBtn: $<HTMLButtonElement>('itemBtn'),
  lost: $('lost'),
  lostIn: $('lostIn'),
};
const view = new DriftScene($<HTMLCanvasElement>('stage'));

const ICONS: Record<number, string> = {
  [BOOST]: '<svg viewBox="0 0 24 24"><path fill="#ffd23f" stroke="#a8580f" d="M13 2 4 14h7l-1 8 9-12h-7z"/></svg>',
  [SHIELD]: '<svg viewBox="0 0 24 24"><path fill="#7fe0ff" stroke="#1f6f99" d="M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5z"/><path fill="none" stroke="#fff" d="M8 11l3 3 5-6"/></svg>',
  [MISSILE]: '<svg viewBox="0 0 24 24"><g transform="rotate(45 12 12)"><path fill="#ffb040" d="M10 18h4l-2 5z"/><path fill="#f4f1ea" stroke="#7a1616" d="M9 14l-3 4h3zM15 14l3 4h-3z"/><rect x="9" y="6" width="6" height="12" rx="2" fill="#f04848" stroke="#7a1616"/><path fill="#f4f1ea" stroke="#7a1616" d="M9 7q3-6 6 0z"/></g></svg>',
  [TRAP]: '<svg viewBox="0 0 24 24"><path fill="#2a1f3a" stroke="#0c0814" d="M12 3c3 5 6 8 6 12a6 6 0 0 1-12 0c0-4 3-7 6-12z"/><circle cx="10" cy="15" r="1.6" fill="#b89cff"/></svg>',
  [WARP]: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#3a2a7a" stroke="#b8a4ff" stroke-width="1.6"/><path fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" d="M12 6.5a5.5 5.5 0 1 1-5.2 3.7M12 9.5a2.5 2.5 0 1 1-2.3 1.6"/></svg>',
  [HOP]: '<svg viewBox="0 0 24 24"><path fill="#6fd6ff" d="M8 16q1 4 1.5 6 .5-2 1.5-6zM13 16q1 4 1.5 6 .5-2 1.5-6z"/><path fill="#e8f6ff" stroke="#2a6f99" stroke-linejoin="round" d="M12 2 6 9h3.5v7h5V9H18z"/></svg>',
  [FREEZE]: '<svg viewBox="0 0 24 24"><g stroke="#bff4ff" stroke-width="1.8" stroke-linecap="round"><path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7"/><path d="M9.5 3.5 12 6l2.5-2.5M9.5 20.5 12 18l2.5 2.5"/></g><circle cx="12" cy="12" r="2.2" fill="#5ab8ff"/></svg>',
  [HOLE]: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="12" rx="10" ry="4.5" fill="none" stroke="#c08aff" stroke-width="1.8" transform="rotate(-15 12 12)"/><circle cx="12" cy="12" r="4.6" fill="#0a0414" stroke="#ffd9a0" stroke-width="1.2"/></svg>',
  [SWAP]: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#4a2a8a" stroke="#d8b8ff" stroke-width="1.4"/><g fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path stroke="#ffd23f" d="M7 9.5h9l-2.5-2.5"/><path stroke="#7fe0ff" d="M17 14.5H8l2.5 2.5"/></g></svg>',
  [WAVE]: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" fill="#e8fbff"/><g fill="none" stroke="#35c8ff" stroke-width="1.8" stroke-linecap="round"><path d="M7 7.5a6.5 6.5 0 0 0 0 9M17 7.5a6.5 6.5 0 0 1 0 9"/><path d="M4 4.5a10.5 10.5 0 0 0 0 15M20 4.5a10.5 10.5 0 0 1 0 15" opacity=".6"/></g></svg>',
};
const ITEM_NAME: Record<number, 'drift.boost' | 'drift.shield' | 'drift.missile' | 'drift.trap' | 'drift.warp' | 'drift.hop' | 'drift.freeze' | 'drift.hole' | 'drift.wave' | 'drift.swap'> = {
  [BOOST]: 'drift.boost', [SHIELD]: 'drift.shield', [MISSILE]: 'drift.missile', [TRAP]: 'drift.trap',
  [WARP]: 'drift.warp', [HOP]: 'drift.hop', [FREEZE]: 'drift.freeze', [HOLE]: 'drift.hole', [WAVE]: 'drift.wave', [SWAP]: 'drift.swap',
};
/** Ticks the item roulette spins after a pickup. */
const ROULETTE = 50;

interface Ghost { run: Run; inputs: Input[]; applied: number; feedTick: number; pace: (clock: number, feed: number) => number; prev: Pose; at: number }

let diff: DiffKey = 'medium';
let seed = 0;
let goal = 1;
let loaded = false;
let names: string[] = [];
let mySlot = 0;
/** The room's event log: one array shared by every run on the page, changed in place. */
const events: Ev[] = [];
let run: Run | null = null;
let inputs: Input[] = [];
let prev: Pose = { x: 0, y: 0, hx: 1, hy: 0 };
const ghosts = new Map<number, Ghost>();
/** Slots in the order the scene was built with: [followed, ...ghosts]. */
let built: number[] = [];
/** `arena:loaded` waits until the karts are built, so the countdown never starts on an empty stage. */
let loadPending = false;
let startedAt = 0;
let started = false;
let stopped = false;
let finished = false;
let sent = 0;
let lastSendAt = 0;
/** Spectating: the watched player's judged tick and applied inputs. */
let feedTick = 0;
let pace = watchPace();
let applied = 0;
let autoUntil = -1;
let held = 0;
let touchKeys = 0;
// Fixed below the sim default (5): 5 felt too twitchy, and the in-game slider is gone.
const sens = 3;
/** Restarts a one-shot CSS animation on `el`. */
function bump(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}
const seen = { portFrom: -1, portedAt: -1, scrape: 0, warp: -1, frozen: false, lost: false, hole: -1, wave: -1, meteor: -1, jump: -1, land: -1, place: 0, lap: 0, boost: -1, wall: -1, hit: -1, block: -1, laps: 0, lv: 0, crates: 0, used: 0, item: -1, warn: -1, roll: 0 };

const snap = (r: Run): Pose => ({ x: r.x, y: r.y, hx: r.hx, hy: r.hy, air: r.air });
function lerp(a: Pose, b: Pose, k: number): Pose {
  // A warp or a respawn moves the kart in one tick: no sliding across the gap.
  if (Math.abs(b.x - a.x) + Math.abs(b.y - a.y) > 6) return b;
  const hx = a.hx + (b.hx - a.hx) * k;
  const hy = a.hy + (b.hy - a.hy) * k;
  const l = Math.hypot(hx, hy) || 1;
  // A landing snaps to the road: easing the last airborne height down would sink the kart into it.
  const air = b.air ? (a.air ?? 0) + (b.air - (a.air ?? 0)) * k : 0;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, hx: hx / l, hy: hy / l, air };
}
function formatTime(ms: number): string {
  const tenths = Math.floor(ms / 100);
  return `${String(Math.floor(tenths / 600)).padStart(2, '0')}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')}.${tenths % 10}`;
}

function load(d: DiffKey, s: number, g: number): void {
  [diff, seed, goal] = [d, s, Math.max(1, g)];
  loaded = true;
  events.length = 0;
  ghosts.clear();
  built = [];
  started = stopped = finished = false;
  sent = 0;
  feedTick = 0;
  applied = 0;
  pace = watchPace();
  autoUntil = -1;
  ui.board.classList.remove('cine');
  ui.finish.hidden = true;
  sfx.music(isSpace(d, s) ? 'space' : 'coast');
  loadPending = true;
  fresh();
}

/** A new run for this page's slot (before the start, or when the roster names another slot). */
function fresh(): void {
  run = createRun(diff, seed, goal, mySlot, events);
  inputs = watching ? [] : [[0, SENS + sens]];
  if (!watching) applyInput(run, SENS + sens);
  prev = snap(run);
  Object.assign(seen, { portFrom: -1, portedAt: -1, warp: -1, lost: false, frozen: false, boost: -1, wall: -1, hit: -1, block: -1, laps: 0, lv: 0, crates: 0, used: 0, item: -1, warn: -1 });
  build();
}

/** (Re)builds the scene when the racers on screen change. */
function build(): void {
  if (!run) return;
  const others = names.map((_, slot) => slot).filter((s) => s !== mySlot);
  const want = [mySlot, ...others];
  const keys = keysFor(want), texs = run.track.space ? [] : texKeys(TIERS[view.tier].tex);
  if (!meshesReady(keys) || !texReady(texs)) return waitMeshes(keys, texs);
  if (want.join() === built.join()) return;
  built = want;
  view.setTrack(run.track, want.map((slot) => ({ slot, name: names[slot] })));
  if (loadPending) {
    loadPending = false;
    sendLoaded();
  }
}

let waiting = false;
/** Builds once the driver meshes and coast textures are in; a failed fetch retries. */
function waitMeshes(keys: string[], texs: string[]): void {
  if (waiting) return;
  waiting = true;
  Promise.all([loadMeshes(keys), loadTex(texs)]).then(
    () => { waiting = false; built = []; build(); },
    () => { waiting = false; setTimeout(build, 2000); },
  );
}

function ghostOf(slot: number): Ghost {
  let g = ghosts.get(slot);
  if (!g) {
    const r = createRun(diff, seed, goal, slot, events);
    g = { run: r, inputs: [], applied: 0, feedTick: 0, pace: watchPace(), prev: snap(r), at: 0 };
    ghosts.set(slot, g);
  }
  return g;
}

/** A new event log: runs that already went past the first change replay from the start with it. */
function setEvents(next: number[][]): void {
  let i = 0;
  while (i < events.length && i < next.length && events[i].join() === next[i].join()) i++;
  if (i === events.length && i === next.length) return;
  const from = Math.min(events[i]?.[0] ?? Infinity, next[i]?.[0] ?? Infinity);
  events.splice(0, Infinity, ...next);
  if (run && run.tick >= from) {
    const idx = watching ? applied : inputs.length;
    run = replay0(run, inputs.slice(0, idx));
  }
  for (const g of ghosts.values()) {
    if (g.run.tick < from) continue;
    g.run = replay0(g.run, g.inputs.slice(0, g.applied));
  }
}
/** The same run rebuilt from tick 0 with `log`, back to where it was. */
function replay0(r: Run, log: Input[]): Run {
  const n = createRun(r.diff, r.seed, r.goal, r.slot, events);
  advance(n, log, 0, r.tick);
  return n;
}

function start(elapsed = 0): void {
  if (!run || started) return;
  started = true;
  startedAt = performance.now() - elapsed;
}

function stop(): void {
  stopped = true;
  flush(true);
}

function press(action: number): void {
  const r = run;
  if (!r || !started || stopped || watching || runOver(r)) return;
  if (action === r.keys && action <= 15) return;
  inputs.push([r.tick, action]);
  applyInput(r, action);
  if (action === USE || action >= SENS) flush(true);
}

function flush(force = false): void {
  if (watching || !run) return;
  const now = performance.now();
  const watched = isWatched();
  if (!force && ((inputs.length === sent && !watched) || now - lastSendAt < (watched ? WATCHED_SEND_MS : 250))) return;
  sent = inputs.length;
  lastSendAt = now;
  sendToHost({ type: 'arena:progress', moves: inputs, tick: run.tick });
}

const keyMask = () => held | touchKeys;

/** Steps this page's kart (or the watched one) and the ghosts to the clock. */
function update(now: number): number {
  const r = run!;
  const clock = (now - startedAt) / TICK_MS;
  let at = clock;
  if (watching) {
    const target = pace(clock, feedTick);
    const whole = Math.floor(target);
    if (whole - r.tick > WATCH_SKIP_TICKS) applied = advance(r, inputs, applied, whole - 1);
    while (r.tick < whole && !runOver(r)) {
      prev = snap(r);
      applied = advance(r, inputs, applied, r.tick + 1);
    }
    at = target;
  } else {
    const target = Math.floor(clock);
    while (r.tick < target && !runOver(r)) {
      if (r.tick < autoUntil) {
        press(autopilot(r));
        if (wantsItem(r)) press(USE);
      } else press(keyMask());
      prev = snap(r);
      step(r);
      // A swap pickup gets an input at its tick, so the server sees it at once and can reroll it for the leader.
      if (r.item === SWAP && r.itemAt === r.tick) press(SENS + r.sens);
    }
    if (runOver(r) && !finished) sendToHost({ type: 'arena:finish', moves: inputs });
    else flush();
  }
  for (const g of ghosts.values()) {
    const target = g.pace(clock, g.feedTick);
    g.at = target;
    const whole = Math.floor(target);
    if (whole - g.run.tick > WATCH_SKIP_TICKS) g.applied = advance(g.run, g.inputs, g.applied, whole - 1);
    while (g.run.tick < whole && !runOver(g.run)) {
      g.prev = snap(g.run);
      g.applied = advance(g.run, g.inputs, g.applied, g.run.tick + 1);
    }
  }
  return at;
}

// ---------------------------------------------------------------- HUD
const mm = ui.minimap.getContext('2d')!;
function minimap(r: Run): void {
  const tr = r.track;
  let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < tr.n; i++) {
    x0 = Math.min(x0, tr.x[i]);
    x1 = Math.max(x1, tr.x[i]);
    y0 = Math.min(y0, tr.y[i]);
    y1 = Math.max(y1, tr.y[i]);
  }
  const sc = 290 / Math.max(x1 - x0, y1 - y0);
  const mx = (x: number) => 170 + (x - (x0 + x1) / 2) * sc;
  const my = (y: number) => 170 - (y - (y0 + y1) / 2) * sc;
  mm.clearRect(0, 0, 340, 340);
  mm.lineJoin = 'round';
  mm.beginPath();
  for (let i = 0; i <= tr.n; i++) mm.lineTo(mx(tr.x[i % tr.n]), my(tr.y[i % tr.n]));
  mm.lineWidth = 16;
  mm.strokeStyle = 'rgba(40, 22, 30, 0.55)';
  mm.stroke();
  mm.lineWidth = 6;
  mm.strokeStyle = 'rgba(255, 240, 225, 0.9)';
  mm.stroke();
  const dot = (q: Run, big: boolean) => {
    mm.fillStyle = '#' + CAR_COLORS[q.slot % CAR_COLORS.length].toString(16).padStart(6, '0');
    mm.strokeStyle = '#fff';
    mm.lineWidth = big ? 4 : 2;
    mm.beginPath();
    mm.arc(mx(q.x), my(q.y), big ? 12 : 8, 0, Math.PI * 2);
    mm.fill();
    mm.stroke();
  };
  for (const g of ghosts.values()) if (g.run.tick > 0) dot(g.run, false);
  dot(r, true);
}

function hud(r: Run, now: number): void {
  const lap = Math.min(r.goal, Math.floor(r.cp / CP) + 1);
  ui.lap.innerHTML = `${lap}<i>/${r.goal}</i>`;
  ui.lapTime.textContent = formatTime((r.tick - (r.lapTicks.at(-1) ?? 0)) * TICK_MS);
  const mine = standing(r);
  const racers = Math.max(names.length, ghosts.size + 1);
  const place = 1 + [...ghosts.values()].filter((g) => standing(g.run) > mine).length;
  ui.pos.innerHTML = `${place}<i>/${racers}</i>`;
  if (place !== seen.place) {
    seen.place = place;
    bump(ui.pos.parentElement!, 'bump');
  }
  if (lap !== seen.lap) {
    seen.lap = lap;
    bump(ui.lap.parentElement!, 'bump');
  }
  const v = speed(r);
  ui.speed.textContent = String(Math.round(v * 60 * 3.6 * 1.5));
  const lv = r.drift ? level(r.charge) : 0;
  ui.charge.forEach((el, i) => el.classList.toggle('on', i < lv));
  ui.boostfx.classList.toggle('on', r.boost > 0);
  minimap(r);

  // Item slot: a roulette right after a pickup, then the item.
  const rolling = r.item && r.tick - r.itemAt < ROULETTE;
  const pool = r.track.space ? [WARP, HOP, FREEZE, HOLE, WAVE, SWAP] : [BOOST, SHIELD, MISSILE, TRAP, SWAP];
  const shown = rolling ? pool[Math.floor(now / 70) % pool.length] : r.item;
  ui.item.classList.toggle('full', !!r.item);
  ui.item.classList.toggle('rolling', !!rolling);
  ui.itemIcon.innerHTML = shown ? ICONS[shown] : '';
  ui.item.title = r.item && !rolling ? t(ITEM_NAME[r.item]) : '';
  ui.itemBtn.disabled = !r.item || watching;
  if (rolling && now - seen.roll > 70) {
    seen.roll = now;
    sfx.roll();
  }
  if (r.item && !rolling && seen.item !== r.itemAt) {
    seen.item = r.itemAt;
    sfx.item();
  }

  // Floating off the deck: the respawn count, over a dark vignette.
  ui.lost.hidden = !(r.lost > 0) || runOver(r);
  if (r.lost > 0) ui.lostIn.textContent = t('drift.respawn', { n: Math.max(1, Math.ceil(r.lost / 60)) });

  const swap = r.events.find((e) => e[1] === EV_SWAP && e[3] === r.slot && e[0] > r.tick && e[0] - r.tick <= PORT_TICKS && !swapCancelled(e, r.events));
  const incoming = swap ?? r.events.find((e) => e[1] === EV_HIT && e[3] === r.slot && e[0] > r.tick && e[0] - r.tick <= MISSILE_TICKS);
  ui.warn.hidden = !incoming || runOver(r);
  ui.warn.textContent = t(swap ? 'drift.swapWarn' : 'drift.incoming');
  ui.warn.classList.toggle('swap', !!swap);
  if (incoming && seen.warn !== incoming[0]) {
    seen.warn = incoming[0];
    sfx.warn();
  }
}

/** Sounds for what changed in the followed run. */
function sounds(r: Run): void {
  const once = (k: 'boost' | 'hit' | 'block' | 'jump' | 'land' | 'warp' | 'portFrom' | 'portedAt', at: number, play: () => void) => {
    if (at === seen[k]) return;
    seen[k] = at;
    if (at >= 0) play();
  };
  once('boost', r.boostAt, sfx.boost);
  // A fresh hit clangs by the speed; staying against the barrier only grinds.
  if (r.wallAt >= 0 && r.wallAt !== seen.wall) {
    const v = speed(r) / VMAX;
    if (seen.wall < 0 || r.wallAt - seen.wall > 12) sfx.wall(v, r.track.space);
    else if (performance.now() - seen.scrape > 180) {
      seen.scrape = performance.now();
      sfx.scrape(v, r.track.space);
    }
    seen.wall = r.wallAt;
  }
  once('hit', r.hitAt, sfx.hit);
  once('block', r.blockAt, sfx.block);
  once('jump', r.jumpAt, sfx.jump);
  once('land', r.landAt, sfx.land);
  const laps = r.lapTicks.length;
  if (laps > seen.laps && !runOver(r)) sfx.lap();
  seen.laps = laps;
  const lv = r.drift ? level(r.charge) : 0;
  if (lv > seen.lv) sfx.charge(lv);
  seen.lv = lv;
  const crates = r.cratesGone.filter(Boolean).length;
  if (crates > seen.crates) sfx.crate();
  seen.crates = crates;
  if (r.used.length > seen.used) (r.used.at(-1)!.item === MISSILE ? sfx.missile : sfx.use)();
  seen.used = r.used.length;
  once('warp', r.warpAt, sfx.warp);
  once('portFrom', r.portFrom, sfx.portIn);
  once('portedAt', r.portedAt, sfx.portOut);
  const lost = r.lost > 0;
  if (lost !== seen.lost) (lost ? sfx.lost : sfx.respawn)();
  seen.lost = lost;
  const frozen = r.frozen > 0;
  if (frozen && !seen.frozen) sfx.freeze();
  seen.frozen = frozen;
  // Black holes, shockwaves and meteors that go off within earshot.
  const near = (x: number, y: number) => (x - r.x) ** 2 + (y - r.y) ** 2 < 45 * 45;
  for (const e of r.events) {
    if (e[0] !== r.tick || !near(e[4] / 10, e[5] / 10)) continue;
    if (e[1] === EV_HOLE && seen.hole !== e[0]) {
      seen.hole = e[0];
      sfx.hole();
    } else if (e[1] === EV_WAVE && seen.wave !== e[0]) {
      seen.wave = e[0];
      sfx.wave();
    }
  }
  const tr = r.track;
  for (const m of tr.meteors) {
    if (!meteorStrikes(m, r.tick) || seen.meteor === r.tick || !near(tr.x[m.i], tr.y[m.i])) continue;
    seen.meteor = r.tick;
    sfx.meteor();
  }
}

function finishBanner(r: Run, now: number): void {
  finished = true;
  view.finish(now);
  ui.board.classList.add('cine');
  const mine = standing(r);
  ui.finPlace.innerHTML = `${1 + [...ghosts.values()].filter((g) => standing(g.run) > mine).length}<i>/${Math.max(names.length, ghosts.size + 1)}</i>`;
  ui.finTime.textContent = formatTime(r.doneAt * TICK_MS);
  ui.finish.hidden = false;
  sfx.goal();
}

// ---------------------------------------------------------------- input
const KEYS: Record<string, number> = {
  ArrowLeft: LEFT, KeyA: LEFT, ArrowRight: RIGHT, KeyD: RIGHT, ArrowDown: BRAKE, KeyS: BRAKE,
  ShiftLeft: DRIFT, ShiftRight: DRIFT, Space: DRIFT,
};
const USE_KEYS = new Set(['KeyE', 'Enter', 'NumpadEnter', 'ArrowUp', 'KeyW']);
window.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).closest?.('input')) return;
  const k = KEYS[e.code];
  if (k) {
    e.preventDefault();
    held |= k;
  } else if (USE_KEYS.has(e.code) && !e.repeat) {
    e.preventDefault();
    press(USE);
  }
});
window.addEventListener('keyup', (e) => {
  const k = KEYS[e.code];
  if (k) held &= ~k;
});
window.addEventListener('blur', () => (held = 0));

// Touch: the stick steers (and brakes when pulled down), DRIFT is held, ITEM fires.
const stick = $('stick');
const knob = stick.querySelector('i')!;
let stickId = -1;
function steerFrom(e: PointerEvent): void {
  const b = stick.getBoundingClientRect();
  const dx = Math.max(-1, Math.min(1, (e.clientX - b.left - b.width / 2) / (b.width / 2)));
  const dy = Math.max(-1, Math.min(1, (e.clientY - b.top - b.height / 2) / (b.height / 2)));
  knob.style.transform = `translate(${dx * 38}px, ${dy * 38}px)`;
  touchKeys = (touchKeys & DRIFT) | (dx < -0.25 ? LEFT : dx > 0.25 ? RIGHT : 0) | (dy > 0.6 ? BRAKE : 0);
}
stick.addEventListener('pointerdown', (e) => {
  stickId = e.pointerId;
  stick.setPointerCapture(e.pointerId);
  steerFrom(e);
});
stick.addEventListener('pointermove', (e) => e.pointerId === stickId && steerFrom(e));
const release = (e: PointerEvent) => {
  if (e.pointerId !== stickId) return;
  stickId = -1;
  knob.style.transform = '';
  touchKeys &= DRIFT;
};
stick.addEventListener('pointerup', release);
stick.addEventListener('pointercancel', release);
const driftBtn = $('driftBtn');
driftBtn.addEventListener('pointerdown', (e) => {
  driftBtn.setPointerCapture(e.pointerId);
  touchKeys |= DRIFT;
  driftBtn.classList.add('on');
});
for (const ev of ['pointerup', 'pointercancel'] as const) {
  driftBtn.addEventListener(ev, () => {
    touchKeys &= ~DRIFT;
    driftBtn.classList.remove('on');
  });
}
ui.itemBtn.addEventListener('pointerdown', () => press(USE));


// ---------------------------------------------------------------- frame
function frame(now: number): void {
  const r = run;
  if (r) {
    let at = r.tick;
    if (started && !stopped) at = update(now);
    const me = run!;
    const k = started && !stopped && !runOver(me) ? Math.max(0, Math.min(1, at - me.tick)) : 1;
    const others = built.slice(1).map((slot) => {
      const g = ghostOf(slot);
      return { pose: lerp(g.prev, snap(g.run), Math.max(0, Math.min(1, g.at - g.run.tick))), run: g.run };
    });
    if (runOver(me) && !ui.board.classList.contains('cine')) finishBanner(me, now);
    view.render({ pose: lerp(prev, snap(me), k), run: me }, others, now, at);
    hud(me, now);
    sounds(me);
    sfx.drive(speed(me) / VMAX, me.drift !== 0, me.offroad, !started || stopped || runOver(me));
    ui.timer.textContent = formatTime(started ? (runOver(me) ? me.doneAt : me.tick) * TICK_MS : 0);
  }
  requestAnimationFrame(frame);
}

followLang();
if (watching) ui.board.classList.add('spectate');
onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.diff, m.seed, m.goal);
  else if (m.type === 'arena:start') start(m.elapsed);
  else if (m.type === 'arena:stop') stop();
  else if (m.type === 'arena:roster') {
    names = m.names;
    const slot = Math.max(0, m.me);
    if (loaded && slot !== mySlot && !started) {
      mySlot = slot;
      fresh();
    } else {
      mySlot = slot;
      build();
    }
  } else if (m.type === 'arena:ghost' && loaded && m.slot !== mySlot) {
    const g = ghostOf(m.slot);
    if (m.from > g.inputs.length) return;
    g.inputs.splice(Math.max(m.from, g.applied), Infinity, ...m.moves.slice(Math.max(0, g.applied - m.from)));
    g.feedTick = m.tick;
  } else if (m.type === 'arena:events' && loaded) setEvents(m.events);
  else if (m.type === 'arena:feed' && watching && m.from <= inputs.length) {
    inputs.splice(Math.max(m.from, applied), Infinity, ...m.moves.slice(Math.max(0, applied - m.from)));
    feedTick = m.tick;
  }
}, { manualLoaded: true });
requestAnimationFrame(frame);
sendToHost({ type: 'arena:ready' });

if (debug) {
  Object.assign(window, {
    __drift: {
      get run() {
        return run;
      },
      get started() {
        return started;
      },
      get ghosts() {
        return ghosts;
      },
      /** Let the autopilot drive for `ms` from now (Infinity: for good). */
      auto(ms = Infinity) {
        autoUntil = run ? run.tick + Math.floor(ms / TICK_MS) : 0;
      },
      press,
      view,
    },
  });
}
