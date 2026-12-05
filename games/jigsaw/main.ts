// Xếp hình, embed-only: pieces start in the tray; dragged onto the frame, true neighbours snap and glue for good.
import type { Move } from '../registry.ts';
import { adjacent, COLS, edges, PIECES, ROWS, trayOrder } from './core/puzzle.ts';
import { drawPieces, hits, PAD, type Edges, type PieceCanvas } from './render/piece.ts';
import { onHostMessage, sendToHost } from '../shared/embed.ts';
import { followLang } from '../shared/i18n.ts';
import { sfx } from './sfx.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = { frame: $('frame'), tray: $('tray'), count: $('count'), gate: $('gate') };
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

function load(newSeed: number, url: string): void {
  seed = newSeed;
  ed = edges(seed);
  order = trayOrder(seed);
  groupOf = Array(PIECES).fill(null);
  groups = [];
  moves = [];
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

function layout(): void {
  if (!img) return;
  S = Math.max(24, Math.floor(Math.min(ui.frame.clientWidth / (COLS * 1.3), ui.frame.clientHeight / (ROWS * 1.3))));
  for (const g of groups) {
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
  const phone = innerWidth < 600;
  const cols = phone ? 5 : 10;
  const gap = 8, padding = 20;
  const width = (ui.tray.clientWidth - padding - gap * (cols - 1)) / cols;
  // Desktop: every piece fits in two rows; phones scroll.
  const cell = Math.floor(phone ? width : Math.min(width, (ui.tray.clientHeight - padding - gap) / 2));
  ui.tray.style.gridTemplateColumns = `repeat(${cols}, ${cell}px)`;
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
  if (!playing || !snap(g)) return;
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
  if (!playing || drag) return;
  const cv = pieceAt(e.clientX, e.clientY, ui.frame);
  const g = cv && groupOf[cv.piece];
  if (g) grab(g, e);
});

ui.tray.addEventListener('pointerdown', (e) => {
  if (!playing || drag) return;
  const cv = pieceAt(e.clientX, e.clientY, ui.tray);
  if (cv) press = { i: cv.piece, x: e.clientX, y: e.clientY, id: e.pointerId, mouse: e.pointerType === 'mouse' };
});

window.addEventListener('pointermove', (e) => {
  if (press && e.pointerId === press.id) {
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    if (Math.hypot(dx, dy) < 8) return;
    // Touch: a vertical swipe scrolls the tray; a sideways one picks the piece up.
    if (press.mouse || Math.abs(dx) > Math.abs(dy)) {
      const i = press.i;
      press = null;
      const [x, y] = frameXY(e);
      const g = newGroup(i, x - (i % COLS) - 0.5, y - Math.floor(i / COLS) - 0.5);
      grab(g, e);
    } else press = null;
  }
  if (!drag || e.pointerId !== drag.id) return;
  const [x, y] = frameXY(e);
  drag.g.x = x - drag.dx;
  drag.g.y = y - drag.dy;
  place(drag.g);
});

function release(e: PointerEvent, cancel: boolean): void {
  if (press && e.pointerId === press.id) {
    const i = press.i;
    press = null;
    if (!cancel) afterDrop(toFrame(i));
  }
  if (!drag || e.pointerId !== drag.id) return;
  const { g } = drag;
  drag = null;
  g.el.classList.remove('drag');
  document.body.classList.remove('dragging');
  const t = ui.tray.getBoundingClientRect();
  // A lone piece dropped on the tray goes back; glued groups stay on the frame.
  if (!cancel && g.pieces.length === 1 && e.clientY > t.top && e.clientY < t.bottom && e.clientX > t.left && e.clientX < t.right) return backToTray(g);
  clamp(g);
  place(g);
  if (!cancel) afterDrop(g);
}
window.addEventListener('pointerup', (e) => release(e, false));
window.addEventListener('pointercancel', (e) => release(e, true));

new ResizeObserver(() => layout()).observe(ui.frame);

followLang();
onHostMessage((m) => {
  if (m.type === 'arena:load') load(m.seed, m.image);
  else if (m.type === 'arena:start') start();
  else if (m.type === 'arena:stop') stop();
});
sendToHost({ type: 'arena:ready' });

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
