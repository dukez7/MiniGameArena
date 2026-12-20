import { DIFFS, GAMES, hostGoal, watchable, type DiffKey, type GameId, type Move } from '../games/registry.ts';
import { NUT_COLORS } from '../games/nut/render/palette.ts';
import { isSpace } from '../games/drift/core/track.ts';
import { lobbyKeys, meshUrl } from '../games/drift/sculpt/keys.ts';
import { texKeys, texUrl } from '../games/drift/coast/keys.ts';
import { deviceTier, TIERS } from '../games/drift/coast/tier.ts';
import { cssColor, PALETTE } from '../games/liquid/render/palette.ts';
import { beep, music, musicVol, muted, setMusicVolume, toggleMute } from './audio.ts';
import { GameFrame } from './frame.ts';
import { LIMITS, type Params, type PlayerView, type RoomView, type RoundSpec } from './net/protocol.ts';
import { RoomClient } from './net/room.ts';
import { inDiscord, startDiscord, type DiscordLaunch } from './discord.ts';
import { applyStatic, lang, onLang, setLang, t, tr, type Key } from '../games/shared/i18n.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = {
  home: $('home'),
  nameInput: $<HTMLInputElement>('nameInput'),
  btnCreate: $<HTMLButtonElement>('btnCreate'),
  joinForm: $<HTMLFormElement>('joinForm'),
  codeInput: $<HTMLInputElement>('codeInput'),
  lobby: $('lobby'),
  roomCode: $<HTMLButtonElement>('roomCode'),
  photoInput: $<HTMLInputElement>('photoInput'),
  btnLeave: $<HTMLButtonElement>('btnLeave'),
  btnLeaveArena: $<HTMLButtonElement>('btnLeaveArena'),
  playerCount: $('playerCount'),
  hostRow: $<HTMLUListElement>('hostRow'),
  players: $<HTMLOListElement>('players'),
  rounds: $<HTMLOListElement>('rounds'),
  btnAddRound: $<HTMLButtonElement>('btnAddRound'),
  btnAddBot: $<HTMLButtonElement>('btnAddBot'),
  finalists: $<HTMLSelectElement>('finalists'),
  lobbyHint: $('lobbyHint'),
  btnStart: $<HTMLButtonElement>('btnStart'),
  arena: $('arena'),
  roundTitle: $('roundTitle'),
  roundSub: $('roundSub'),
  roundDots: $('roundDots'),
  banner: $('banner'),
  timeLeft: $('timeLeft'),
  finishedCount: $('finishedCount'),
  colorsBox: $('colorsBox'),
  colorsCount: $('colorsCount'),
  chips: $('chips'),
  howto: $('howto'),
  stage: $('stage'),
  stageMsg: $('stageMsg'),
  watchLoad: $('watchLoad'),
  winCard: $('winCard'),
  watchBar: $('watchBar'),
  eyes: $('eyes'),
  confettiRain: $('confettiRain'),
  countdown: $('countdown'),
  ranking: $('ranking'),
  rankingTitle: $('rankingTitle'),
  rankList: $<HTMLOListElement>('rankList'),
  rankingFoot: $('rankingFoot'),
  toast: $('toast'),
  btnSound: $('btnSound'),
  btnLang: $('btnLang'),
  soundPop: $('soundPop'),
  musicVol: $<HTMLInputElement>('musicVol'),
  btnMute: $('btnMute'),
  lobbyActions: $('lobbyActions'),
  arenaActions: $('arenaActions'),
};

// ---------------------------------------------------------------- helpers
const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function formatTime(ms: number): string {
  const t = Math.max(0, ms);
  const m = Math.floor(t / 60000);
  const s = Math.floor((t % 60000) / 1000);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${Math.floor((t % 1000) / 100)}`;
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

let toastTimer = 0;
/** The toast and home error as a key and params, so a language switch can redo them. */
type Shown = { key: string | undefined; p?: Params } | null;
let toastMsg: Shown = null;
let homeMsg: Shown = null;
/** Home screen errors are a popup (a red line under the buttons was easy to miss); no key closes it. */
const noticeDlg = document.getElementById('notice') as HTMLDialogElement;
noticeDlg.addEventListener('close', () => (homeMsg = null)); // dismissed: a language switch must not reopen it
function homeErr(key: string | undefined, p?: Params): void {
  homeMsg = key ? { key, p } : null;
  if (!key) {
    if (noticeDlg.open) noticeDlg.close();
    return;
  }
  const busy = key === 'err.inProgress';
  const title = $('noticeTitle');
  title.hidden = !busy;
  title.textContent = busy ? t('busy.title') : '';
  // In Discord the room belongs to the voice channel, so say that and how to get in later.
  $('noticeBody').textContent = busy && inDiscord ? t('busy.body') : tr(key, p);
  if (!noticeDlg.open) noticeDlg.showModal();
}
function toast(key: string | undefined, p?: Params): void {
  toastMsg = { key, p };
  el.toast.textContent = tr(key, p);
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.toast.classList.remove('show'), 2600);
}

const store = {
  get playerId(): string {
    let id = localStorage.getItem('arena.playerId');
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem('arena.playerId', id);
    }
    return id;
  },
  get secret(): string {
    let s = localStorage.getItem('arena.secret');
    if (!s) {
      s = crypto.randomUUID();
      localStorage.setItem('arena.secret', s);
    }
    return s;
  },
  get name(): string {
    return localStorage.getItem('arena.name') ?? '';
  },
  set name(v: string) {
    localStorage.setItem('arena.name', v);
  },
};

const room = new RoomClient();
room.onState = (s) => frame.state(s);
room.onFeed = (m) => {
  if (frame.key.endsWith(`:watch:${m.id}`)) frame.feed(m.from, m.moves, m.tick);
};
room.onPointer = (m) => {
  if (frame.key.endsWith(`:watch:${m.id}`)) frame.pointer(m.p);
};
const worldRound = () => room.room && frame.round(`${room.room.code}:${room.room.round}:${room.room.seed}`);
room.onGhost = (m) => {
  worldRound();
  frame.ghost(m.slot, m.from, m.moves, m.tick);
};
room.onEvents = (events) => {
  worldRound();
  frame.events(events);
};
/** This player's latest move list for the loaded frame, replayed to light each finished colour. */
let mine: { key: string; moves: Move[] } = { key: '', moves: [] };
const frame = new GameFrame(el.stage, (m) => {
  if (m.type === 'arena:input') return room.send({ t: 'input', dir: m.dir, dash: m.dash });
  if (m.type === 'arena:pointer') return room.send({ t: 'pointer', p: m.p });
  if (m.type === 'arena:loaded') {
    el.watchLoad.hidden = true;
    // A spectator's frame is not in the race: the server waits only for racers.
    return frame.key.includes(':watch:') ? undefined : room.send({ t: 'loaded' });
  }
  if (m.type !== 'arena:ready') mine = { key: frame.key, moves: m.moves };
  if (m.type === 'arena:progress') room.send({ t: 'progress', moves: m.moves, ...(m.tick !== undefined ? { tick: m.tick } : {}) });
  else if (m.type === 'arena:finish') {
    finishedAt = Date.now();
    room.send({ t: 'finish', moves: m.moves });
  }
});

// Jigsaw on a landscape screen: the game's tray fills the right column between the round info and the ranking.
const arenaBar = el.arena.querySelector<HTMLElement>('.bar')!;
const landscape = matchMedia('(orientation: landscape)');
const JIG_GAP = 14; // .arena.jig .arena-grid gap
function placeTray(): void {
  if (!el.arena.classList.contains('jig') || !landscape.matches) return frame.tray({ x: 0, y: 0, w: 0, h: 0 });
  const s = el.stage.getBoundingClientRect(), b = arenaBar.getBoundingClientRect(), k = el.ranking.getBoundingClientRect();
  const y = b.bottom - s.top + JIG_GAP;
  frame.tray({ x: Math.round(b.left - s.left), y: Math.round(y), w: Math.round(b.width), h: Math.round(k.top - s.top - JIG_GAP - y) });
}
const trayWatch = new ResizeObserver(placeTray);
for (const n of [el.stage, arenaBar, el.ranking]) trayWatch.observe(n);

/** The level's colour ids (palette indexes, not 0..n-1), each flagged once this player has completed it from the
 *  replayed moves. The level is cached: generating it runs a solver. */
let level: { key: string; state: number[][]; cap: number } = { key: '', state: [], cap: 0 };
function colorsDone(key: string, game: 'liquid' | 'nut', diff: DiffKey, seed: number, finished: boolean): [number, boolean][] {
  const def = GAMES[game];
  if (level.key !== key) level = { key, ...def.create(diff, seed) };
  const state = level.state.map((s) => s.slice());
  if (mine.key === key) for (const m of mine.moves) def.apply(state, m, level.cap);
  const lit = new Set(state.filter((s) => s.length > 0 && def.doneCount([s], level.cap)).map((s) => s[0]));
  return [...new Set(level.state.flat())].sort((a, b) => a - b).map((c) => [c, finished || lit.has(c)]);
}
const me = (r: RoomView) => r.players.find((p) => p.id === store.playerId);
const isHost = (r: RoomView) => r.hostId === store.playerId;
/** Jigsaw: the round's uploaded photo, or the sample picture. */
const photoUrl = (code: string, s: RoundSpec) => (s.game !== 'jigsaw' ? '' : s.image ? `/api/room/${code}/images/${s.image}` : '/thumbs/liquid.jpg');
const gameTag = (g: GameId) => t(`tag.${GAMES[g].kind}`);
const thumb = (g: GameId, w: number) => `<img src="/thumbs/${g}.jpg" alt="" width="${w}" height="${(w * 5) / 8}" />`;
const keys = (...k: string[]) => k.map((x) => `<kbd>${x}</kbd>`).join('');
/** Mouse, touch and on-screen buttons: drawn apart from keyboard keys. */
const taps = (...k: string[]) => k.map((x) => `<kbd class="tap">${x}</kbd>`).join('');
const UNDO_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
const RESTART_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>';
/** The arena panel's how-to-play: one row per basic control. */
function howto(game: GameId, oneLife: boolean): string {
  const row = (label: Key, chips: string, hint?: Key) => `<li><b>${t(label)}</b>${chips}${hint ? `<small>${t(hint)}</small>` : ''}</li>`;
  const click = taps(t('howto.click'));
  const rows: Record<GameId, string[]> = {
    liquid: [row('howto.pick', click), row('howto.pour', click, 'howto.otherTube'), row('g.undo', keys('Z') + taps(UNDO_ICON)), row('g.restart', keys('R') + taps(RESTART_ICON))],
    nut: [row('howto.pick', click), row('howto.shift', click, 'howto.otherBolt'), row('g.undo', taps(UNDO_ICON)), row('g.restart', taps(RESTART_ICON))],
    runner: [row('guide.jump', keys('Space', '↑'), 'guide.jumpHint'), row('guide.duck', keys('Ctrl', '↓')), ...(oneLife ? [] : [row('howto.rerun', keys('R', 'Enter'), 'howto.afterFall')])],
    whack: [row('howto.smash', click, 'howto.onRat')],
    sumo: [row('guide.move', keys('WASD', '←↑↓→')), row('howto.dash', keys('Space'))],
    jigsaw: [row('howto.place', taps(t('howto.drag')), 'howto.toFrame')],
    stack: [row('guide.move', keys('←', '→')), row('guide.rotate', keys('↑')), row('howto.soft', keys('↓')), row('howto.hard', keys('Space'))],
    hook: [row('hook.fire', keys('Space', '↓') + click), row('hook.cut', keys('↑'), 'hook.cutHint')],
    drift: [row('drift.steer', keys('←', '→')), row('drift.drift', keys('Shift')), row('drift.brake', keys('↓')), row('drift.item', keys('E'))],
    tower: [row('tower.drop', keys('Space') + click, 'tower.dropHint'), ...(oneLife ? [] : [row('tower.rebuild', keys('R'), 'tower.afterMiss')])],
  };
  return rows[game].join('');
}
/** Controls shown on the runner's countdown screen. */
const runnerGuide = (final: boolean) => `<div class="cd-guide">
  <div class="cd-key"><span><kbd>Space</kbd><kbd>↑</kbd><kbd>${t('guide.tap')}</kbd><kbd class="ic">▲</kbd></span><b>${t('guide.jump')}</b><em>${t('guide.jumpHint')}</em></div>
  <div class="cd-key"><span><kbd>Ctrl</kbd><kbd>↓</kbd><kbd>${t('guide.swipe')}</kbd><kbd class="ic">▼</kbd></span><b>${t('guide.duck')}</b><em>${t('guide.duckHint')}</em></div>
  <p>${t(final ? 'runner.finalRule' : 'runner.goalRule')}</p>
</div>`;
/** Controls shown on Rat Smash's countdown screen. */
const whackGuide = (goal: number, bombs: boolean) => `<div class="cd-guide">
  <div class="cd-key"><span><kbd>${t('guide.tap')}</kbd><kbd>click</kbd></span><b>${t('guide.smash')}</b><em>${t('guide.smashHint')}</em></div>
  ${bombs ? `<div class="cd-key"><span><kbd>${t('guide.bomb')}</kbd></span><b>${t('guide.avoid')}</b><em>${t('guide.bombHint')}</em></div>` : ''}
  <p>${t('guide.goal', { n: goal })}</p>
</div>`;
/** Controls shown on Neon Bumpers' countdown screen. */
const sumoGuide = () => `<div class="cd-guide">
  <div class="cd-key"><span><kbd>WASD</kbd><kbd>←↑→↓</kbd><kbd>${t('guide.drag')}</kbd></span><b>${t('guide.move')}</b><em>${t('guide.moveHint')}</em></div>
  <div class="cd-key"><span><kbd>Space</kbd><kbd>${t('sumo.dash')}</kbd></span><b>${t('guide.dash')}</b><em>${t('guide.dashHint')}</em></div>
  <p>${t('sumo.rule')}</p>
</div>`;
/** Controls shown on Block Drop's countdown screen. */
const stackGuide = (goal: number) => `<div class="cd-guide">
  <div class="cd-key"><span><kbd>←</kbd><kbd>→</kbd><kbd class="ic">◀</kbd><kbd class="ic">▶</kbd></span><b>${t('guide.move')}</b></div>
  <div class="cd-key"><span><kbd>↑</kbd><kbd class="ic">⟳</kbd></span><b>${t('guide.rotate')}</b><em>${t('guide.rotateHint')}</em></div>
  <div class="cd-key"><span><kbd>↓</kbd><kbd>Space</kbd></span><b>${t('guide.drop')}</b><em>${t('guide.dropHint')}</em></div>
  <p>${t('guide.goal', { n: goal })} ${t('stack.rule')}</p>
</div>`;
/** Controls shown on Gold Claw's countdown screen. */
const hookGuide = (goal: number) => `<div class="cd-guide">
  <div class="cd-key"><span><kbd>Space</kbd><kbd>↓</kbd><kbd>${t('guide.tap')}</kbd></span><b>${t('hook.fire')}</b><em>${t('hook.fireHint')}</em></div>
  <div class="cd-key"><span><kbd>↑</kbd><kbd class="ic">✂</kbd></span><b>${t('hook.cut')}</b><em>${t('hook.cutHint')}</em></div>
  <p>${t('guide.goal', { n: goal })} ${t('hook.rule')}</p>
</div>`;
/** Controls shown on Sky Tower's countdown screen. */
const towerGuide = (goal: number) => `<div class="cd-guide">
  <div class="cd-key"><span><kbd>Space</kbd><kbd>${t('guide.tap')}</kbd></span><b>${t('tower.drop')}</b><em>${t('tower.dropHint')}</em></div>
  ${goal ? `<div class="cd-key"><span><kbd>R</kbd><kbd class="ic">⟳</kbd></span><b>${t('tower.rebuild')}</b><em>${t('tower.afterMiss')}</em></div>` : ''}
  <p>${goal ? `${t('tower.goalLine', { n: goal })} ${t('tower.rule')}` : t('tower.finalRule')}</p>
</div>`;
/** Neon Bumpers: the server runs one match for the whole room; everyone in the room watches it live. */
const isFight = (r: RoomView) => r.round >= 0 && GAMES[r.rounds[r.round].game].kind === 'fight';
/** Timed round (Neon Runner, Rat Smash): the server replays an input log live instead of a move list. */
const isTimed = (r: RoomView) => r.round >= 0 && GAMES[r.rounds[r.round].game].kind === 'survival';
const isRunner = (r: RoomView) => r.round >= 0 && r.rounds[r.round].game === 'runner';
const isStack = (r: RoomView) => r.round >= 0 && r.rounds[r.round].game === 'stack';
/** Sunset Drift's countdown: a start-light gantry (the last 5 s light up red, then all green) and the keys. */
function raceStart(count: string, laps: number, space: boolean): string {
  const go = count === 'go';
  const lit = go ? 5 : Math.max(0, 6 - (Number(count) || 9));
  const lamps = Array.from({ length: 5 }, (_, i) => `<i class="${go ? 'green' : i < lit ? 'red' : ''}"></i>`).join('');
  return `<em class="race-map${space ? ' space' : ''}">${t(space ? 'drift.mapSpace' : 'drift.mapCoast')}</em><div class="lights">${lamps}</div>${count.startsWith('load') ? loadingNote(count) : `<span class="race-n${go ? ' go' : ''}">${go ? t('go') : count}</span>`}${go ? '' : `<div class="race-keys">
  <span><kbd>←</kbd><kbd>→</kbd>${t('drift.steer')}</span><span><kbd>Shift</kbd>${t('drift.drift')}</span><span><kbd>↓</kbd>${t('drift.brake')}</span><span><kbd>E</kbd>${t('drift.item')}</span><span class="laps">${t('drift.laps', { n: laps })}</span>
</div>`}`;
}
/** `load:n/of`: the round waits for every racer's game to load before the clock starts. */
function loadingNote(count: string): string {
  const [n, of] = count.slice(5).split('/');
  return `<span class="load"><i></i><i></i><i></i></span><em class="load-n">${t('loading', { n, of })}</em>`;
}
const isDrift = (r: RoomView) => r.round >= 0 && r.rounds[r.round].game === 'drift';
const isTower = (r: RoomView) => r.round >= 0 && r.rounds[r.round].game === 'tower';
/** One life, ranked by who is still in: a timed round with no goal (runner and Sky Tower finals) and every sumo round. */
const isSurvival = (r: RoomView) => (isTimed(r) && !r.total) || isFight(r);
const diffLabel = (d: DiffKey) => t(`diff.${d}`);
// Jigsaw, Gold Claw and Sunset Drift have one mode: no difficulty to show.
const oneMode = (g: GameId) => g === 'jigsaw' || g === 'hook' || g === 'drift';
const roundLabel = (s: RoundSpec) =>
  s.game === 'drift' ? `${GAMES[s.game].label} · ${t(s.map === 'space' ? 'drift.space' : 'drift.coast')}` : oneMode(s.game) ? GAMES[s.game].label : `${GAMES[s.game].label} · ${diffLabel(s.diff)}`;

// ---------------------------------------------------------------- home
// A fresh example name in the placeholder on every load (a hint only, never used as the name).
const SUGGESTED_NAMES = ['Duke', 'DukeTheBot', 'Jvke', 'JuemiAnCut', 'Trốn Lì', 'Cho Hwang', 'Hồn Loàn', 'TungTungSahur'];
const suggested = SUGGESTED_NAMES[Math.floor(Math.random() * SUGGESTED_NAMES.length)];
const namePlaceholder = () => (el.nameInput.placeholder = t('home.namePh', { name: suggested }));
namePlaceholder();

function readName(): string | null {
  const name = el.nameInput.value.replace(/\s+/g, ' ').trim();
  if (name.length < 2) {
    homeErr('err.nameLen');
    el.nameInput.focus();
    return null;
  }
  store.name = name;
  return name;
}

/** Set once the Discord handshake is done; its instance picks the room everyone in the launch shares. */
let discord: DiscordLaunch | null = null;
el.btnCreate.addEventListener('click', () => {
  const name = readName();
  if (name) room.create(store.playerId, store.secret, name, discord?.instanceId, discord?.avatar ?? undefined).catch((e: Error) => homeErr(e.message));
});

el.joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = readName();
  if (!name) return;
  const code = el.codeInput.value.replace(/\D/g, '');
  if (code.length !== 6) {
    homeErr('err.codeLen');
    return;
  }
  room.join(store.playerId, store.secret, name, code, discord?.avatar ?? undefined).catch((err: Error) => homeErr(err.message));
});
el.codeInput.addEventListener('input', () => (el.codeInput.value = el.codeInput.value.replace(/\D/g, '').slice(0, 6)));

// ---------------------------------------------------------------- lobby
const CROWN = '<svg class="crown" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z"/></svg>';
const BOT = '<span class="bot-av" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9 17h6"/></svg></span>';
let meshesFetched = false;
/** Sunset Drift's driver meshes are megabytes: start fetching them while the lobby waits. */
function prefetchDrift(r: RoomView): void {
  if (meshesFetched || !r.rounds.some((s) => s.game === 'drift')) return;
  meshesFetched = true;
  const size = TIERS[deviceTier()].tex;
  const maps = new Set(r.rounds.filter((s) => s.game === 'drift').map((s) => s.map === 'space'));
  const urls = [...lobbyKeys().map(meshUrl), ...[...maps].flatMap((space) => texKeys(size, space)).map(texUrl)];
  for (const href of urls) document.head.append(Object.assign(document.createElement('link'), { rel: 'prefetch', href }));
}

function renderLobby(r: RoomView): void {
  prefetchDrift(r);
  el.roomCode.textContent = r.code;
  const host = isHost(r);
  el.playerCount.textContent = `${r.players.length}/${LIMITS.maxPlayers}`;
  // The host in gold and a divider stay put above the list; everyone else, in join order, scrolls below.
  const row = (p: PlayerView) => {
    const h = p.id === r.hostId;
    return `<li class="${h ? 'host' : ''}${p.id === store.playerId ? ' me' : ''}${p.connected ? '' : ' off'}${p.bot ? ' bot' : ''}">
        ${p.bot ? BOT : avatar(p)}<span class="nm">${escapeHtml(p.name)}</span>${h ? `<span class="host-crown" role="img" aria-label="${t('lobby.host')}" title="${t('lobby.host')}">${CROWN}</span>` : p.id === store.playerId ? `<small class="you">${t('you')}</small>` : ''}
        ${p.bot && host ? `<button class="bot-x" type="button" data-bot="${escapeHtml(p.id)}" title="${t('lobby.removeBot')}" aria-label="${t('lobby.removeBot')}">×</button>` : ''}
      </li>`;
  };
  const owner = r.players.find((p) => p.id === r.hostId);
  const guests = r.players.filter((p) => p !== owner);
  el.hostRow.innerHTML = (owner ? row(owner) : '') +
    (guests.length ? `<li class="sep" aria-hidden="true"><span>${t('lobby.guests', { n: guests.length })}</span></li>` : '');
  el.players.innerHTML = guests.map(row).join('');

  if (!host) drafts = 0;
  /** Sunset Drift: the map in the difficulty's place, laps in the goal's (empty = from the seed and the round length). */
  const mapSeg = (s: RoundSpec) => `<span class="seg" data-k="map" role="group" aria-label="${t('lobby.mapAria')}">${(['coast', 'space'] as const)
    .map((m) => `<button type="button" data-act="map" data-v="${m}" aria-pressed="${(s.map ?? 'coast') === m}">${t(`drift.${m}`)}</button>`)
    .join('')}</span>`;
  const lapSelect = (s: RoundSpec) => `<label class="unit"><select data-k="goal" aria-label="${t('lobby.lapsAria')}">${[0, ...Array.from({ length: LIMITS.maxLaps }, (_, k) => k + 1)]
    .map((n) => `<option value="${n || ''}"${(s.goal ?? 0) === n ? ' selected' : ''}>${n ? t('drift.laps', { n }) : t('lobby.auto')}</option>`)
    .join('')}</select></label>`;
  const draftRow = (i: number) => `<li class="edit draft" data-i="${i}">
            <span class="no">${i + 1}</span>
            <button type="button" class="pick empty" data-k="game" data-act="pick" aria-label="${t('lobby.pickAria', { n: i + 1 })}"><span class="plus" aria-hidden="true">+</span><span class="pick-txt"><b>${t('lobby.pick')}</b><small>${t('lobby.pickHint')}</small></span></button>
            <span class="tools"><button type="button" data-act="drop" aria-label="${t('lobby.remove')}">✕</button></span>
          </li>`;
  el.rounds.innerHTML = r.rounds
    .map((s, i) =>
      host
        ? `<li class="edit" data-i="${i}">
            <span class="no">${i + 1}</span>
            <button type="button" class="pick" data-k="game" data-act="pick" data-g="${s.game}" aria-label="${t('lobby.gameAria', { game: GAMES[s.game].label })}">${thumb(s.game, 64)}<span class="pick-txt"><b>${GAMES[s.game].label}</b><small>${gameTag(s.game)}</small></span><span class="chev" aria-hidden="true">▾</span></button>
            ${s.game === 'jigsaw' ? photoButton(r.code, s, i) : s.game === 'drift' ? mapSeg(s) : s.game === 'hook' ? '<span></span>' : `<span class="seg" data-k="diff" role="group" aria-label="${t('lobby.diffAria')}">${(Object.keys(DIFFS) as DiffKey[])
          .map((d) => `<button type="button" data-act="diff" data-v="${d}" aria-pressed="${d === s.diff}">${diffLabel(d)}</button>`)
          .join('')}</span>`}
            <label class="unit"><input data-k="limitSec" type="number" min="${LIMITS.minLimitSec}" max="${LIMITS.maxLimitSec}" step="10" value="${s.limitSec}" aria-label="${t('lobby.timeAria')}" /><span>${t('lobby.sec')}</span></label>
            ${s.game === 'drift'
          ? lapSelect(s)
          : hostGoal(s.game)
          ? `<label class="unit"><input data-k="goal" type="number" min="1" max="${LIMITS.maxGoal}" step="${s.game === 'tower' ? 5 : 10}" value="${s.goal ?? ''}" placeholder="${t('lobby.auto')}" aria-label="${t('lobby.goalAria')}" /><span>${t(s.game === 'tower' ? 'lobby.floors' : 'lobby.points')}</span></label>`
          : `<span class="none" title="${t('lobby.noGoal')}">—</span>`}
            <span class="tools">
              <button type="button" data-act="up" aria-label="${t('lobby.up')}"${i === 0 ? ' disabled' : ''}>↑</button>
              <button type="button" data-act="down" aria-label="${t('lobby.down')}"${i === r.rounds.length - 1 ? ' disabled' : ''}>↓</button>
              <button type="button" data-act="del" aria-label="${t('lobby.remove')}"${r.rounds.length === 1 ? ' disabled' : ''}>✕</button>
            </span>
          </li>`
        : `<li class="view"><span class="no">${i + 1}</span>${thumb(s.game, 64)}<span>${roundLabel(s)}</span><span class="muted">${clock(s.limitSec * 1000)}${s.goal ? ` · ${t(s.game === 'drift' ? 'drift.laps' : s.game === 'tower' ? 'tower.floors' : 'lobby.pointsN', { n: s.goal })}` : ''}</span></li>`,
    )
    .join('') + Array.from({ length: drafts }, (_, k) => draftRow(r.rounds.length + k)).join('');

  el.finalists.value = String(r.finalists ?? 'auto');
  el.finalists.disabled = !host;

  const ready = r.players.filter((p) => p.connected).length;
  el.btnAddRound.hidden = !host || r.rounds.length + drafts >= LIMITS.maxRounds;
  el.btnAddBot.hidden = !host || r.players.length >= LIMITS.maxPlayers;
  document.getElementById('roundsHead')!.hidden = !host;
  el.btnStart.hidden = !host;
  el.btnStart.disabled = ready < LIMITS.minPlayers;
  el.lobbyHint.textContent = host
    ? ready < LIMITS.minPlayers
      ? t('lobby.needTwo')
      : `${t('lobby.ready', { n: ready })} ${r.finalists !== null ? t('lobby.topN', { n: Math.min(r.finalists, ready) }) : t('lobby.rule')}`
    : t('lobby.wait');
}

const finalistOptions = () => {
  el.finalists.innerHTML =
    `<option value="auto">${t('lobby.autoTop')}</option>` +
    Array.from({ length: LIMITS.maxPlayers }, (_, i) => `<option value="${i + 1}">Top ${i + 1}</option>`).join('');
};
finalistOptions();
el.finalists.addEventListener('change', () =>
  room.send({ t: 'setFinalists', n: el.finalists.value === 'auto' ? null : Number(el.finalists.value) }),
);

/** Sends the host's edited round list; the server echoes the cleaned version back. */
function editRounds(fn: (rounds: RoundSpec[]) => void): void {
  const r = room.room;
  if (!r || !isHost(r)) return;
  const rounds = r.rounds.map((s) => ({ ...s }));
  fn(rounds);
  room.send({ t: 'setRounds', rounds });
}

el.rounds.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement | HTMLSelectElement;
  const i = Number(t.closest('li')?.dataset.i);
  editRounds((rs) => {
    const s = rs[i];
    if (!s) return;
    if (t.dataset.k === 'limitSec') s.limitSec = Number(t.value);
    else if (t.dataset.k === 'goal') {
      // Empty (or not a positive number): back to the goal computed from the seed.
      const n = Math.round(Number(t.value));
      if (t.value && n >= 1) s.goal = n;
      else delete s.goal;
    }
  });
});

el.rounds.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
  if (!b) return;
  const i = Number(b.closest('li')?.dataset.i);
  if (b.dataset.act === 'pick') return openPicker(i);
  if (b.dataset.act === 'photo') {
    photoFor = i;
    el.photoInput.value = '';
    return el.photoInput.click();
  }
  if (b.dataset.act === 'drop') {
    drafts = Math.max(0, drafts - 1);
    return room.room && renderLobby(room.room);
  }
  editRounds((rs) => {
    if (b.dataset.act === 'map') {
      const s = rs[i];
      if (s && b.dataset.v === 'space') s.map = 'space';
      else if (s) delete s.map;
      return;
    }
    if (b.dataset.act === 'diff') {
      const s = rs[i];
      if (s && s.diff !== b.dataset.v) Object.assign(s, { diff: b.dataset.v as DiffKey, limitSec: s.game === 'sumo' ? s.limitSec : LIMITS.defaultLimitSec[b.dataset.v as DiffKey] });
      return;
    }
    const j = b.dataset.act === 'up' ? i - 1 : i + 1;
    if (b.dataset.act === 'del') rs.splice(i, 1);
    else if (rs[j]) [rs[i], rs[j]] = [rs[j], rs[i]];
  });
});

/** The host's game picker for round `i`: one card per game with its thumbnail. */
const picker = $<HTMLDialogElement>('gamePicker');
/** Newest games, listed first in the picker with a "new" badge. */
const NEW_GAMES: GameId[] = ['drift', 'tower'];
const PICK_ORDER = [...NEW_GAMES, ...(Object.keys(GAMES) as GameId[]).filter((g) => !NEW_GAMES.includes(g))];
let pickFor = -1;
function openPicker(i: number): void {
  const r = room.room;
  if (!r || i >= r.rounds.length + drafts) return;
  const s = r.rounds[i] as RoundSpec | undefined; // undefined: an empty round added with "+ Add round"
  pickFor = i;
  $('pickerTitle').textContent = t('picker.title', { n: i + 1 });
  $('pickerCards').innerHTML = PICK_ORDER
    .map((g) => `<button type="button" class="game-card${g === s?.game ? ' on' : ''}" data-g="${g}" aria-pressed="${g === s?.game}">
        ${thumb(g, 320)}<span class="tag ${GAMES[g].kind}">${gameTag(g)}</span><span class="ok" aria-hidden="true">✓</span>
        <span class="txt"><b>${GAMES[g].label}${NEW_GAMES.includes(g) ? ` <em class="new">${t('picker.new')}</em>` : ''}</b><span>${t(`blurb.${g}`)}</span></span></button>`)
    .join('');
  picker.showModal();
  picker.querySelector<HTMLElement>('.game-card.on, .game-card')?.focus();
}
picker.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  // A click on the backdrop lands on the dialog itself.
  if (t === picker || t.closest('[data-close]')) return picker.close();
  const g = t.closest<HTMLElement>('.game-card')?.dataset.g as GameId | undefined;
  if (!g) return;
  const fresh = pickFor >= (room.room?.rounds.length ?? 0);
  editRounds((rs) => {
    // Jigsaw has its own length; leaving it goes back to the difficulty's.
    const limit = (s: RoundSpec) => (s.game === 'jigsaw' ? LIMITS.jigsawLimitSec : s.game === 'sumo' ? LIMITS.sumoLimitSec : s.game === 'hook' ? LIMITS.hookLimitSec : s.game === 'drift' ? LIMITS.defaultLimitSec.hard : LIMITS.defaultLimitSec[s.diff]);
    if (!fresh) {
      const s = rs[pickFor];
      if (!s || s.game === g) return;
      // Keep the host's time unless the round moves into or out of Jigsaw's or Neon Bumpers' own length.
      if (g === 'drift') s.diff = 'hard';
      if ([s.game, g].some((x) => x === 'jigsaw' || x === 'sumo' || x === 'hook' || x === 'drift')) s.limitSec = limit({ ...s, game: g });
      s.game = g;
      return;
    }
    // An empty round becomes a real one, appended after the rounds the server has.
    const diff = g === 'drift' ? 'hard' : (rs[rs.length - 1]?.diff ?? 'easy');
    rs.push({ game: g, diff, limitSec: limit({ game: g, diff, limitSec: 0 }) });
  });
  if (fresh) drafts = Math.max(0, drafts - 1);
  picker.close();
});

// ---------------------------------------------------------------- Jigsaw photos
/** Round index whose photo the file picker is choosing. */
let photoFor = -1;
/** Rounds whose photo is uploading, with the file name. */
const uploading = new Map<number, string>();
/** File names of uploaded photos by id, for the round row (the server keeps only the bytes). */
const photoNames = new Map<string, string>();
const UPLOAD_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>';

function photoButton(code: string, s: RoundSpec, i: number): string {
  const busy = uploading.get(i);
  if (busy !== undefined)
    return `<button type="button" class="photo busy" data-k="photo" disabled aria-label="${t('photo.busyAria')}"><span class="ico"><span class="bar"><i></i></span></span><span class="txt">${t('photo.busy')}<small>${escapeHtml(busy)}</small></span></button>`;
  if (s.image)
    return `<button type="button" class="photo" data-k="photo" data-act="photo" aria-label="${t('photo.changeAria', { n: i + 1 })}"><img src="${photoUrl(code, s)}" alt="" /><span class="txt">${t('photo.change')}<small>${escapeHtml(photoNames.get(s.image) ?? t('photo.uploaded'))}</small></span></button>`;
  return `<button type="button" class="photo empty" data-k="photo" data-act="photo" aria-label="${t('photo.uploadAria', { n: i + 1 })}"><span class="ico">${UPLOAD_ICON}</span><span class="txt">${t('photo.upload')}<small>${t('photo.sample')}</small></span></button>`;
}

/** Centre-crops the photo to the puzzle's square, shrinks it to 900×900 JPEG and uploads it; returns its id. */
async function uploadPhoto(code: string, file: File): Promise<string> {
  const bmp = await createImageBitmap(file).catch(() => {
    throw new Error('err.readPhoto');
  });
  const c = document.createElement('canvas');
  c.width = 900;
  c.height = 900;
  const k = Math.max(c.width / bmp.width, c.height / bmp.height);
  c.getContext('2d')!.drawImage(bmp, (c.width - bmp.width * k) / 2, (c.height - bmp.height * k) / 2, bmp.width * k, bmp.height * k);
  bmp.close();
  const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
  if (!blob) throw new Error('err.processPhoto');
  const res = await fetch(`/api/room/${code}/images`, {
    method: 'POST',
    headers: { 'content-type': 'image/jpeg', 'x-player-id': store.playerId, 'x-secret': store.secret },
    body: blob,
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string; params?: Params };
  if (!res.ok || !body.id) throw Object.assign(new Error(body.error ?? 'err.upload'), { params: body.params });
  return body.id;
}

el.photoInput.addEventListener('change', async () => {
  const file = el.photoInput.files?.[0];
  const r = room.room;
  const i = photoFor;
  if (!file || !r || i < 0) return;
  uploading.set(i, file.name);
  renderLobby(r);
  try {
    const id = await uploadPhoto(r.code, file);
    photoNames.set(id, file.name);
    editRounds((rs) => {
      if (rs[i]?.game === 'jigsaw') rs[i].image = id;
    });
  } catch (e) {
    toast((e as Error).message, (e as Error & { params?: Params }).params);
  } finally {
    uploading.delete(i);
    if (room.room) renderLobby(room.room);
  }
});

el.btnAddBot.addEventListener('click', () => room.send({ t: 'addBot' }));
el.players.addEventListener('click', (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>('[data-bot]')?.dataset.bot;
  if (id) room.send({ t: 'removeBot', id });
});

/** Rounds added with "+ Add round" but no game yet: kept here (the server only takes valid rounds), listed last. */
let drafts = 0;
el.btnAddRound.addEventListener('click', () => {
  const r = room.room;
  if (!r || !isHost(r) || r.rounds.length + drafts >= LIMITS.maxRounds) return;
  drafts++;
  renderLobby(r);
  el.rounds.lastElementChild?.scrollIntoView({ block: 'nearest' });
});
el.btnStart.addEventListener('click', () => {
  const n = room.room?.rounds.length ?? 0;
  if (drafts) return toast('lobby.noGame', { n: n + 1 });
  room.send({ t: 'start' });
});
/** Leaving as the host closes the room for everyone, so ask first when others are in it. */
function leaveRoom(): void {
  const r = room.room;
  const others = r ? r.players.filter((p) => p.id !== store.playerId && p.connected).length : 0;
  if (!(r && isHost(r) && others)) return room.leave();
  const dlg = document.getElementById('confirmLeave') as HTMLDialogElement;
  dlg.returnValue = '';
  dlg.onclose = () => dlg.returnValue === 'leave' && room.leave();
  dlg.showModal();
}
el.btnLeave.addEventListener('click', leaveRoom);
el.btnLeaveArena.addEventListener('click', leaveRoom);
// Inside Discord, location.origin is Discord's proxy, which a plain browser cannot open.
const PUBLIC_ORIGIN = 'https://minigame-arena.dukethebot.xyz';
function copyInvite(): void {
  const code = el.roomCode.textContent ?? '';
  const origin = inDiscord ? PUBLIC_ORIGIN : location.origin;
  const fallback = () => toast('lobby.openAt', { url: origin.replace(/^https?:\/\//, ''), code });
  if (!navigator.clipboard) return fallback();
  navigator.clipboard.writeText(`${origin}/?room=${code}`).then(() => toast('lobby.copied'), fallback);
}
el.roomCode.addEventListener('click', copyInvite);
$('btnCopy').addEventListener('click', copyInvite);

// ---------------------------------------------------------------- arena
function statusOf(r: RoomView, p: PlayerView): string {
  if (r.state === 'countdown') return t(r.startAt === null && !p.loaded && !p.bot && p.connected ? 'st.loading' : 'st.ready');
  if (isSurvival(r)) {
    if (isFight(r)) return p.deadMs !== null ? t('st.out', { t: formatTime(p.deadMs) }) : `${t(r.state === 'playing' ? 'st.onFloor' : 'st.survived')} · ${p.score} KO`;
    if (p.deadMs !== null) return t(isTower(r) ? 'tower.stMissed' : 'st.fell', { t: formatTime(p.deadMs) });
    return `${t(r.state !== 'playing' ? 'st.survived' : isTower(r) ? 'tower.stBuilding' : 'st.running')} · ${isTower(r) ? t('tower.floors', { n: p.score }) : `${p.score} ⚡`}`;
  }
  const pct = r.total ? Math.round((p.done / r.total) * 100) : 0;
  if (p.finishedMs !== null) return formatTime(p.finishedMs);
  if (p.deadMs !== null) return t('st.toppedOut', { t: formatTime(p.deadMs) });
  if (p.timedOut) return t('st.timeout', { p: pct });
  if (isDrift(r)) return t('drift.stLap', { n: Math.min(Math.floor(p.done) + 1, r.total), total: r.total });
  return t('st.playing', { p: pct });
}

/** Spectating: the player picked in the ranking, the one on screen, and when that one was seen done. */
let watchPick: string | null = null;
let watchId: string | null = null;
let watchDoneAt = 0;
/** A watched player who is done stays on screen this long: their replay runs ~2 s behind. */
const WATCH_LINGER_MS = 3000;
let watchTimer = 0;
/** This player's own end in the current round (round key, client time): their done card shows this long first. */
let selfDone = { key: '', at: 0 };
const DONE_CARD_MS = 3000;

const later = (ms: number) => {
  clearTimeout(watchTimer);
  watchTimer = window.setTimeout(() => render(room.room), ms + 20);
};

/** Whom this player watches: only once they are out of a live watchable round; the leader unless they picked someone. */
function watchTarget(r: RoomView): string | null {
  const self = me(r);
  if (!self || !watchable(r.rounds[r.round].game)) return null;
  // Eliminated players start watching at the countdown, so the game loads behind it instead of after it.
  if (r.state !== 'playing' && !(r.state === 'countdown' && self.out !== null && r.seed !== null)) return null;
  if (self.out === null) {
    if (self.finishedMs === null && self.deadMs === null) return null;
    const key = `${r.code}:${r.round}`;
    if (selfDone.key !== key) selfDone = { key, at: Date.now() };
    const wait = selfDone.at + DONE_CARD_MS - Date.now();
    if (wait > 0) {
      later(wait);
      return null;
    }
  }
  const playing = (id: string | null) => {
    const p = r.players.find((x) => x.id === id);
    return !!p && p !== self && p.out === null && p.finishedMs === null && p.deadMs === null && !p.timedOut;
  };
  if (playing(watchPick)) return watchPick;
  if (watchId && r.players.some((p) => p.id === watchId && p.out === null)) {
    if (playing(watchId)) watchDoneAt = 0;
    else if (!watchDoneAt) {
      watchDoneAt = Date.now();
      later(WATCH_LINGER_MS);
    }
    if (playing(watchId) || Date.now() - watchDoneAt < WATCH_LINGER_MS) return watchId;
  }
  return r.ranking.find(playing) ?? watchId;
}

el.rankList.addEventListener('click', (e) => {
  const id = (e.target as HTMLElement).closest<HTMLElement>('li[data-id]')?.dataset.id;
  if (!id || !watchId || id === store.playerId || !room.room) return;
  watchPick = id;
  render(room.room);
});

function renderRanking(r: RoomView): void {
  el.rankingTitle.textContent = t('rank.round', { n: r.round + 1 });
  el.rankList.innerHTML = r.ranking
    .map((id, i) => {
      const p = r.players.find((x) => x.id === id);
      if (!p) return '';
      const out = r.eliminated.includes(id);
      const survival = isSurvival(r);
      const limitMs = r.endAt !== null && r.startAt !== null ? r.endAt - r.startAt : 1;
      // Survival bars: full while running, the share of the round lasted once fallen.
      const pct = survival
        ? p.deadMs === null ? 100 : Math.round((p.deadMs / limitMs) * 100)
        : p.finishedMs !== null ? 100 : r.total ? Math.round((p.done / r.total) * 100) : 0;
      const done = survival ? p.deadMs === null && r.state === 'result' : p.finishedMs !== null;
      return `<li data-id="${id}" class="${id === store.playerId ? 'me' : ''}${out ? ' out' : ''}${done ? ' done' : ''}${id === watchId ? ' watched' : ''}" style="--p:${pct}%">
        <span class="rk">${i < 3 && (done || (survival && r.state === 'result')) ? medal(i + 1) : i + 1}</span>
        <span class="nm"><span class="nm-t">${escapeHtml(p.name)}</span>${id === store.playerId ? `<small class="you">${t('you')}</small>` : ''}${p.connected ? '' : `<small>${t('rank.offline')}</small>`}</span>
        <span class="st">${statusOf(r, p)}${out ? `<small class="bad">${t('rank.out')}</small>` : ''}</span>
      </li>`;
    })
    .join('');
  el.rankingFoot.textContent =
    r.state === 'playing' || r.state === 'countdown' ? t('rank.live') : '';
  // The phone strip shows only a few rows: keep the player's own row in view.
  el.rankList.querySelector('.me')?.scrollIntoView({ block: 'nearest' });
}

// Flat fills only: shared SVG gradient ids break when the first copy sits in a hidden element.
const MEDAL = [
  { rim: '#c98a00', face: '#ffd34d', shine: '#fff1b8' },
  { rim: '#8e98ad', face: '#e3e8f2', shine: '#ffffff' },
  { rim: '#9a4f22', face: '#ef9a5c', shine: '#ffd2ad' },
];

/** Gold, silver or bronze medal on a ribbon, with the place number. */
function medal(place: number): string {
  const c = MEDAL[place - 1];
  return `<svg class="medal" viewBox="0 0 24 30" role="img" aria-label="${t('rank.place', { n: place })}">
    <path d="M5 0h6l3 10-5 3z" fill="#3de8ff"/><path d="M19 0h-6l-3 10 5 3z" fill="#ff4fd8"/>
    <circle cx="12" cy="20" r="9.5" fill="${c.rim}"/><circle cx="12" cy="20" r="7.5" fill="${c.face}"/>
    <path d="M7 17a6 6 0 0 1 6-4.4" fill="none" stroke="${c.shine}" stroke-width="1.6" stroke-linecap="round"/>
    <text x="12" y="23.6" text-anchor="middle" font-size="10" font-weight="800" fill="${c.rim}">${place}</text>
  </svg>`;
}

const TROPHY = `<svg class="trophy" viewBox="0 0 64 64" aria-hidden="true">
  <path d="M18 16h-7a2 2 0 0 0-2 2v3a11 11 0 0 0 10 11M46 16h7a2 2 0 0 1 2 2v3a11 11 0 0 1-10 11" fill="none" stroke="#e0a100" stroke-width="4" stroke-linecap="round"/>
  <path d="M17 8h30v16a15 15 0 0 1-30 0z" fill="#ffc23d"/><path d="M22 12v11a10 10 0 0 0 5 8.5" fill="none" stroke="#fff1b8" stroke-width="3" stroke-linecap="round"/>
  <path d="M28 38h8v9h-8z" fill="#e0a100"/><rect x="18" y="47" width="28" height="8" rx="3" fill="#ffc23d"/><rect x="22" y="55" width="20" height="4" rx="2" fill="#c98a00"/>
  <path d="m32 13 2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.5-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z" fill="#fff"/>
</svg>`;

/** Discord pictures that failed to load: drawn as the letter circle from then on. */
const badPics = new Set<string>();

/** The player's Discord picture, or a coloured circle with the first letter of their name. */
function avatar({ name, avatar: pic }: { name: string; avatar: string | null }): string {
  if (pic && !badPics.has(pic)) return `<img class="avatar" src="/api/avatar/${pic}.png" alt="" loading="lazy" data-pic="${pic}" data-name="${escapeHtml(name)}">`;
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
  const initial = [...name.trim()][0]?.toUpperCase() ?? '?';
  return `<span class="avatar" style="--a:${cssColor(PALETTE[h % PALETTE.length])}">${escapeHtml(initial)}</span>`;
}

// A picture that fails (Discord down, no such avatar) swaps to the letter circle instead of a broken image.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.dataset.pic) return;
  badPics.add(img.dataset.pic);
  const title = img.title;
  img.outerHTML = avatar({ name: img.dataset.name ?? '', avatar: null }).replace('class="avatar"', `class="avatar" title="${escapeHtml(title)}"`);
}, true);

/** Final-round result for finalists, elimination round for everyone else. */
function finalLine(r: RoomView, p: PlayerView): { main: string; sub: string } {
  if (p.out !== null) return { main: t('round', { n: p.out + 1 }), sub: t('rank.out') };
  if (isSurvival(r)) {
    return p.deadMs === null
      ? { main: t('final.lasted'), sub: t(isFight(r) ? 'final.kos' : isTower(r) ? 'tower.floors' : 'final.orbs', { n: p.score }) }
      : { main: formatTime(p.deadMs), sub: t(isFight(r) ? 'final.offFloor' : isTower(r) ? 'tower.finalMissed' : 'final.fell') };
  }
  if (p.finishedMs !== null) return { main: formatTime(p.finishedMs), sub: t('final.final') };
  if (p.deadMs !== null) return { main: formatTime(p.deadMs), sub: t('final.toppedOut') };
  return { main: `${r.total ? Math.round((p.done / r.total) * 100) : 0}%`, sub: t('final.timeout') };
}

const CHAMP_CROWN = `<svg class="champ-crown" viewBox="0 0 64 44" aria-hidden="true">
  <path d="M4 14l14 12 14-22 14 22 14-12-6 28H10z" fill="#ffc23d" stroke="#e0a100" stroke-width="3" stroke-linejoin="round"/>
  <circle cx="4" cy="14" r="4" fill="#fff1b8"/><circle cx="32" cy="4" r="4" fill="#fff1b8"/><circle cx="60" cy="14" r="4" fill="#fff1b8"/>
  <rect x="10" y="34" width="44" height="6" fill="#e0a100"/>
</svg>`;

/** One node per round played; the rail stops at the round the player went out in (✕). */
function track(p: PlayerView, place: number, prizes: number, played: number): string {
  const last = p.out ?? played - 1;
  const nodes = Array.from({ length: played }, (_, i) =>
    `<i class="${i === p.out ? 'x' : i > last ? 'n' : i === played - 1 ? (place <= prizes ? 'f' : 'fo') : ''}"></i>`).join('');
  const k = played > 1 ? last / (played - 1) : 0;
  return `<span class="track" aria-hidden="true"><b style="--k:${k}"></b>${nodes}</span>`;
}

/** Final screen: the champion beside every player's path through the rounds, prize places above a gold cut. */
function finalCard(r: RoomView): string {
  const ps = (r.standings ?? []).map((id) => r.players.find((p) => p.id === id)).filter((p): p is PlayerView => !!p);
  // Prize places: the host's choice, else the classic top three.
  const prizes = r.finalists ?? 3;
  // The tournament can end early (one player left), so only the rounds actually played get a column.
  const played = Math.max(1, r.round + 1);
  const heads = r.rounds
    .slice(0, played)
    .map((s, i) => `<span${i === played - 1 ? ' class="fin"' : ''}><img src="/icons/${s.game}.svg" alt="${GAMES[s.game].label}" />${i === played - 1 ? t('final.finalShort') : t('final.roundShort', { n: i + 1 })}</span>`)
    .join('');
  const rows = ps
    .map((p, i) => {
      const place = i + 1;
      const l = finalLine(r, p);
      const cut = place === prizes + 1 ? `<li class="cut">${t('final.prizes', { n: prizes })}</li>` : '';
      const out = p.out !== null || place > prizes;
      return `${cut}<li class="p${Math.min(place, 4)}${p.id === store.playerId ? ' me' : ''}${out ? ' out' : ' prize'}">
        <span class="pl">${place}</span>${avatar(p)}
        <span class="nm"><span class="nm-t">${escapeHtml(p.name)}</span>${p.id === store.playerId ? `<small class="you">${t('you')}</small>` : ''}<small class="sub">${l.main} · ${l.sub}</small></span>
        ${track(p, place, prizes, played)}
        <span class="res">${l.main}<small>${l.sub}</small></span>
      </li>`;
    })
    .join('');
  const champ = ps[0];
  const cl = champ && finalLine(r, champ);
  const myPlace = ps.findIndex((p) => p.id === store.playerId) + 1;
  return `<section class="fs" style="--n:${played}">
    <h2 class="sr-only">${t('final.title')}</h2>
    ${champ ? `<header class="fs-hero">
      <span class="kicker">${TROPHY}${t('final.champion')}</span>
      <div class="crowned">${avatar(champ)}${CHAMP_CROWN}</div>
      <p class="champ">${escapeHtml(champ.name)}</p>
      <p class="champ-res"><b>${cl!.main}</b> ${cl!.sub}</p>
      ${myPlace ? `<span class="mine"><b>${myPlace}/${ps.length}</b>${t('final.yourPlace')}</span>` : ''}
    </header>` : ''}
    <div class="fs-side">
    <div class="fs-board">
      <div class="fs-head${played > 5 ? ' many' : ''}"><span></span><span></span><span>${t('final.player')}</span><span class="fs-rounds">${heads}</span><span class="res">${t('final.result')}</span></div>
      <ol class="fs-rows">${rows}</ol>
    </div>
    <div class="fs-actions">
      ${isHost(r) ? '' : `<p class="hint">${t('final.wait')}</p>`}
      <button class="btn" id="btnLeaveFinal" type="button"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/></svg>${t('leave')}</button>
      ${isHost(r) ? `<button class="btn primary" id="btnReset" type="button">${t('final.new')}</button>` : ''}
    </div>
    </div>
  </section>`;
}

function renderArena(r: RoomView): void {
  const spec = r.rounds[r.round];
  const self = me(r);
  const inRace = !!self && self.out === null;
  const live = r.state === 'countdown' || r.state === 'playing';
  // Played the round that just closed: the result card stays up on the stage until the next round.
  const raced = r.state === 'result' && !!self && (self.out === null || self.out === r.round);

  el.roundTitle.textContent = r.state === 'final' ? t('arena.ended') : t('arena.roundOf', { n: r.round + 1, total: r.rounds.length });
  el.roundSub.textContent = r.state === 'final' ? '' : roundLabel(spec);
  el.roundDots.innerHTML = r.state === 'final' ? '' : r.rounds.map((_, i) => `<i class="${i < r.round ? 'past' : i === r.round ? 'now' : ''}"></i>`).join('');
  const racers = r.players.filter((p) => p.out === null || (r.state === 'result' && p.out === r.round));
  el.finishedCount.textContent = !live
    ? ''
    : isSurvival(r)
      ? t(isFight(r) ? 'arena.standing' : 'arena.running', { n: racers.filter((p) => p.deadMs === null).length, total: racers.length })
      : t('arena.finished', { n: racers.filter((p) => p.finishedMs !== null).length, total: racers.length });
  // The host can always get out; the final card has its own button.
  el.btnLeaveArena.hidden = !isHost(r) || r.state === 'final';
  const guide = r.state === 'final' || !spec ? '' : howto(spec.game, isSurvival(r));
  if (el.howto.dataset.k !== guide) [el.howto.dataset.k, el.howto.innerHTML] = [guide, guide];
  // One chip per colour of the puzzle, lit as this player completes them.
  const showColors = live && inRace && r.total > 0 && !isTimed(r) && spec.game !== 'jigsaw';
  el.colorsBox.hidden = !showColors;
  if (showColors) {
    const done = self!.finishedMs !== null ? r.total : self!.done;
    el.colorsCount.textContent = `${done}/${r.total}`;
    const colors = spec.game === 'nut' ? NUT_COLORS : PALETTE;
    el.chips.innerHTML = colorsDone(`${r.code}:${r.round}:${r.seed}`, spec.game as 'liquid' | 'nut', spec.diff, r.seed!, self!.finishedMs !== null)
      .map(([c, on]) => `<i class="${on ? 'on' : ''}" style="--c:${cssColor(colors[c])}"></i>`).join('');
  }

  // The game frame lives only while this player races the current round; a fight is shown to everyone in the room.
  const fight = isFight(r);
  const watched = watchTarget(r);
  if (watched !== watchId) watchDoneAt = 0;
  watchId = watched;
  el.arena.classList.toggle('spectate', !!watched);
  if (!watched || r.seed === null) el.watchLoad.hidden = true;
  if (watched && r.seed !== null) {
    const key = `${r.code}:${r.round}:${r.seed}:watch:${watched}`;
    if (frame.key !== key) {
      frame.load(key, spec.game, spec.diff, r.seed, r.total && isTimed(r) ? r.total : 0, spec.limitSec, photoUrl(r.code, spec), true);
      el.watchLoad.hidden = false;
      room.send({ t: 'watch', id: watched });
    }
    renderWatchBar(r, watched);
  } else if (live && (inRace || (fight && !!self)) && r.seed !== null) {
    const key = `${r.code}:${r.round}:${r.seed}`;
    if (frame.key !== key) frame.load(key, spec.game, spec.diff, r.seed, r.total && isTimed(r) ? r.total : 0, spec.limitSec, photoUrl(r.code, spec));
    // Done by the server's word: freeze the board behind the win card (timed games keep running until told).
    else if (!fight && (self!.finishedMs !== null || self!.deadMs !== null)) frame.stop();
  } else frame.destroy();
  // Drift: the page's own kart is the watched racer's slot when spectating.
  if ((fight || spec?.game === 'drift') && r.roster) frame.roster(r.roster.map((id) => r.players.find((p) => p.id === id)?.name ?? ''), r.roster.indexOf(watched ?? self?.id ?? ''));

  // The ranking stays visible to everyone for the whole round; the final card lists everyone instead.
  const showRank = r.state !== 'final';
  el.ranking.hidden = !showRank;
  el.arena.classList.toggle('watching', r.state !== 'final' && (!live || !(inRace || fight)) && !raced && !watched);
  el.arena.classList.toggle('racing', (live && (inRace || fight)) || !!watched);
  el.watchBar.hidden = !watched;
  renderEyes(r);
  el.arena.classList.toggle('final', r.state === 'final');
  el.arena.classList.toggle('jig', live && inRace && !watched && spec.game === 'jigsaw');
  placeTray();
  if (showRank) renderRanking(r);
  renderStageMsg(r);
  renderWinCard(r, !watched && !(fight && live) && (raced || (live && inRace && (self!.finishedMs !== null || self!.deadMs !== null))) ? self! : null, racers);
}

/** Players (not bots) spectating this one right now: their pictures in the left panel. */
function renderEyes(r: RoomView): void {
  const eyes = r.players.filter((p) => p.watch === store.playerId && p.connected && !p.bot);
  frame.setWatched(eyes.length > 0);
  el.eyes.hidden = !eyes.length;
  if (!eyes.length) return;
  const faces = eyes.slice(0, 6).map((p) => avatar(p).replace(/^<(\w+) class="avatar"/, `<$1 class="avatar" title="${escapeHtml(p.name)}"`)).join('');
  el.eyes.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg><span class="faces">${faces}</span><span class="n">${t('eyes.count', { n: eyes.length })}</span>`;
}

/** Spectating: whom the board shows, this player's own status, and how to switch. */
function renderWatchBar(r: RoomView, id: string): void {
  const self = me(r)!;
  const name = r.players.find((p) => p.id === id)?.name ?? '';
  const place = t('win.place', { n: r.ranking.indexOf(self.id) + 1, total: r.ranking.length });
  const mine = self.out !== null ? t('win.out') : place;
  el.watchBar.innerHTML = `<b>${escapeHtml(t('watch.title', { name }))}</b><span>${mine}</span><small>${t('watch.hint')}</small>`;
}

/**
 * Card over this player's board once they are done while others still play: "finished" with confetti, or, in a
 * survival round, "fell". Built once per round so it animates once.
 */
function renderWinCard(r: RoomView, self: PlayerView | null, racers: PlayerView[]): void {
  el.winCard.hidden = !self;
  if (!self) {
    el.winCard.dataset.k = '';
    return;
  }
  const key = `${r.code}:${r.round}`;
  if (el.winCard.dataset.k !== key) {
    el.winCard.dataset.k = key;
    const fellDown = self.deadMs !== null;
    // A sumo survivor stayed in: a win, not a timeout.
    const stayed = isFight(r) && !fellDown;
    const timedOut = !fellDown && !stayed && self.finishedMs === null;
    const confetti = fellDown || timedOut ? '' : Array.from({ length: 18 }, (_, i) => {
      const a = (i / 18) * Math.PI * 2;
      const d = 110 + (i % 3) * 40;
      return `<i style="--x:${Math.round(Math.cos(a) * d)}px;--y:${Math.round(Math.sin(a) * d)}px;--c:${cssColor(PALETTE[i % PALETTE.length])}"></i>`;
    }).join('');
    el.winCard.innerHTML = `<div class="win-pop${fellDown || timedOut ? ' fell' : ''}">
      <div class="confetti" aria-hidden="true">${confetti}</div>
      <span class="win-rank" id="winRank"></span>
      ${((k: Key) => `<h2 data-i18n="${k}">${t(k)}</h2>`)(timedOut ? 'win.timeout' : stayed ? 'win.stayed' : fellDown ? (isFight(r) ? 'win.offFloor' : isStack(r) ? 'win.toppedOut' : isTower(r) ? 'tower.missed' : 'win.fell') : isRunner(r) || isTower(r) || isDrift(r) ? 'win.goal' : hostGoal(r.rounds[r.round].game) ? 'win.points' : 'win.done')}
      <p class="win-time">${timedOut ? `${r.total ? Math.round((self.done / r.total) * 100) : 0}%` : stayed ? `${self.score} KO` : formatTime(fellDown ? self.deadMs! : self.finishedMs!)}</p>
      <p class="win-wait" id="winWait"></p>
    </div>`;
  }
  const survival = isSurvival(r);
  const left = racers.filter((p) => (survival ? p.deadMs === null : p.finishedMs === null && !p.timedOut)).length;
  $('winRank').textContent = t('win.place', { n: r.ranking.indexOf(self.id) + 1, total: racers.length });
  $('winWait').textContent = r.state === 'result' ? t(self.out === r.round ? 'win.out' : 'win.through') : !left ? t('win.tally') : t(survival ? 'win.running' : 'win.waiting', { n: left });
}

/** Paper confetti falling over the whole screen; random per piece so it looks hand-thrown. */
function confettiRain(): string {
  const pieces = window.innerWidth < 700 ? 60 : 110;
  return Array.from({ length: pieces }, (_, i) => {
    const w = 6 + Math.random() * 7;
    const style = [
      `--x:${(Math.random() * 100).toFixed(1)}vw`,
      `--sway:${Math.round((Math.random() - 0.5) * 160)}px`,
      `--spin:${Math.round(360 + Math.random() * 900) * (i % 2 ? 1 : -1)}deg`,
      `--d:${(Math.random() * 2.6).toFixed(2)}s`,
      `--t:${(3.2 + Math.random() * 2.8).toFixed(2)}s`,
      `--w:${w.toFixed(1)}px`,
      `--h:${(i % 3 ? w * 0.45 : w).toFixed(1)}px`,
      `--c:${cssColor(PALETTE[i % PALETTE.length])}`,
    ].join(';');
    return `<i class="${i % 3 ? '' : 'round'}" style="${style}"></i>`;
  }).join('');
}

function renderStageMsg(r: RoomView): void {
  const final = r.state === 'final';
  el.stageMsg.hidden = !final;
  el.stageMsg.innerHTML = final ? finalCard(r) : '';

  // Short line about this player only: who else is out is already marked in the ranking below.
  const self = me(r);
  const sub = r.state === 'result' ? '<span id="nextIn"></span>' : `<span>${t('banner.watch')}</span>`;
  let tone = '';
  let msg = '';
  if (!final && self && self.out !== null) {
    tone = 'bad';
    msg = `<b>${self.out === r.round ? t('win.out') : t('banner.outAt', { n: self.out + 1 })}</b>${sub}`;
  } else if (r.state === 'result') msg = `<b>${t('win.through')}</b>${sub}`;
  el.banner.hidden = !msg;
  el.banner.className = `banner ${tone}`;
  el.banner.innerHTML = msg;
}

const soundIcon = (): void => {
  el.btnSound.classList.toggle('off', muted);
  el.btnMute.textContent = t(muted ? 'sound.on' : 'sound.off');
};
soundIcon();
el.btnMute.addEventListener('click', () => {
  toggleMute();
  soundIcon();
});
el.musicVol.value = String(Math.round(musicVol * 100));
el.musicVol.addEventListener('input', () => setMusicVolume(Number(el.musicVol.value) / 100));
// The sound panel opens under the button (above it when there is no room below), kept inside the viewport.
el.soundPop.addEventListener('toggle', (e) => {
  if ((e as ToggleEvent).newState !== 'open') return;
  const b = el.btnSound.getBoundingClientRect();
  const [w, h] = [el.soundPop.offsetWidth, el.soundPop.offsetHeight];
  el.soundPop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, b.right - w))}px`;
  el.soundPop.style.top = `${b.bottom + 8 + h > innerHeight ? b.top - h - 8 : b.bottom + 8}px`;
});

el.stageMsg.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('#btnReset')) room.send({ t: 'reset' });
  if ((e.target as HTMLElement).closest('#btnLeaveFinal')) leaveRoom();
});

/** Per-frame: countdown overlay, time left, start/stop signals to the game. */
let lastCount = '';
/** Set by a language switch: repaint the countdown overlay without beeping again. */
let quiet = false;
let lastSec = 0;
function tick(): void {
  const r = room.room;
  const now = room.serverNow();
  let count = '';
  if (r && (r.state === 'countdown' || r.state === 'playing') && r.startAt !== null && r.endAt !== null) {
    const toGo = r.startAt - now;
    if (toGo > 0) count = String(Math.ceil(toGo / 1000));
    else if (toGo > -800) count = 'go';
    if (toGo <= 0 && frame.key) frame.start(-toGo);
    if (now >= r.endAt && frame.key) frame.stop();
    el.timeLeft.textContent = clock(r.endAt - Math.max(now, r.startAt));
    el.timeLeft.classList.toggle('low', r.endAt - now < 15_000);
    const sec = toGo <= 0 ? Math.ceil((r.endAt - now) / 1000) : 0;
    if (sec !== lastSec && sec >= 1 && sec <= 5) beep('urgent');
    lastSec = sec;
  } else if (r?.state === 'countdown' && r.startAt === null) {
    const racers = r.players.filter((p) => p.out === null && p.connected);
    count = `load:${racers.filter((p) => p.loaded || p.bot).length}/${racers.length}`;
    el.timeLeft.textContent = '';
  } else if (r?.state === 'result' && r.nextAt !== null) {
    el.timeLeft.textContent = '';
    const next = document.getElementById('nextIn');
    if (next) next.textContent = t('next', { n: r.round + 2, s: Math.max(0, Math.ceil((r.nextAt - now) / 1000)) });
  } else el.timeLeft.textContent = '';
  if (count !== lastCount) {
    lastCount = count;
    if (count && !quiet && !count.startsWith('load')) beep(count === 'go' ? 'go' : 'count');
    el.countdown.hidden = !count;
    const spec = r && r.round >= 0 ? r.rounds[r.round] : null;
    el.countdown.classList.toggle('race', spec?.game === 'drift');
    el.countdown.innerHTML = count && spec
      ? spec.game === 'drift'
        ? `<small>${t('round', { n: r!.round + 1 })} · ${roundLabel(spec)}</small>${raceStart(count, r!.total, r!.seed != null && isSpace(spec.diff, r!.seed))}`
        : count.startsWith('load')
        ? `<small>${t('round', { n: r!.round + 1 })} · ${roundLabel(spec)}</small>${loadingNote(count)}${spec.game === 'runner' ? runnerGuide(isSurvival(r!)) : spec.game === 'whack' ? whackGuide(r!.total, spec.diff === 'hard') : spec.game === 'sumo' ? sumoGuide() : spec.game === 'stack' ? stackGuide(r!.total) : spec.game === 'hook' ? hookGuide(r!.total) : spec.game === 'tower' ? towerGuide(r!.total) : ''}`
        : count === 'go'
        ? `<small>${t('round', { n: r!.round + 1 })} · ${roundLabel(spec)}</small><span class="go">${t('go')}</span>`
        : `<small>${t('round', { n: r!.round + 1 })} · ${roundLabel(spec)}</small><span>${count}</span>${spec.game === 'runner' ? runnerGuide(isSurvival(r!)) : spec.game === 'whack' ? whackGuide(r!.total, spec.diff === 'hard') : spec.game === 'sumo' ? sumoGuide() : spec.game === 'stack' ? stackGuide(r!.total) : spec.game === 'hook' ? hookGuide(r!.total) : spec.game === 'tower' ? towerGuide(r!.total) : ''}`
      : '';
  }
  quiet = false;
  requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- wiring
/** Confetti once per tournament result: later room updates (someone reconnecting) must not restart it. */
function renderRain(r: RoomView | null): void {
  const final = r?.state === 'final';
  const key = final ? `${r.code}:${r.standings?.join(',')}` : '';
  if (el.confettiRain.dataset.k !== key) {
    el.confettiRain.dataset.k = key;
    el.confettiRain.innerHTML = final ? confettiRain() : '';
  }
  el.confettiRain.hidden = !final;
}

/** A fight that just ended keeps its frame this long, so the winner's crown and confetti play before the result. */
const FIGHT_LINGER_MS = 4000;
/** Long enough for Liquid's last pour and tube-complete effect, the longest final animation. */
const FINISH_LINGER_MS = 2000;
/** When this player's game last reported its finish: the last animation started then. */
let finishedAt = 0;
let lingerUntil = 0;
let lingerTimer = 0;
let shown: RoomView | null = null;

let lastPresence = '';
/** Discord Rich Presence for this player; sent only when the text changes (Discord rate-limits it). */
function presence(r: RoomView | null): void {
  if (!discord || !r) return;
  const me = r.players.find((p) => p.id === store.playerId);
  const spec = r.rounds[r.round];
  const [details, state] =
    r.state === 'lobby' ? [t('rp.lobby'), t('rp.players', { n: r.players.length, max: LIMITS.maxPlayers })]
    : r.state === 'final' ? [t('rp.over'), r.standings?.includes(store.playerId) ? t('rp.place', { n: r.standings.indexOf(store.playerId) + 1, total: r.players.length }) : '']
    : [t('rp.round', { n: r.round + 1, total: r.rounds.length, game: GAMES[spec.game].label }),
      me && me.out !== null ? t('rp.out') : t('rp.left', { n: r.players.filter((p) => p.out === null).length })];
  if (details + state === lastPresence) return;
  lastPresence = details + state;
  discord.setActivity(details, state);
}

function render(r: RoomView | null): void {
  presence(r);
  const was = shown;
  if (r && was && was.code === r.code && isFight(was) && (was.state === 'playing') && (r.state === 'result' || r.state === 'final') && frame.key) {
    lingerUntil = Date.now() + FIGHT_LINGER_MS;
    const winner = r.players.find((p) => p.id === r.ranking[0]);
    const i = was.roster?.indexOf(r.ranking[0]) ?? -1;
    if (winner && winner.deadMs === null && i >= 0) frame.winner(i);
  }
  // This player just finished (or fell): the game reported it before its last move's animation, so let that play first.
  const a = was && me(was), b = r && me(r);
  if (r && was && was.code === r.code && was.round === r.round && was.state === 'playing' && !isFight(was) && frame.key
    && a && b && a.finishedMs === null && a.deadMs === null && (b.finishedMs !== null || b.deadMs !== null)) lingerUntil = Math.max(lingerUntil, finishedAt + FINISH_LINGER_MS);
  if (r && r.code === was?.code && Date.now() < lingerUntil && r.state !== 'lobby') {
    clearTimeout(lingerTimer);
    lingerTimer = window.setTimeout(() => render(room.room), lingerUntil - Date.now() + 20);
    shown = r;
    return;
  }
  shown = r;
  const soundAt = r?.state === 'lobby' ? el.lobbyActions : r?.state === 'final' ? el.stage : r ? el.arenaActions : document.body;
  if (el.btnSound.parentElement !== soundAt) soundAt.append(el.btnLang, el.btnSound);
  renderRain(r);
  // Music only while a round is being played; Sunset Drift plays its own.
  music(r?.state === 'playing' && r.rounds[r.round]?.game !== 'drift');
  el.home.hidden = !!r;
  el.lobby.hidden = r?.state !== 'lobby';
  el.arena.hidden = !r || r.state === 'lobby';
  if (r?.state !== 'lobby' || !isHost(r)) {
    drafts = 0;
    if (picker.open) picker.close();
  }
  if (!r) return frame.destroy();
  if (r.state === 'lobby') {
    frame.destroy();
    renderLobby(r);
  } else renderArena(r);
}

room.onRoom = (r) => {
  if (r) {
    sessionStorage.setItem('arena.room', r.code);
    homeErr(undefined); // in a room now: an old home error must not greet the player when they leave
  } else sessionStorage.removeItem('arena.room');
  render(r);
};
room.onError = (key, params) => {
  if (!room.room) homeErr(key, params);
  else toast(key, params);
};

el.nameInput.value = store.name;
const params = new URLSearchParams(location.search);
el.codeInput.value = (params.get('room') ?? '').replace(/\D/g, '').slice(0, 6);
// A reload mid-tournament rejoins the same seat.
const lastRoom = sessionStorage.getItem('arena.room');
// Discord: the launch's instance finds the room (and the seat), and a code saved by another launch would only fail.
if (lastRoom && store.name && !inDiscord) room.join(store.playerId, store.secret, store.name, lastRoom).catch(() => sessionStorage.removeItem('arena.room'));
// An invite link to a room that has closed (or never existed) says so at once, before anyone types a name.
const linked = el.codeInput.value;
if (linked.length === 6) {
  fetch(`/api/room/${linked}`)
    .then((res) => res.json() as Promise<{ exists: boolean }>)
    .then(({ exists }) => {
      if (exists || room.room) return;
      homeErr('err.roomGone', { code: linked });
      el.codeInput.value = '';
    })
    .catch(() => {}); // offline: the join attempt reports it
}
// ---------------------------------------------------------------- language
/** Relabels everything in place: a reload would restart a player's board mid-round. */
function relabel(): void {
  el.btnLang.textContent = lang().toUpperCase();
  namePlaceholder();
  finalistOptions();
  if (room.room) el.finalists.value = String(room.room.finalists ?? 'auto');
  soundIcon();
  lastCount = ''; // repaint the countdown overlay
  quiet = true;
  // The finished card's title relabels through data-i18n, so its animation doesn't replay.
  if (homeMsg) homeErr(homeMsg.key, homeMsg.p);
  if (toastMsg) el.toast.textContent = tr(toastMsg.key, toastMsg.p);
  if (picker.open) {
    picker.close();
    openPicker(pickFor);
  }
  if (room.room) render(room.room);
}
el.btnLang.addEventListener('click', () => setLang(lang() === 'vi' ? 'en' : 'vi'));
onLang(relabel);
applyStatic(document);
el.btnLang.textContent = lang().toUpperCase();

// ---------------------------------------------------------------- discord
if (inDiscord) {
  const label = (key: Key) => {
    el.btnCreate.dataset.i18n = key;
    el.btnCreate.textContent = t(key);
  };
  for (const e of [document.querySelector('.or'), el.joinForm]) e?.setAttribute('hidden', '');
  label('home.discordWait');
  el.btnCreate.disabled = true;
  // Outside links can't open in the Activity frame; Discord opens them after asking.
  document.querySelector<HTMLAnchorElement>('footer.credit a')?.addEventListener('click', (e) => {
    e.preventDefault();
    discord?.openLink((e.currentTarget as HTMLAnchorElement).href);
  });
  void startDiscord().then((d) => {
    discord = d;
    label('home.join');
    el.btnCreate.disabled = false;
    if (d.name) el.nameInput.value = d.name;
    // Enter once (this also takes a reloaded player back to their seat); after an error or a leave they press the button.
    if (room.room || el.nameInput.value.trim().length < 2) return;
    el.btnCreate.click();
  });
}

render(null);
tick();
