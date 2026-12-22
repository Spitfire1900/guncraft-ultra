<img src="assets/icon.svg" width="64" height="64" alt="">

# Guncraft Ultra

A blocky 5v5 arena game: scavenge weapon parts, grab the Golden Cube and plant it in the enemy base.
Forked from [Guncraft](https://github.com/Spitfire1900/guncraft) and since grown into its own game.
You and 4 CPU teammates play against 5 CPU opponents (Easy, Medium, Hard, Expert or Mixed), or 4v4: pick the team size in the menu.

## Play

**[▶ Play Guncraft Ultra in your browser](https://spitfire1900.github.io/guncraft-ultra/)** (desktop; keyboard and mouse, or Xbox-style controllers)

Or open `index.html` from a local copy. There is no build step or install, and it works offline.
`index.html?demo` watches a bot play.

| Input | Action |
| --- | --- |
| WASD / Space / Shift / C | move, jump, sprint, crouch |
| Left click | attack or dig |
| Right click | dig, whatever you're holding |
| B / Q | place a block / switch block type |
| 1–9 or wheel | switch weapon |
| E | plant or defuse (hold) |
| G | drop the cube |
| Tab / Esc / M | scores, pause, mute |
| ~ | developer console (debug commands and cheats; type `help`) |

## Controllers

Xbox 360 and other controllers work through the browser's Gamepad API. Plug one in and press a
button so the browser notices it. The menu works from the controller too.

| Controller | Action |
| --- | --- |
| Left stick / right stick | move / look |
| RT / LT | attack / dig |
| Y | place a block |
| A / B / L3 / R3 | jump, crouch (hold), sprint (toggle), crouch (toggle) |
| LB / RB | switch weapon |
| X | plant or defuse (hold) |
| D-pad up / down / left / right | wall, drop the cube, switch block type, bricks for ammo |
| Back / Start | scores, pause |

Aiming slows a little while the crosshair rests on an enemy you can see. A click or key press is
needed once before the browser will play sound.

## Splitscreen

Up to 4 people can share a screen: set **Players on this screen** in the menu and pick each one's
team, together or against each other. CPU players fill the remaining places.
Player 1 always has the keyboard and mouse. With a controller for everyone, they are handed out in
order (player 1 gets the first); with fewer, players 2 and up take them.

## LAN games

Up to 10 computers on the same network, each with 1 to 4 players (splitscreen), so up to 40 people.
Nobody types an address: everyone opens the game, one person picks **Host a LAN game** and the
others pick **Find LAN games** and join it. The host sets the mode, the detonations, and whether
CPU players fill the empty slots or it's people only, and anyone can switch their own players' teams.

How the machines find each other: each browser asks Google's STUN servers for its network's public
address, and machines that share one meet in an encrypted room on free public MQTT brokers (no
account or sign-up). From then on the game runs directly between the computers over WebRTC. So
finding each other needs an internet connection, but the match itself stays on your network.
If your networks differ (or the automatic search finds nothing), type the same **room code** on every
machine. The host runs the match; if the host leaves, the match ends. A match in progress can't be joined.

## Developer console

Press **~** during a match. It pauses the match while open. Type `help` for the full list. Highlights:
`give <weapon|all>`, `god`, `fly`, `infammo`, `instadig`, `speed <x>`, `tp base|cube|<name>|x y z`,
`kill enemies`, `freeze` (bots), `timescale <x>`, `skip <s>`, `rotate` (spawner parts), `spawners`,
`who`, `stats` (debug overlay), `minimap` (there is no minimap otherwise), `restart [seed] [mode]`. Tab completes; Up/Down recalls history.

## Rules

- You always spawn with just a pickaxe.
- Weapons are assembled from 2 to 5 parts. More parts means more power.
- Every arrow, bullet and pellet knocks out the block it hits (base walls in Castle siege excepted).
- The Thunder Rail's bolt passes through every player in its path and bores through up to 3 blocks, losing a third of its power with each; a headshot always kills.
- The blunderbuss, rifle and rocket launcher (and rocket blasts) throw out thick black-powder smoke that drifts on the breeze and lingers for several seconds. It obscures the view for everyone, the shooter included, and bots can't make out anyone through it. Bots still fire into it at where they last saw you, but even thin haze throws their aim off. The Thunder Rail's trail hangs in the air for 5 seconds.
- You step up one-block ledges without jumping. Crouching makes you harder for bots to spot and hides your name tag from enemies.
- When another player kills you, a killcam replays the last 3 seconds from their eyes, slowing down for the hit, with the terrain as it was then. Space (A on a controller) skips it; respawn time is unchanged. In splitscreen only your own pane replays.
- On death up to 4 parts drop, in pairs from one weapon, highest tier first and at most two per tier (a tier gives more only when the others run out). Everything else is destroyed.
- Each part spawner always offers parts of the same weapon, and the part it shows changes every 2 minutes. Every part has a beacon, taller for bigger weapons, and faint when you already hold that part.
- Take the cube to the enemy target pad, hold E to plant, then keep it from being defused.
- 20 minutes, first to 3 detonations (configurable). A tie goes to 5 minutes of sudden death.

| Parts | Melee | Projectile |
| --- | --- | --- |
| 0 | Pickaxe | |
| 2 | Sword | Bow |
| 3 | War Hammer (smashes blocks) | Rifle |
| 4 | Power Drill (digs one block at a time, very fast) | Blunderbuss, Rocket Launcher (blows up blocks) |
| 5 | | Thunder Rail (pierces every player and up to 3 blocks) |

Ammo refills slowly at your base, or by picking up a part of a weapon you already have.

Sound is part of the game (headphones help): every weapon sounds different, and footsteps, shots
and impacts come from their direction, fading and dulling with distance.

## Game modes

Pick a mode in the menu, or add it to the address, for example `index.html?mode=castle`.
The brick modes are experiments in getting players to build and smash more. They add **F** (or
middle click) to raise a wall, and in economy modes **R** to trade 12 bricks for ammo.

| Mode | What changes |
| --- | --- |
| `classic` | The original rules above |
| `stamp_bunker` (default) | Walls from a refilling brick meter, flimsy and gone after 40 s. Planting gives attackers 24 bricks; defusers must see the cube |
| `castle` | Plentiful bricks, breakable base walls with team-only doors, and the bunker rules |
| `stamp` | The refilling brick meter only |
| `eco_bunker` | Plentiful bricks and the bunker rules |
| `economy` | Spawn with 16 bricks, keep half on death, digging pays triple |

## Code

- `js/sim/` — game rules, world, pathfinding and bots (no DOM, runs in Node). Tunables are in `config.js`.
- `js/client/` — Three.js rendering, HUD, sound and input (`input.js` is keyboard, controllers and splitscreen layout).
- `js/sim/brick.js`, `brickbot.js` — the brick modes and how bots play them.
- `node test/rules.js` — rule checks.
- `node test/sim.js 3 medium expert` — headless bot-vs-bot matches for balancing.
- `js/net/` — LAN play: `rendezvous.js` (finding each other), `peer.js` (WebRTC), `sync.js` (mirroring a match), `lan.js` (host and joining sessions), `ui.js` (the lobby).
- `node test/net.js`, `node test/lan.js` — match mirroring, and LAN sessions over a simulated network.
- `node test/rendezvous.js` — nobody in a room can send matchmaking messages as anyone else.
- `node test/nearmiss.js` — when a shot or swing going past someone is heard.
- `node test/xss.js` — hostile network input: markup from other machines and malformed messages.

[Three.js](https://threejs.org) r160 is vendored in `vendor/` (MIT).
