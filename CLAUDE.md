# CLAUDE.md: MiniGame Arena

Room-based elimination tournaments of browser mini games. The arena page runs each round's game in a same-origin iframe;
a Fastify + WebSocket server owns rooms, seeds, clocks, ranking and elimination.
UI text is Vietnamese or English (VI/EN button, default VI); code comments and commit messages are English.
The games were copied from the CyberLiquidTubes and NutSort-ColorSorting repos; those repos are not kept in sync.

## Commands
- `npm run dev`: Vite on :5173 plus API on :3000 (Vite proxies `/api`, including the WebSocket)
- `npm test`: Vitest. Run it from PowerShell: under Git Bash (`/e/...` paths) Vitest fails with "reading 'config'".
- `npm run e2e` (~5 min, Edge; `PW_CHANNEL=chrome` to switch): builds, then `e2e/liquid-controls.mjs` (undo/restart
  real clicks, board fills the page), `e2e/tournament.mjs` (3 players, one eliminated, podium) and `e2e/host-out.mjs`
  (host eliminated, tournament continues, host resets), `e2e/runner.mjs` (goal round with a restart, one-life
  final ends at last one standing), `e2e/whack-page.mjs` (Rat Smash at 390×844: holes above the dock, real clicks
  score and cost), `e2e/whack.mjs` (goal round, idle player out, final is a goal race) and `e2e/jigsaw.mjs` (host
  uploads a photo, first finisher cuts the clock to 10 s, idle player out). Shared setup, solvers and
  autopilots: `e2e/arena.mjs` (rounds take `{ game, limit, diff?, goal?, photo? }`). Run only for big changes or new features (once, when done, only the scripts they touch); small fixes and tweaks need just `tsc`, `npm test` and a screenshot.
- `npx tsc --noEmit`: typecheck (TypeScript 7; `erasableSyntaxOnly`, so no enums or parameter properties; imports end in `.ts`)
- `npm run build && npm start`: production; Fastify serves `dist/` and the API on `PORT`.
- Node 26 runs the server's `.ts` files directly (type stripping).

## Map
- `src/`: arena client. `main.ts` (screens: home → lobby → arena → final), `frame.ts` (`GameFrame`: iframe + postMessage),
  `net/room.ts` (WebSocket client, server clock offset), `net/protocol.ts` (client/server messages and `LIMITS`)
- `server/`: `index.ts` (Fastify), `arena.ts` (room hub + tournament state machine), `rules.ts` (pure: `rankRound`,
  `quota`, `eliminate`, `overallStandings`)
- `games/registry.ts`: server-safe game list; imports only each game's `core/`. Puzzles: `create`, `apply`, `doneCount`.
  Timed games: `createSession`, `advance`, `status`, `goal`, `maxAction` (the server reaches each sim only through these).
- `games/shared/embed.ts`: `arena:*` postMessage protocol used by every game
- `games/shared/i18n.ts`: every UI string, VI and EN (`en` is typed: a missing key fails tsc). Dynamic text uses
  `t(key, params)`; static HTML uses `data-i18n` / `-aria` / `-title` / `-ph`. Choice in `localStorage['arena.lang']`;
  switching relabels in place (no reload), game frames follow via the `storage` event (`followLang()`). The server
  sends error keys (`{t:'error', key, params}`, HTTP `{error: key}`), never text. Game names stay English.
- `games/liquid/`: Cyber Liquid Tubes (PixiJS), embed-only. `games/nut/`: Nut Sort (Three.js), embed-only.
- `games/runner/`: Neon Runner (Canvas 2D endless runner), embed-only. `core/sim.ts` is a deterministic 60 Hz sim
  (`createRun`/`step`/`advance` for one run, `createSession`/`advanceSession` for a player's whole round with
  `RESTART` and a goal, `autopilot`) shared by the page and the server. Hard: drones bob (`droneBob`), and pylons
  placed in the round's last third slide (`pylonSlide`, `Session.slideFrom` from `arena:load`'s `limit`), plus `gates`:
  laser gates (`LASER`, switch level 18–30 ticks before the runner arrives, computed by `arrival()`, as speed depends on
  the tick only) and tunnels (`CEILING` at `CEIL_Y`: only a tap jump fits); laser windmills
  (`WINDMILL` from `WINDMILL_FROM` into a run, blades down = duck, flat = don't jump; angles via the polynomial `dsin`, never `Math.sin`, so replays
  match on every engine). The runner is drawn as Jet (jetpack pilot, `drawBot`/`poseOf` in `main.ts`). The autopilot's plans must land 30 ticks
  after their last input; its double tap-jump plans get it through tunnels.
- `games/jigsaw/`: Jigsaw (plain DOM, one canvas per loose piece or glued group), embed-only. `core/puzzle.ts`: fixed
  5×4 cut, `adjacent`, seeded `edges` (tab shapes) and `trayOrder`. Registry kind `puzzle`: state = groups of glued
  pieces, a move `[a, b]` glues the groups of two true neighbours, `total` = 19. On the page a group's origin is the
  picture's top-left cell, so two groups snap when their origins are within 0.25 cells. One mode (`diff` stored as
  `medium`), default 180 s. Photos: the host's page centre-crops to 5:4, 1000×800 JPEG, `POST /api/room/:code/images`
  (headers `x-player-id`/`x-secret`; host, lobby, JPEG, ≤ 512 KB), kept in memory per room (`Room.images`, at most
  `LIMITS.maxImages`, unreferenced ones evicted); `RoundSpec.image` holds the id, `cleanRounds` keeps it only for jigsaw
  rounds and ids of this room; `arena:load.image` carries the URL (same-origin paths only); no photo: `/thumbs/liquid.jpg`.
  Guests don't see the photo before the round.
- `games/whack/`: Rat Smash (PixiJS + GSAP whack-a-rat), embed-only. `core/sim.ts`: where rats and bombs pop depends
  only on (diff, seed, tick); taps `[tick, hole]` score +1 / +3 golden rat (Juejue, `GOLD`: medium and hard, up half as
  long) / −1 miss / −3 bomb, never below 0; `goalFor` = 60% of the plain rats before the limit (min 5), unless the host
  set `RoundSpec.goal` (Rat Smash only, 1..`LIMITS.maxGoal`, kept by `cleanRounds`). `render/`: `Board` (9 / 12 / 16 holes by difficulty in the grid with the biggest cells, masks, pop animation), `Fx` (particles, text, shake),
  `art.ts` (procedural neon art); `audio/sfx.ts` WebAudio.

## How the pieces fit (read this before opening files)
- Protocol: client → server `create`/`join` (playerId + per-player `secret`, both in localStorage; a known playerId with
  the wrong secret is refused), host-only `setRounds`/`start` (lobby) and `reset` (final), player `progress`/`finish`
  (move lists). Server → client: one `RoomView` snapshot per change, plus errors. `LIMITS` in `src/net/protocol.ts`.
- `server/arena.ts`: `createArena(cleanName)` returns the hub. `beginRound` picks the seed and arms the countdown/end
  timers; `closeRound` ranks (`rules.ts`), eliminates and schedules the next round or `final`. If the host drops,
  `tidy` hands host to a connected player. An eliminated host stays host and can still `reset` at the final.
  The host *leaving* (`leave`, any state) closes the room: everyone else gets `{t:'closed'}` and goes home.
- Registry kinds: `puzzle` (liquid, nut: move lists replayed via `create`/`apply`/`doneCount`) and `survival` (timed:
  runner and whack; `progress`/`finish` carry an input log `[sessionTick, action]`; for runner `finish` means "goal
  reached" or "I fell" in the final). `arena:load` carries `goal` (runner: ticks, 0 = one life; whack: points, also
  > 0 in the final, so a whack final is a goal race). The server judges timed games
  `GRACE_MS` behind real time every `JUDGE_MS`, rejects inputs too far ahead, and closes the round at `endAt + GRACE`.
- Ranking: finishers by time, then non-finishers by best % done (earlier reach wins ties). Timeouts are eliminated.
- `src/main.ts` renders everything from the latest `RoomView`: `renderLobby` (round editor, host only: each round's game button opens the `#gamePicker` dialog of cards with `public/thumbs/{game}.jpg`, `BLURB`; difficulty is `.seg` buttons), `renderArena`
  (iframe only while the round is live and you are still racing; `.arena` classes `racing` / `watching` / `final`),
  `renderRanking` (live rows with a progress bar, own row tagged "bạn"; hidden at the final),
  `renderStageMsg` (`#banner`: only this player's status; `finalCard` podium 2-1-3, everyone else listed below it, `#btnReset`), `renderWinCard`
  (finished card with rank and confetti while others race), `tick` (clock and the `#countdown` overlay).
- Arena layout: wide screens are three columns, `header.bar` as the left info panel (round, clock, colours done, how to
  play), the framed glowing `.stage`, the ranking. At ≤1080px the same `header.bar` is a top bar and `.wide-only` hides.
- `#countdown` sits at body level, not in `.stage`: spectators' stage is hidden and they must still see each round start.
- Each game's `main.ts` is an embed-only controller: `load(diff, seed)` → `start()` → taps → `reportProgress()` per move
  → `finish` on win; `stop()` locks the board. Undo/restart only change the local board; the server clock keeps going.
  Controls sit in a bottom dock (`footer.dock`, icon buttons `#btnUndo`/`#btnRestart`). Nut colours: `render/palette.ts`.

## Invariants (don't break)
- The server is authoritative: it picks the seed when a round's countdown starts, measures time from `startAt`,
  replays every `progress`/`finish` move list through `games/registry.ts`, and rejects finishes after `endAt`.
  Client clocks are display only.
- Puzzles are deterministic: `generateLevel(diff, seed)` in each `core/` must keep its hash input, or replays break.
- Embed handshake: a game sends `arena:ready` once its listener is up; only then does the arena post `arena:load`
  (and `arena:start` if already due). Liquid's scene init is async, so posting on iframe `load` would lose messages.
- The first finisher (puzzles, Rat Smash, runner goal rounds) cuts `endAt` to 10 s from then (`hurry`, `AFTER_FIRST_MS`);
  one-life runner finals have no finishers and keep their limit.
- Room states: lobby → countdown (5 s; 10 s for survival, with a controls guide) → playing → result (10 s) → … → final → (host reset) → lobby. Only known
  players can rejoin after the lobby. Players who drop or leave mid-tournament keep their seat until reset.
- Rule B: after each non-final round eliminate `max(timeouts, quota)` from the bottom, where quota spreads eliminations
  so the final has 3 players (2 if fewer than 4 started). Nobody finished → quota only. Always keep at least one.
  If the host picks N prize winners (`room.finalists`), the quota aims for N finalists and eliminations never go
  below N (timeouts included); the final card then shows a top N.
- Runner rounds before the final (`room.goal` = `goalTicks(limit)`, 75% of the limit): reach the goal in one unbroken
  run (each orb in the run adds `ORB_BONUS` ticks); after a fall the player may RESTART (the clock keeps going). Scored like a puzzle (`done` = longest run,
  `total` = goal) under Rule B. A runner final is one life (`room.goal` 0, `rankSurvival`: alive by score, then
  fallen by survival time); it ends as soon as one runner is left, orb score breaks ties at the time limit.
- `[hidden] { display: none !important; }` is required in every stylesheet because `.btn` sets `display`.
- Deploy (Render, auto from `main`) builds `Dockerfile`, whose runtime image copies only the folders the server imports
  (`games/registry.ts`, each `games/<game>/core`, `games/shared`, `src/net/protocol.ts`). A new game or any new server
  import needs its `COPY` line in the same change; local tests run from the full repo and won't catch it.

## Testing in this environment
- No Python; the Playwright MCP does not work (no Chrome). Use `playwright-core` with `channel: 'msedge'` from the session
  scratchpad. Run the built server on a spare port (`PORT=3456 node server/index.ts`), one `browser.newContext()` per player.
- Open the arena with `?debug`: frames get `?debug` too. Liquid: `__clt.scene.onTap(i)` and `__clt.solve(state, cap)`;
  wait while `__clt.scene.animating`. Nut: dispatch `pointerdown` on `__nut.stage.renderer.domElement` at `__nut.boltScreen(i)`,
  moved up until `__nut.board.boltIndexAt(x, y, lifted) === i` (front rows cover back bolts). Solve once and re-solve
  only after a missed tap: re-solving every move makes the DFS oscillate between two states.
  Runner: `__runner.auto(ms)` lets the autopilot play for `ms` and restarts after falls in goal rounds (e2e helper
  `playRunner`); `__runner.session` / `.run` / `.press(4)` (RESTART).
  Rat Smash: `__whack.auto(ms, reactMs)` smashes every rat `reactMs` after it pops (e2e helper `playWhack`);
  `__whack.session`, `.visible()`, `.holeScreen(i)` (viewport point to click), `.smash(hole)`.
  Jigsaw: `__jigsaw.started`, `.join(a, b)`, `.solveAll(msPerJoin)` (e2e helper `solveJigsaw`, 150 ms a join: the
  server rejects solves faster than 120 ms a move), `.moves`, `.groups()`.
- The last finisher closes the round and the iframe is removed at once; don't await anything inside the frame after that tap.
- Always check a 390×844 viewport too.
