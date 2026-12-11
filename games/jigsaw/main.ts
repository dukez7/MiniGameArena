// Xếp hình, embed-only: pieces start in the tray; dragged onto the frame, true neighbours snap and glue for good.
import type { Move } from '../registry.ts';
import { adjacent, COLS, edges, PIECES, ROWS, trayOrder } from './core/puzzle.ts';
import { drawPieces, hits, PAD, type Edges, type PieceCanvas } from './render/piece.ts';
import { onHostMessage, sendPointer, sendToHost, watchMode, type Rect } from '../shared/embed.ts';
import { followLang } from '../shared/i18n.ts';
import { sfx } from './sfx.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = { frame: $('frame'), tray: $('tray'), count: $('count'), gate: $('gate'), target: $('target') };
const debug = new URLSearchParams(location.search).has('debug');
const FALLBACK = '/thumbs/liquid.jpg';
/** Drop within this share of a side from the true spot and the groups snap. */
const SNAP = 0.25;

/**
 * Glued pieces share one origin: where the picture's top-left cell sits on the frame, in cell units.
 * Two groups belong together exactly when their origins match, so snapping compares origins.
 */
interface Group { pieces: number[]; x: number; y: number; el: HTMLDivElement }

let seed = -1;
let ed: Edges = { h: [], v: [] };
let img: HTMLImageElement | null = null;
let order: number[] = [];
/** Group of each piece; null while it sits in the tray. */
let groupOf: (Group | null)[] = [];
let groups: Group[] = [];
let moves: Move[] = [];
let playing = false;
/** Side of a piece on the frame, CSS px. */
let S = 0;
/** Origin (cell units) of the target grid where the finished picture goes. */
let gx = 0, gy = 0;
/** The arena's spot for the tray (w = 0: none, so the tray goes under the board). */
let trayAt: Rect = { x: 0, y: 0, w: 0, h: 0 };
/** Phone layout: the tray is two rows under the board that scroll sideways. */
let row = false;
const GAP = 14;
const watching = watchMode();
/** Spectating: the watched player's joins still to play here (their list only grows), and when the next may. */
let watchQueue: Move[] = [];
let watchAt = 0;
/** Spectating: the watched player's drags arrive, so groups sit where they left them (else glued ones go on their spot). */
let mirrored = false;
/** Pointer sample modes: [x, y from the target grid in cells, piece, mode]. */
const DRAG = 1, DROP = 0, TO_TRAY = 2, HOVER = 3;
/** Room at the top of the board for the hint line. */
const HEAD = 34;

function load(newSeed: number, url: string): void {
  seed = newSeed;
  ed = edges(seed);
  order = trayOrder(seed);
  groupOf = Array(PIECES).fill(null);
  groups = [];
  moves = [];
  watchQueue = [];
  mirrored = false;
  if (cursor) cursor.hidden = true;
  playing = false;
  ui.gate.hidden = false;
  ui.frame.querySelectorAll('.cluster').forEach((n) => n.remove());
  const next = new Image();
  next.src = url || FALLBACK;
  next.decode()
    .catch(() => ((next.src = FALLBACK), next.decode()))
    .then(() => {
      if (seed !== newSeed) return;
      img = next;
      layout();
    })
    .catch(() => {});
}

function start(): void {
  playing = true;
  ui.gate.hidden = true;
}

function stop(): void {
  playing = false;
  press = null;
  drag?.g.el.classList.remove('drag');
  drag = null;
  document.body.classList.remove('dragging');
}

// ---------------------------------------------------------------- drawing

/** Frame size in cell units. */
const span = () => ({ w: ui.frame.clientWidth / S, h: ui.frame.clientHeight / S });

const px = (n: HTMLElement, r: Rect) => Object.assign(n.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });

/** Places the square board and the tray in the page. */
function arrange(): void {
  const W = innerWidth, H = innerHeight;
  row = !trayAt.w;
  if (!row) {
    // Board right next to the arena's side column, as tall as the page allows.
    const B = Math.max(120, Math.min(H - 8, trayAt.x - GAP - 4));
    px(ui.frame, { x: trayAt.x - GAP - B, y: (H - B) / 2, w: B, h: B });
    px(ui.tray, trayAt);
  } else {
    // The tray takes whatever height the square leaves, at least two rows of pieces.
    const B = Math.max(120, Math.min(W - 8, H - 150 - 18));
    const th = Math.max(150, H - B - 18);
    px(ui.frame, { x: (W - B) / 2, y: 4, w: B, h: B });
    px(ui.tray, { x: 4, y: B + 14, w: W - 8, h: th });
  }
  ui.tray.classList.toggle('row', row);
}

function layout(): void {
  arrange();
  if (!img) return;
  const B = ui.frame.clientWidth;
  const [ox, oy] = [gx, gy];
  S = Math.max(24, Math.floor(Math.min(B / (COLS + 0.9), (B - HEAD) / (ROWS + 0.6))));
  gx = (B / S - COLS) / 2;
  gy = (B + HEAD - ROWS * S) / 2 / S;
  px(ui.target, { x: gx * S, y: gy * S, w: COLS * S, h: ROWS * S });
  ui.target.style.backgroundSize = `${S}px ${S}px`;
  for (const g of groups) {
    // Groups keep their cell on the target grid when it moves.
    g.x += gx - ox;
    g.y += gy - oy;
    clamp(g);
    paintGroup(g);
  }
  paintTray();
  ui.count.textContent = `${moves.length} / ${PIECES - 1}`;
}

function paintGroup(g: Group): void {
  const cv = drawPieces(img!, g.pieces, S, ed);
  cv.style.left = `${cv.col * S - cv.pad}px`;
  cv.style.top = `${cv.row * S - cv.pad}px`;
  g.el.replaceChildren(cv);
  g.el.classList.toggle('joined', g.pieces.length > 1);
  place(g);
}

const place = (g: Group) => (g.el.style.transform = `translate(${g.x * S}px, ${g.y * S}px)`);

function paintTray(): void {
  const gap = 8, padding = 20;
  const W = ui.tray.clientWidth - padding, H = ui.tray.clientHeight - padding;
  let cell = 0, cols = 1;
  if (row) cell = Math.floor(Math.min(96, (H - gap) / 2));
  else {
    // The column count with the biggest cells that still fit every piece; below 64 px cells the tray scrolls instead.
    for (let c = 2; c <= 8; c++) {
      const rows = Math.ceil(PIECES / c);
      const s = Math.min((W - gap * (c - 1)) / c, (H - gap * (rows - 1)) / rows);
      if (s > cell) [cell, cols] = [s, c];
    }
    cell = Math.floor(Math.min(cell, 96));
    if (cell < 64) [cell, cols] = [64, Math.max(1, Math.floor((W + gap) / (64 + gap)))];
  }
  Object.assign(ui.tray.style, row
    ? { gridTemplateColumns: '', gridTemplateRows: `repeat(2, ${cell}px)`, gridAutoColumns: `${cell}px` }
    : { gridTemplateColumns: `repeat(${cols}, ${cell}px)`, gridTemplateRows: '', gridAutoColumns: '' });
  const side = cell / (1 + 2 * PAD);
  ui.tray.replaceChildren(
    ...order.filter((i) => !groupOf[i]).map((i) => {
      const cv = drawPieces(img!, [i], side, ed);
      cv.style.width = cv.style.height = `${cell}px`;
      return cv;
    }),
  );
}

// ---------------------------------------------------------------- moves

function newGroup(i: number, x: number, y: number): Group {
  const el = document.createElement('div');
  el.className = 'cluster';
  ui.frame.append(el);
  const g: Group = { pieces: [i], x, y, el };
  groupOf[i] = g;
  groups.push(g);
  paintGroup(g);
  paintTray();
  return g;
}

/** Keeps every piece of `g` inside the frame. */
function clamp(g: Group): void {
  const cs = g.pieces.map((i) => i % COLS), rs = g.pieces.map((i) => Math.floor(i / COLS));
  const { w, h } = span();
  g.x = Math.min(Math.max(g.x, -Math.min(...cs)), w - Math.max(...cs) - 1);
  g.y = Math.min(Math.max(g.y, -Math.min(...rs)), h - Math.max(...rs) - 1);
}

/** Glues `g` to every group it now lines up with; returns true if anything joined. */
function snap(g: Group): boolean {
  let joined = false;
  for (let again = true; again; ) {
    again = false;
    for (const o of groups) {
      if (o === g || Math.abs(o.x - g.x) > SNAP || Math.abs(o.y - g.y) > SNAP) continue;
      const pair = g.pieces.flatMap((p) => o.pieces.filter((q) => adjacent(p, q)).map((q): Move => [p, q]))[0];
      if (!pair) continue;
      merge(g, o, pair);
      joined = again = true;
      break;
    }
  }
  return joined;
}

/** Moves `g` onto `o`'s origin and glues them; `pair` is the move the server replays. */
function merge(g: Group, o: Group, pair: Move): void {
  moves.push(pair);
  g.x = o.x;
  g.y = o.y;
  g.pieces.push(...o.pieces);
  for (const i of o.pieces) groupOf[i] = g;
  o.el.remove();
  groups.splice(groups.indexOf(o), 1);
  clamp(g);
  paintGroup(g);
}

function afterDrop(g: Group): void {
  // The round is over (stop or time up): nothing glues any more.
  if (!playing) return;
  let joined = snap(g);
  if (!joined) {
    // Settle on the nearest cell of the target grid, right or wrong: the move alone must not tell a piece is in its spot.
    const [sx, sy] = [gx + Math.round(g.x - gx), gy + Math.round(g.y - gy)];
    if (Math.abs(g.x - sx) < SNAP && Math.abs(g.y - sy) < SNAP) {
      [g.x, g.y] = [sx, sy];
      clamp(g);
      place(g);
      joined = snap(g);
    }
  }
  // Only a real join (a true neighbour) makes the snap sound.
  if (!joined) return;
  sfx.snap();
  ui.count.textContent = `${moves.length} / ${PIECES - 1}`;
  if (groups.length === 1 && groups[0].pieces.length === PIECES) {
    playing = false;
    sfx.win();
    sendToHost({ type: 'arena:finish', moves });
  } else sendToHost({ type: 'arena:progress', moves });
}

/** First spot on the frame where a lone piece `i` overlaps nothing. */
function freeSpot(i: number): [number, number] {
  const { w, h } = span();
  const taken = groups.flatMap((g) => g.pieces.map((p) => [g.x + (p % COLS), g.y + Math.floor(p / COLS)]));
  // Start below the hint line at the top of the frame.
  for (let y = 40 / S; y <= h - 1.1; y += 0.5)
    for (let x = 0.1; x <= w - 1.1; x += 0.5)
      if (taken.every(([tx, ty]) => Math.abs(tx - x) >= 1.15 || Math.abs(ty - y) >= 1.15)) return [x - (i % COLS), y - Math.floor(i / COLS)];
  return [Math.random() * (w - 1) - (i % COLS), Math.random() * (h - 1) - Math.floor(i / COLS)];
}

function toFrame(i: number): Group {
  const g = newGroup(i, ...freeSpot(i));
  clamp(g);
  place(g);
  return g;
}

/** Smaller groups above bigger ones, so a dropped picture never hides a loose piece under it. */
function restack(): void {
  const size = new Map<Element, number>(groups.map((g) => [g.el, g.pieces.length]));
  const order = [...ui.frame.children].filter((el) => size.has(el));
  order.sort((a, b) => size.get(b)! - size.get(a)!);
  for (const el of order) ui.frame.append(el);
  if (cursor) ui.frame.append(cursor);
}

function backToTray(g: Group): void {
  groupOf[g.pieces[0]] = null;
  g.el.remove();
  groups.splice(groups.indexOf(g), 1);
  paintTray();
}

// ---------------------------------------------------------------- input

/** The piece canvas under a viewport point, skipping transparent corners. */
function pieceAt(x: number, y: number, within: HTMLElement): PieceCanvas | null {
  for (const el of document.elementsFromPoint(x, y)) {
    if (!(el instanceof HTMLCanvasElement) || !within.contains(el)) continue;
    const cv = el as PieceCanvas, r = cv.getBoundingClientRect();
    // Tray canvases are scaled by CSS: map back to the size the path was built at.
    const scale = cv.width / Math.min(2, devicePixelRatio || 1) / r.width;
    if (hits(cv, (x - r.left) * scale, (y - r.top) * scale)) return cv;
  }
  return null;
}

let drag: { g: Group; dx: number; dy: number; id: number } | null = null;
let press: { i: number; x: number; y: number; id: number; mouse: boolean } | null = null;

const frameXY = (e: PointerEvent) => {
  const r = ui.frame.getBoundingClientRect();
  return [(e.clientX - r.left) / S, (e.clientY - r.top) / S];
};

function grab(g: Group, e: PointerEvent): void {
  const [x, y] = frameXY(e);
  drag = { g, dx: x - g.x, dy: y - g.y, id: e.pointerId };
  ui.frame.append(g.el); // on top
  g.el.classList.add('drag');
  document.body.classList.add('dragging');
  sfx.pick();
}

ui.frame.addEventListener('pointerdown', (e) => {
  if (!playing || drag || watching) return;
  const cv = pieceAt(e.clientX, e.clientY, ui.frame);
  const g = cv && groupOf[cv.piece];
  if (g) grab(g, e);
});

ui.tray.addEventListener('pointerdown', (e) => {
  if (!playing || drag || watching) return;
  const cv = pieceAt(e.clientX, e.clientY, ui.tray);
  if (cv) press = { i: cv.piece, x: e.clientX, y: e.clientY, id: e.pointerId, mouse: e.pointerType === 'mouse' };
});

window.addEventListener('pointermove', (e) => {
  if (press && e.pointerId === press.id) {
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    if (Math.hypot(dx, dy) < 8) return;
    // Touch: a swipe along the tray scrolls it; one across picks the piece up.
    if (press.mouse || (row ? Math.abs(dy) > Math.abs(dx) : Math.abs(dx) > Math.abs(dy))) {
      const i = press.i;
      press = null;
      const [x, y] = frameXY(e);
      const g = newGroup(i, x - (i % COLS) - 0.5, y - Math.floor(i / COLS) - 0.5);
      grab(g, e);
    } else press = null;
  }
  if (!drag || e.pointerId !== drag.id) {
    if (playing && !watching && e.pointerType === 'mouse') {
      const [x, y] = frameXY(e);
      sendPointer([x - gx, y - gy, -1, HOVER]);
    }
    return;
  }
  const [x, y] = frameXY(e);
  drag.g.x = x - drag.dx;
  drag.g.y = y - drag.dy;
  place(drag.g);
  share(drag.g, DRAG);
});

/** Tells spectators where group `g` is now (by one of its pieces). */
function share(g: Group, mode: number): void {
  sendPointer([g.x - gx, g.y - gy, g.pieces[0], mode]);
}

/** Drop done: where the group settled, or that a lone piece went back to the tray. */
function shareDrop(g: Group, piece: number): void {
  if (groups.includes(g)) share(g, DROP);
  else sendPointer([0, 0, piece, TO_TRAY]);
}

function release(e: PointerEvent, cancel: boolean): void {
  if (press && e.pointerId === press.id) {
    const i = press.i;
    press = null;
    if (!cancel) {
      const g = toFrame(i);
      afterDrop(g);
      restack();
      shareDrop(g, i);
    }
  }
  if (!drag || e.pointerId !== drag.id) return;
  const { g } = drag;
  drag = null;
  g.el.classList.remove('drag');
  document.body.classList.remove('dragging');
  const t = ui.tray.getBoundingClientRect();
  // A lone piece dropped on the tray goes back; glued groups stay on the frame.
  if (!cancel && g.pieces.length === 1 && e.clientY > t.top && e.clientY < t.bottom && e.clientX > t.left && e.clientX < t.right) {
    backToTray(g);
    return shareDrop(g, g.pieces[0]);
  }
  clamp(g);
  place(g);
  if (!cancel) afterDrop(g);
  restack();
  shareDrop(g, g.pieces[0]);
}
window.addEventListener('pointerup', (e) => release(e, false));
window.addEventListener('pointercancel', (e) => release(e, true));

addEventListener('resize', layout);
layout();

followLang();
onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.seed, m.image);
  else if (m.type === 'arena:start') start();
  else if (m.type === 'arena:stop') stop();
  else if (m.type === 'arena:pointer') {
    if (watching && m.p.length === 4) watchPointer(m.p);
  } else if (m.type === 'arena:feed') watchQueue.push(...m.moves.slice(moves.length + watchQueue.length));
  else if (m.type === 'arena:tray') {
    trayAt = m;
    layout();
  }
});
sendToHost({ type: 'arena:ready' });

let cursor: HTMLElement | null = null;

/** Spectating: shows the watched player's mouse, or moves the group they drag to where they have it. */
function watchPointer([x, y, piece, mode]: number[]): void {
  if (!img || !playing || !Number.isInteger(piece) || piece >= PIECES) return;
  if (!cursor) {
    cursor = document.createElement('div');
    cursor.className = 'peer-cursor';
    ui.frame.append(cursor);
  }
  const { w, h } = span();
  const [cx, cy] = [gx + x, gy + y];
  cursor.hidden = mode !== HOVER || cx < 0 || cy < 0 || cx > w || cy > h;
  if (mode === HOVER) {
    cursor.style.transform = `translate(${cx * S}px, ${cy * S}px)`;
    return;
  }
  if (piece < 0) return;
  mirrored = true;
  let g = groupOf[piece];
  if (mode === TO_TRAY) {
    if (g?.pieces.length === 1) backToTray(g);
    return;
  }
  if (g) [g.x, g.y] = [cx, cy];
  else g = newGroup(piece, cx, cy);
  clamp(g);
  place(g);
  if (mode === DRAG && !g.el.classList.contains('drag')) {
    ui.frame.append(g.el);
    g.el.classList.add('drag');
  } else if (mode !== DRAG) {
    g.el.classList.remove('drag');
    restack();
  }
  ui.frame.append(cursor);
}

/** Spectating: glues the next pair the watched player joined and shows the group where it belongs in the picture. */
function watchNext(): void {
  const now = performance.now();
  if (!img || !playing || !watchQueue.length || now < watchAt) return;
  watchAt = now + 300;
  // A backlog (frame opened mid-round) is glued at once; only the latest join is shown live.
  while (watchQueue.length > 1) watchJoin(watchQueue.shift()!);
  if (watchJoin(watchQueue.shift()!)) sfx.snap();
  restack();
  ui.count.textContent = `${moves.length} / ${PIECES - 1}`;
}

function watchJoin(pair: Move): boolean {
  const [a, b] = pair;
  const ga = groupOf[a] ?? toFrame(a), gb = groupOf[b] ?? toFrame(b);
  if (ga === gb) return false;
  merge(ga, gb, pair);
  if (!mirrored) [ga.x, ga.y] = [gx, gy];
  place(ga);
  return true;
}
if (watching) {
  setInterval(watchNext, 50);
  document.body.classList.add('watch');
}

if (debug) {
  const ready = () => new Promise<void>((r) => { const t = () => (img && playing ? r() : setTimeout(t, 50)); t(); });
  /** Glues the groups of a and b as a player would: a's group lands on b's. */
  const join = (a: number, b: number) => {
    const ga = groupOf[a] ?? toFrame(a), gb = groupOf[b] ?? toFrame(b);
    if (ga === gb || !adjacent(a, b)) return false;
    ga.x = gb.x;
    ga.y = gb.y;
    afterDrop(ga);
    return true;
  };
  (window as unknown as { __jigsaw: object }).__jigsaw = {
    join,
    groups: () => groups.length + groupOf.filter((g) => !g).length,
    get moves() { return moves; },
    get started() { return playing && !!img; },
    /** Joins every row, then the rows, waiting `delay` ms between joins. */
    async solveAll(delay = 0) {
      await ready();
      const pairs: Move[] = [];
      for (let r = 0; r < ROWS; r++) for (let c = 1; c < COLS; c++) pairs.push([r * COLS + c, r * COLS + c - 1]);
      for (let r = 1; r < ROWS; r++) pairs.push([r * COLS, (r - 1) * COLS]);
      for (const [a, b] of pairs) {
        if (!playing) break;
        join(a, b);
        if (delay) await new Promise((r) => setTimeout(r, delay));
      }
      return moves.length;
    },
  };
}
