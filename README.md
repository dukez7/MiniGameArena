# MiniGame Arena

English | [Tiếng Việt](README.vi.md)

Knockout tournaments of small browser games. The host creates a room, shares the 6-digit code, and picks the rounds
(game, difficulty, time limit). After a countdown everyone plays the same level at the same time. Players at the bottom
of each round are knocked out until the final decides the podium.

A room holds 2 to 16 players and up to 10 rounds. The interface is in Vietnamese or English (VI/EN button); game names
stay in English.

## Games

| Game | How to play | Difficulty |
|---|---|---|
| Cyber Liquid Tubes | Pour liquid between tubes until each tube holds a single colour. | Easy, Medium, Hard |
| Nut Sort | Move 3D nuts between bolts until each bolt holds a single colour. | Easy, Medium, Hard |
| Neon Runner | Endless runner: jump and duck past drones, pylons, laser gates, tunnels and laser windmills. | Easy, Medium, Hard |
| Rat Smash | Hit rats as they pop out of their holes. Golden rats score more, bombs cost points. | Easy, Medium, Hard |
| Jigsaw | Rebuild the host's photo from 25 pieces. Pieces that fit snap together. | One level |
| Neon Bumpers | The whole room on one shrinking floor. Bump the others off and dodge the bombs. | Easy, Medium, Hard |
| Block Drop | Falling blocks: clear rows to reach the target score first. | Easy, Medium, Hard |
| Gold Claw | Drop a swinging claw and haul up gold and diamonds. First to the target score wins. | One level |
| Sky Tower | Drop sliding slabs to build a 3D tower; whatever hangs over the edge is cut off. First to the target height wins. | Easy, Medium, Hard |
| Sunset Drift | Kart race with plush-animal drivers, on a sunset coast or a track in space. Drift for boosts and grab items to slow the others down. | Hard only |

## Rules

- A round is played once. Restart puts the board back to the start, but the clock keeps running.
- Finishing first doesn't shorten the clock: the round lasts until everyone is done or the time runs out.
- Ranking: whoever finishes first is on top. Players who haven't finished are ranked by how much they completed; on a
  tie, whoever got there earlier is ahead.
- Running out of time knocks you out. After each round the last players are also knocked out, so that the final has 3
  players, or as many as the host's number of prize winners.
- Neon Runner: before the final, run to the goal without falling; a fall sends you back to the start. The final has one
  life, and the last runner standing wins.
- Rat Smash: +1 for a rat, −1 for a miss, never below 0. From Medium up there are golden rats (+3, they duck back twice
  as fast) and bombs (−3); on Hard one bomb can set off the bombs next to it. Reaching the target score finishes the
  round, final included. The host sets the target, or the game uses 60% of the plain rats in the round.
- Jigsaw: the host uploads a photo for each round (a sample picture otherwise). Drag pieces from the tray onto the board;
  pieces don't rotate.
- Neon Bumpers: falling off the floor ends your round. Bombs drop throughout the fight, and Hard adds vacuum bombs that
  pull players in until they explode. Only a dash breaks free.
- Block Drop: first to the target score wins, final included. Clearing 1, 2, 3 or 4 rows at once scores 1, 3, 5 or 8
  points. Topping out ends your round, and whoever tops out first ranks last. The fall speed depends on the difficulty
  and never changes.
- Gold Claw: everyone mines the same field, and items come and go over time. Small gold is worth 2, big gold 6 (slow to
  reel in), a diamond 8, a mouse carrying a diamond 10, a rock 0. A mystery chest holds jewels (+15) or a skull (−5).
  TNT costs 5 points, sets off any TNT nearby and slows the winch to a crawl for 6 seconds. Cutting the line drops what
  you are reeling in and costs 1 point. In the last 20 seconds the claw swings faster and faster. First to the target
  score wins, final included.
- Sky Tower: a slab slides over the top of the tower and you drop it. The part hanging over the edge is cut off, so the
  slabs get smaller, while a drop that lands almost exactly on the tower keeps the full size. Missing the tower
  completely means building again from the ground while the clock keeps going, and a slab left alone falls off by
  itself after two trips back and forth. The host sets the target height, or the game picks one from the round length.
  Unless the host set a target, the final is one life: the taller tower ranks higher, and between equal towers the
  one that lasted longer. Once only one builder is left, the round ends as soon as their tower is the tallest. The slab speeds up as the tower grows; on Hard its speed also changes from floor to floor.
- Sunset Drift: every round has a new track made from the seed. The kart speeds up on its own; steer with ←/→, brake
  with ↓, and hold Shift through a corner to charge a boost that fires when you let go. Item boxes give a boost, a
  shield, a missile (it flies at the racer just ahead) or an oil slick dropped behind you. Crates and rolling barrels
  spin you out unless a shield takes the hit, and a boosting kart smashes crates. The other karts are ghosts you drive
  through, but their missiles and oil slicks still hit you. First to finish the laps wins, final included. The host
  sets the laps, or the game picks them from the round length.
  The host picks the map for each round: the coast or space. In space the gravity is lighter, ramps launch you over gaps, and
  leaving the track, or flying wide off a ramp, sets you floating off; you come back 2 s later a little way behind. Space
  has its own items (warp, jet hop, freeze ray, black hole, shockwave) and hazards: asteroid chunks, sweeping satellite
  arms and meteor strikes. Both maps also have a swap item, which the leader never gets: you go into a portal for 2 s and
  come out where the racer just ahead of you was, and they take your spot. They get a 2 s warning and a shield blocks it;
  a missile that hits you during those 2 s calls the swap off. Each race deals the animals out to the players in a new
  order.
- Players who are out, or done with the round, can watch another player's game live; click a name in the ranking to
  switch. The view runs about half a second behind. In Rat Smash and Jigsaw it shows the player's mouse, and in the two
  colour puzzles the tube or bolt they picked up.

## Technology

- TypeScript everywhere, Vite for the client build, Vitest for tests.
- Rendering: PixiJS (WebGL) for Cyber Liquid Tubes and Rat Smash, Three.js for Nut Sort, Sky Tower and Sunset Drift, the Canvas 2D API for Neon
  Runner, Neon Bumpers, Block Drop, Gold Claw and the Jigsaw pieces. GSAP animates Rat Smash.
- Server: Node.js with Fastify, `@fastify/websocket` for the rooms and `@fastify/static` for the built client.
- The server owns the tournament. It picks each round's seed, keeps the clock, replays every player's moves or inputs
  to check them, and ranks and eliminates. Puzzles are generated from the seed and the timed games are deterministic
  simulations, so the server and the browser get the same result from the same inputs.
- Each round's game runs in a same-origin iframe and talks to the arena page through `postMessage`.
- Browser APIs: WebSocket, Web Audio (sound effects and music), `localStorage` (player identity and language),
  Canvas and WebGL.
- Playwright drives Edge for the end-to-end tests.

## Adding a game

To build a new game for the arena, read [docs/ADDING_A_GAME.md](docs/ADDING_A_GAME.md) (in Vietnamese). It covers how
a game is laid out, how it talks to the arena, how to test it, and what it needs to run inside Discord.
