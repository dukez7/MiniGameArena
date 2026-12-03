import { DIFFS, GAMES, type DiffKey, type GameId } from '../games/registry.ts';
import { GameFrame } from './frame.ts';
import { LIMITS, type PlayerView, type RoomView, type RoundSpec } from './net/protocol.ts';
import { RoomClient } from './net/room.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const el = {
  home: $('home'),
  nameInput: $<HTMLInputElement>('nameInput'),
  btnCreate: $<HTMLButtonElement>('btnCreate'),
  joinForm: $<HTMLFormElement>('joinForm'),
  codeInput: $<HTMLInputElement>('codeInput'),
  homeErr: $('homeErr'),
  lobby: $('lobby'),
  roomCode: $<HTMLButtonElement>('roomCode'),
  btnLeave: $<HTMLButtonElement>('btnLeave'),
  playerCount: $('playerCount'),
  players: $<HTMLOListElement>('players'),
  rounds: $<HTMLOListElement>('rounds'),
  btnAddRound: $<HTMLButtonElement>('btnAddRound'),
  lobbyHint: $('lobbyHint'),
  btnStart: $<HTMLButtonElement>('btnStart'),
  arena: $('arena'),
  roundTitle: $('roundTitle'),
  roundSub: $('roundSub'),
  timeLeft: $('timeLeft'),
  finishedCount: $('finishedCount'),
  stage: $('stage'),
  stageMsg: $('stageMsg'),
  countdown: $('countdown'),
  ranking: $('ranking'),
  rankingTitle: $('rankingTitle'),
  rankList: $<HTMLOListElement>('rankList'),
  rankingFoot: $('rankingFoot'),
  btnReset: $<HTMLButtonElement>('btnReset'),
  toast: $('toast'),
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
function toast(msg: string): void {
  el.toast.textContent = msg;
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
const frame = new GameFrame(el.stage, (m) => {
  if (m.type === 'arena:progress') room.send({ t: 'progress', moves: m.moves });
  else if (m.type === 'arena:finish') room.send({ t: 'finish', moves: m.moves });
});

const me = (r: RoomView) => r.players.find((p) => p.id === store.playerId);
const isHost = (r: RoomView) => r.hostId === store.playerId;
const playerName = (r: RoomView, id: string) => r.players.find((p) => p.id === id)?.name ?? '?';
const roundLabel = (s: RoundSpec) => `${GAMES[s.game].label} · ${DIFFS[s.diff].label}`;

// ---------------------------------------------------------------- home
function readName(): string | null {
  const name = el.nameInput.value.replace(/\s+/g, ' ').trim();
  if (name.length < 2) {
    el.homeErr.textContent = 'Tên cần từ 2 đến 16 ký tự.';
    el.nameInput.focus();
    return null;
  }
  store.name = name;
  return name;
}

el.btnCreate.addEventListener('click', () => {
  const name = readName();
  if (name) room.create(store.playerId, store.secret, name).catch((e: Error) => (el.homeErr.textContent = e.message));
});

el.joinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = readName();
  if (!name) return;
  const code = el.codeInput.value.replace(/\D/g, '');
  if (code.length !== 6) {
    el.homeErr.textContent = 'Mã phòng gồm đúng 6 chữ số.';
    return;
  }
  room.join(store.playerId, store.secret, name, code).catch((err: Error) => (el.homeErr.textContent = err.message));
});
el.codeInput.addEventListener('input', () => (el.codeInput.value = el.codeInput.value.replace(/\D/g, '').slice(0, 6)));

// ---------------------------------------------------------------- lobby
function renderLobby(r: RoomView): void {
  el.roomCode.textContent = r.code;
  const host = isHost(r);
  el.playerCount.textContent = `${r.players.length}/${LIMITS.maxPlayers}`;
  el.players.innerHTML = r.players
    .map(
      (p) => `<li class="${p.id === store.playerId ? 'me' : ''}${p.connected ? '' : ' off'}">
        <span class="nm">${escapeHtml(p.name)}</span>${p.id === r.hostId ? '<small>chủ phòng</small>' : ''}
      </li>`,
    )
    .join('');

  el.rounds.innerHTML = r.rounds
    .map((s, i) =>
      host
        ? `<li data-i="${i}">
            <span class="no">${i + 1}</span>
            <select data-k="game" aria-label="Game">${(Object.keys(GAMES) as GameId[])
              .map((g) => `<option value="${g}"${g === s.game ? ' selected' : ''}>${GAMES[g].label}</option>`)
              .join('')}</select>
            <select data-k="diff" aria-label="Độ khó">${(Object.keys(DIFFS) as DiffKey[])
              .map((d) => `<option value="${d}"${d === s.diff ? ' selected' : ''}>${DIFFS[d].label}</option>`)
              .join('')}</select>
            <label class="limit"><input data-k="limitSec" type="number" min="${LIMITS.minLimitSec}" max="${LIMITS.maxLimitSec}" step="10" value="${s.limitSec}" aria-label="Giới hạn giây" /> giây</label>
            <span class="tools">
              <button type="button" data-act="up" aria-label="Lên"${i === 0 ? ' disabled' : ''}>↑</button>
              <button type="button" data-act="down" aria-label="Xuống"${i === r.rounds.length - 1 ? ' disabled' : ''}>↓</button>
              <button type="button" data-act="del" aria-label="Xoá"${r.rounds.length === 1 ? ' disabled' : ''}>✕</button>
            </span>
          </li>`
        : `<li><span class="no">${i + 1}</span><span>${roundLabel(s)}</span><span class="muted">${clock(s.limitSec * 1000)}</span></li>`,
    )
    .join('');

  const ready = r.players.filter((p) => p.connected).length;
  el.btnAddRound.hidden = !host || r.rounds.length >= LIMITS.maxRounds;
  el.btnStart.hidden = !host;
  el.btnStart.disabled = ready < LIMITS.minPlayers;
  el.lobbyHint.textContent = host
    ? ready < LIMITS.minPlayers
      ? 'Cần ít nhất 2 người. Gửi mã phòng cho bạn bè.'
      : `${ready} người sẵn sàng. Mỗi màn có thể loại bớt người chậm nhất.`
    : 'Đang chờ chủ phòng chọn màn và bắt đầu.';
}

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
    if (t.dataset.k === 'game') s.game = t.value as GameId;
    else if (t.dataset.k === 'diff') {
      s.diff = t.value as DiffKey;
      s.limitSec = LIMITS.defaultLimitSec[s.diff];
    } else if (t.dataset.k === 'limitSec') s.limitSec = Number(t.value);
  });
});

el.rounds.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
  if (!b) return;
  const i = Number(b.closest('li')?.dataset.i);
  editRounds((rs) => {
    const j = b.dataset.act === 'up' ? i - 1 : i + 1;
    if (b.dataset.act === 'del') rs.splice(i, 1);
    else if (rs[j]) [rs[i], rs[j]] = [rs[j], rs[i]];
  });
});

el.btnAddRound.addEventListener('click', () =>
  editRounds((rs) => {
    const last = rs[rs.length - 1];
    const diff = last?.diff ?? 'easy';
    rs.push({ game: last?.game === 'liquid' ? 'nut' : 'liquid', diff, limitSec: LIMITS.defaultLimitSec[diff] });
  }),
);
el.btnStart.addEventListener('click', () => room.send({ t: 'start' }));
el.btnLeave.addEventListener('click', () => room.leave());
el.roomCode.addEventListener('click', () => {
  const link = `${location.origin}/?room=${el.roomCode.textContent}`;
  void navigator.clipboard?.writeText(link).then(() => toast('Đã sao chép link mời'));
});

// ---------------------------------------------------------------- arena
function statusOf(r: RoomView, p: PlayerView): string {
  const pct = r.total ? Math.round((p.done / r.total) * 100) : 0;
  if (p.finishedMs !== null) return formatTime(p.finishedMs);
  if (p.timedOut) return `Hết giờ · ${pct}%`;
  return `Đang chơi · ${pct}%`;
}

function renderRanking(r: RoomView): void {
  const final = r.state === 'final' && r.standings;
  const ids = final ? r.standings! : r.ranking;
  el.rankingTitle.textContent = final ? 'Bảng xếp hạng chung cuộc' : `Bảng xếp hạng màn ${r.round + 1}`;
  el.rankList.innerHTML = ids
    .map((id, i) => {
      const p = r.players.find((x) => x.id === id);
      if (!p) return '';
      const out = !final && r.eliminated.includes(id);
      const sub = final ? (p.out === null ? 'Vào chung kết' : `Bị loại ở màn ${p.out + 1}`) : statusOf(r, p);
      return `<li class="${id === store.playerId ? 'me' : ''}${out ? ' out' : ''}${final && i === 0 ? ' champ' : ''}">
        <span class="rk">${i + 1}</span>
        <span class="nm">${escapeHtml(p.name)}${p.connected ? '' : ' <small>mất kết nối</small>'}</span>
        <span class="st">${sub}${out ? '<small>bị loại</small>' : ''}</span>
      </li>`;
    })
    .join('');
  el.rankingFoot.textContent =
    r.state === 'playing' || r.state === 'countdown' ? 'Cập nhật trực tiếp.' : r.state === 'result' ? 'Người bị loại vẫn xem được đến hết giải.' : '';
  el.btnReset.hidden = !(final && isHost(r));
}

function renderArena(r: RoomView): void {
  const spec = r.rounds[r.round];
  const self = me(r);
  const inRace = !!self && self.out === null;
  const live = r.state === 'countdown' || r.state === 'playing';

  el.roundTitle.textContent = r.state === 'final' ? 'Kết thúc giải' : `Màn ${r.round + 1}/${r.rounds.length}`;
  el.roundSub.textContent = r.state === 'final' ? '' : roundLabel(spec);
  const racers = r.players.filter((p) => p.out === null || (r.state === 'result' && p.out === r.round));
  el.finishedCount.textContent = live ? `${racers.filter((p) => p.finishedMs !== null).length}/${racers.length} đã xong` : '';

  // The game frame lives only while this player races the current round.
  if (live && inRace && r.seed !== null) {
    const key = `${r.code}:${r.round}:${r.seed}`;
    if (frame.key !== key) frame.load(key, spec.game, spec.diff, r.seed);
  } else frame.destroy();

  const showRank = !live || !inRace || self?.finishedMs !== null;
  el.ranking.hidden = !showRank;
  el.arena.classList.toggle('watching', !live || !inRace);
  if (showRank) renderRanking(r);
  renderStageMsg(r);
}

function renderStageMsg(r: RoomView): void {
  const self = me(r);
  let msg = '';
  if (r.state === 'final') {
    const champ = r.standings?.[0];
    msg = champ ? `🏆 Vô địch: <b>${escapeHtml(playerName(r, champ))}</b>` : 'Giải đấu kết thúc';
  } else if (r.state === 'result') {
    const outNames = r.eliminated.map((id) => escapeHtml(playerName(r, id)));
    const iOut = r.eliminated.includes(store.playerId);
    msg = `${iOut ? 'Bạn đã bị loại ở màn này.' : outNames.length ? `Bị loại: <b>${outNames.join(', ')}</b>` : 'Không ai bị loại.'}
      <span class="next" id="nextIn"></span>`;
  } else if (self && self.out !== null) {
    msg = `Bạn đã bị loại ở màn ${self.out + 1}. Theo dõi bảng xếp hạng đến khi có người vô địch nhé.`;
  }
  el.stageMsg.hidden = !msg;
  el.stageMsg.innerHTML = msg;
}

el.btnReset.addEventListener('click', () => room.send({ t: 'reset' }));

/** Per-frame: countdown overlay, time left, start/stop signals to the game. */
let lastCount = '';
let stoppedKey = '';
function tick(): void {
  const r = room.room;
  const now = room.serverNow();
  let count = '';
  if (r && (r.state === 'countdown' || r.state === 'playing') && r.startAt !== null && r.endAt !== null) {
    const toGo = r.startAt - now;
    if (toGo > 0) count = String(Math.ceil(toGo / 1000));
    else if (toGo > -800) count = 'Bắt đầu!';
    if (toGo <= 0 && frame.key) frame.start();
    if (now >= r.endAt && frame.key && stoppedKey !== frame.key) {
      stoppedKey = frame.key;
      frame.stop();
    }
    el.timeLeft.textContent = clock(r.endAt - Math.max(now, r.startAt));
    el.timeLeft.classList.toggle('low', r.endAt - now < 15_000);
  } else if (r?.state === 'result' && r.nextAt !== null) {
    el.timeLeft.textContent = '';
    const next = document.getElementById('nextIn');
    if (next) next.textContent = `Màn tiếp theo sau ${Math.max(0, Math.ceil((r.nextAt - now) / 1000))} giây`;
  } else el.timeLeft.textContent = '';
  if (count !== lastCount) {
    lastCount = count;
    el.countdown.hidden = !count;
    el.countdown.innerHTML = count ? `<span>${count}</span>` : '';
  }
  requestAnimationFrame(tick);
}

// ---------------------------------------------------------------- wiring
function render(r: RoomView | null): void {
  el.home.hidden = !!r;
  el.lobby.hidden = r?.state !== 'lobby';
  el.arena.hidden = !r || r.state === 'lobby';
  if (!r) return frame.destroy();
  if (r.state === 'lobby') {
    frame.destroy();
    renderLobby(r);
  } else renderArena(r);
}

room.onRoom = (r) => {
  if (r) sessionStorage.setItem('arena.room', r.code);
  else sessionStorage.removeItem('arena.room');
  render(r);
};
room.onError = (msg) => {
  if (!room.room) el.homeErr.textContent = msg;
  else toast(msg);
};

el.nameInput.value = store.name;
const params = new URLSearchParams(location.search);
el.codeInput.value = (params.get('room') ?? '').replace(/\D/g, '').slice(0, 6);
// A reload mid-tournament rejoins the same seat.
const lastRoom = sessionStorage.getItem('arena.room');
if (lastRoom && store.name) room.join(store.playerId, store.secret, store.name, lastRoom).catch(() => sessionStorage.removeItem('arena.room'));
render(null);
tick();
