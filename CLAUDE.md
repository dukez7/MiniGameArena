# CLAUDE.md: MiniGame Arena

Room-based elimination tournaments of browser mini games. The arena page runs each round's game in a same-origin iframe;
a Fastify + WebSocket server owns rooms, seeds, clocks, ranking and elimination.
UI text is Vietnamese; code comments and commit messages are English.
The games were copied from the CyberLiquidTubes and NutSort-ColorSorting repos; those repos are not kept in sync.

## Commands
- `npm run dev`: Vite on :5173 plus API on :3000 (Vite proxies `/api`, including the WebSocket)
- `npm test`: Vitest. Run it from PowerShell: under Git Bash (`/e/...` paths) Vitest fails with "reading 'config'".
- `npm run e2e`: builds, then clicks Liquid Tubes' undo/restart in Edge (`PW_CHANNEL=chrome` to switch) and checks
  the board fills the page. Run it after any layout change to a game page.
- `npx tsc --noEmit`: typecheck (TypeScript 7; `erasableSyntaxOnly`, so no enums or parameter properties; imports end in `.ts`)
- `npm run build && npm start`: production; Fastify serves `dist/` and the API on `PORT`.
- Node 26 runs the server's `.ts` files directly (type stripping).

## Map
- `src/`: arena client. `main.ts` (screens: home → lobby → arena → final), `frame.ts` (`GameFrame`: iframe + postMessage),
  `net/room.ts` (WebSocket client, server clock offset), `net/protocol.ts` (client/server messages and `LIMITS`)
- `server/`: `index.ts` (Fastify), `arena.ts` (room hub + tournament state machine), `rules.ts` (pure: `rankRound`,
  `quota`, `eliminate`, `overallStandings`)
- `games/registry.ts`: server-safe game list (`create`, `apply`, `doneCount`); imports only each game's `core/`
- `games/shared/embed.ts`: `arena:*` postMessage protocol used by both games
- `games/liquid/`: Cyber Liquid Tubes (PixiJS), embed-only. `games/nut/`: Nut Sort (Three.js), embed-only.

## Invariants (don't break)
- The server is authoritative: it picks the seed when a round's countdown starts, measures time from `startAt`,
  replays every `progress`/`finish` move list through `games/registry.ts`, and rejects finishes after `endAt`.
  Client clocks are display only.
- Puzzles are deterministic: `generateLevel(diff, seed)` in each `core/` must keep its hash input, or replays break.
- Embed handshake: a game sends `arena:ready` once its listener is up; only then does the arena post `arena:load`
  (and `arena:start` if already due). Liquid's scene init is async, so posting on iframe `load` would lose messages.
- Room states: lobby → countdown (5 s) → playing → result (10 s) → … → final → (host reset) → lobby. Only known
  players can rejoin after the lobby. Players who drop or leave mid-tournament keep their seat until reset.
- Rule B: after each non-final round eliminate `max(timeouts, quota)` from the bottom, where quota spreads eliminations
  so the final has 3 players (2 if fewer than 4 started). Nobody finished → quota only. Always keep at least one.
- `[hidden] { display: none !important; }` is required in every stylesheet because `.btn` sets `display`.

## Testing in this environment
- No Python; the Playwright MCP does not work (no Chrome). Use `playwright-core` with `channel: 'msedge'` from the session
  scratchpad. Run the built server on a spare port (`PORT=3456 node server/index.ts`), one `browser.newContext()` per player.
- Open the arena with `?debug`: frames get `?debug` too. Liquid: `__clt.scene.onTap(i)` and `__clt.solve(state, cap)`;
  wait while `__clt.scene.animating`. Nut: dispatch `pointerdown` on `__nut.stage.renderer.domElement` at `__nut.boltScreen(i)`,
  moved up until `__nut.board.boltIndexAt(x, y, lifted) === i` (front rows cover back bolts). Solve once and re-solve
  only after a missed tap: re-solving every move makes the DFS oscillate between two states.
- The last finisher closes the round and the iframe is removed at once; don't await anything inside the frame after that tap.
- Always check a 390×844 viewport too.
