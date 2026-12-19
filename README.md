# cel-coop

The cel-shaded open world from [cel-forest](../cel-forest) turned into a game for up to 4 players, in the browser:
peer-to-peer, with no game server, so it can be hosted as a static site (GitHub Pages).

- **Start menu:** play solo, host a game, or join one with a code. A world seed is filled in at random (🎲 for
  another); type any number or words instead, and the same seed always makes the same world. Every seed works: the
  terrain always keeps the spawn a dry, gentle meadow (`test/seed.test.js` checks 300 random seeds). The host's
  choices (voice chat, cheats, letting people in) are kept in the browser for next time.
- **Voice chat:** the host picks none, proximity (each voice comes from its character, panned and fading out by
  40 m) or global (everyone at full volume). Hold T (🎤 on a phone) to talk, or choose an open mic in Settings → Game,
  where there is also a voice volume. Each player can mute anyone in the Players page, and a 🎤 by a name shows who's
  talking. The audio goes straight between the players over the same WebRTC connections as the game (`src/net/voice.js`).
  Netlib has no voice API, so this adds the microphone to Netlib's own connections: after a Netlib update, check that file first.
- **Game menu (Esc, or ☰ on a phone):** resume, character, players (the session, invites, kick, allow cheats),
  settings (graphics and game; kept in the browser), controls, quit. Losing the mouse (Esc, tabbing away) opens it.
- **Map:** a minimap (top right; M opens the full map) that turns with the camera, with a compass ring, your coordinates and
  heading, the other players and their waypoints. The menu's Map page shows the whole world: drag, zoom, and click to
  set a waypoint, which the other players see in your colour. The map is painted at load from the same seeded
  grids as the terrain (heights, ground colours, every tree), so it costs nothing on the network. North is −z.
- **The host owns the session:** they let people in (or not), kick, and end it. When the host leaves, the session
  ends, as in Baldur's Gate 3. A solo world can be opened to friends from the menu's Players page (Tab).
- **Day and night are part of the world**, the same for everyone: one shared clock (a day in 24 minutes) drives the
  sun, the moon and its phase (a lunar month of 8 days), the weather and the fog. Fronts come through now and then:
  the cloud thickens, the light greys and dims, then rain (about a quarter of the time) with the grass blown hard and
  the far hills misted, and at worst a thunderstorm with lightning (struck by the wall clock: everyone sees the same
  bolts). About one morning in four (likelier after a wet night) a low fog lies in the valley at dawn and burns off
  by mid-morning. Fireflies over the grass from sunset into the night (not in the rain); now and then a shooting star.
- **The camp** (`src/game/camp.js`): where everyone starts and respawns — a tent, a campfire (cel flame cards, embers,
  smoke, a flickering light) and a small climbing wall, beside the crates and balls and the punching bag, so the
  physics, climbing and combat are on show before anyone leaves. The wall is part of the ground (`world.heightAt` is
  wrapped), so climbing, walking, the physics and the slimes' paths all treat it as terrain.
  Near the fire a prompt offers a seat (**F**, or tap it): she turns to the fire and sits on the ground (Mixamo's
  *Standing Up* played backwards, then *Sitting Idle*), healing four times as fast; moving, jumping or F stands her up.
- **Slimes:** they turn up around the players (more at night), coloured by where they spawned: meadow green,
  forest teal, desert orange, rock purple, snow blue (tougher and harder-hitting the rockier and colder). They sit
  about until you come within ~9 m, then hop after you (around trees, rocks, water and cliffs: A* over a 1 m grid,
  `src/sim/pathfind.js`), crouch and leap. Whoever runs the world runs them (`src/sim/npcs.js`); everyone else's
  blows are sent to it. Roll through a leap to dodge it; a guard facing it takes it on stamina.
- **Hit points and stamina** (`src/game/vitals.js`, the bars at the bottom): running, jumping, rolling, attacking and
  climbing cost stamina (out of it: a jog, no attacks or rolls, and you let go of a climb until it's back). Falls past
  6 m hurt. At no hit points you die (the death clip of the weapon in hand) and respawn at the camp; slimes never spawn within 45 m of it or go within 22 m. Cheats: `!slimes on|off|here`,
  `!heal`; URL `mobs=0` starts with none.
- **Climbing:** bare-handed, push into a steep slope (from ~46°, before it gets too steep to walk at ~50°) and she takes hold: toward the slope
  climbs up, away climbs down, sideways goes across; where it levels off she pulls herself over the top, and Space
  lets go. Slopes are otherwise slower going from ~25° and can't be walked up past ~50°.
- **The time and weather for game code:** `env` (`src/game/environment.js`; `window.env` in the console) answers
  `env.isNight`, `env.period`, `env.moon.isFull`, `env.raining`, `env.storm`, `env.foggy`, `env.weather`, `env.wind`…, forecasts
  any time (`env.forecast( day, hour )`: the weather is worked out from the clock, so it is known ahead), and has
  events, the same on every machine: `env.on( 'fullmoon' | 'sunset' | 'sunrise' | 'night' | 'rainstart' | 'stormstart'
  | 'fogstart' | 'lightning' | 'hour' | 'newday' | 'weather' …, fn )`. Shared things (a werewolf pack) are spawned where
  `env.runsWorld` is true, on the one machine that runs the world. The file's header lists it all.
- **Cheats (as Minecraft's "allow cheats"):** off unless the host allows them, on the title screen, in the Players
  page or with `!cheats on`. Then anyone in the world can type chat commands (`!help`): `!fly`, `!tp x z`,
  `!time 6:30` / `noon` / `night`, `!timespeed stop|normal|fast`, `!day +1`, `!moon full`, `!fog mist` (`!fog auto`: the mornings' own),
  `!weather clear|cloudy|overcast|rain|storm|auto`, and `!pos` (always allowed). Clock and weather changes are for everyone.
- **The world follows whoever is playing.** A browser throttles a hidden tab, so the shared simulation (physics,
  the world clock, later NPCs) runs on one player's machine at a time: the host's when they're in front, otherwise
  another player's who is. It hands over instantly with the full state. If everyone tabs out, the world pauses
  until the first player comes back. See [docs/multiplayer.md](docs/multiplayer.md).
- **One seed, one world:** every player generates the same 8 km world from the session's seed. Only what changes
  travels over the network: player poses and the shared simulation's snapshots.
- **Physics (optional):** Rapier, with crates and balls by the spawn that anyone can punch or push. The terrain is
  streamed in as heightfield tiles, with trees and rocks as colliders. Grass slows a rolling ball and holds it still
  on gentle slopes. A player who isn't running the world sees
  their own punch or shove at once: their copy predicts it, then eases onto the host's result.
- **Chat:** press Enter (or tap 💬 on a phone) to type, Enter to send, Esc to close. Messages go straight to the other
  players over the peer-to-peer connections, and nothing stores them.
- **Characters:** the creator's VRoid girl and boy bases (menu → Character). Your look is shown to the other players.

## Starting a new game from this

`src/game/name.js` holds the game's name (title screen, menu, browser tab), its id for saved data, and its Netlib
id (which keeps its online lobbies apart from other games). Change all three. Also rename `package.json`'s `name`.

## Run

Needs a browser with WebGPU (recent Chrome or Edge).

```sh
npm install
npm run dev        # http://localhost:5180/
npm test           # session, handoff and physics tests (Node)
npm run build      # the static site, in dist/
```

URL shortcuts: `?solo=1&seed=7`, `?host=1&seed=7&auto=1` (host now, let everyone in), `?join=CODE&name=Ben`,
`cheats=1` (allowed), `voice=none|proximity|global`, `mic=ptt|open|off`. The settings' names work in the URL too and win over the saved ones (see the top of
`src/game/game.js`), e.g. `fps=2` for the full performance readout.
`t=loop` swaps Netlib for a same-browser transport (tabs of one browser; no internet), and `lag=100` adds a 100 ms
delay each way to it. `predict=0` turns prediction off, to compare. `netlog` logs changes of authority to the
console.

`netlab.html` is a 2D network lab with the same session and physics, drawn from above. It's for trying handovers
with several tabs without loading the 3D world.

## Testing multiplayer

- `npm test`: prediction (a guest's push shows at once and ends where the host's does, with no jump, at three
  delays; knock-ons, walking into a crate, and taking over mid-prediction); and the session over a simulated network, covering admission, kick, handover, failover, simultaneous
  claims, and a randomized stress test of tab switches and dropped connections. It runs with both an instant
  network and one with latency, reordering and loss, and checks that nobody's world ever goes back in time and
  that it always settles on the host. Use `CHAOS_SEED=` and `CHAOS_ROUNDS=` for longer runs, and `CHAOS_DEBUG=l12`
  to trace round 12 of the lossy run.
- `node tools/lab-tabs.mjs [--netlib]`: three tabs of the network lab in one Chrome window, switched to the front in
  turn (real visibility changes and real background throttling).
- `node tools/game-tabs.mjs [--netlib]`: the real game with two players (host and guest tabs).
- `node tools/voice-tabs.mjs`: voice chat between two tabs over real Netlib, with Chrome's fake microphone: hearing
  both ways, push-to-talk, proximity and global, mute, voice turned off. Needs the internet.
- `node tools/predict-windows.mjs [--lag=100]`: host and guest in two windows side by side, both visible, with a
  network delay. It times the guest's punch on their own screen with and without prediction, then checks that both
  end up with the crate in the same place.

Both tools need the dev server running.

## Deploy

`.github/workflows/deploy.yml` tests, builds and publishes on every push to `main`. Before the first push, set the
repository's Settings → Pages → Source to "GitHub Actions". The build uses relative paths, so it works from any
folder.

## Layout

```
src/main.js            start menu → game
src/game/game.js       the game (cel-forest's renderer, controls and lighting, plus the shared world)
src/game/avatars.js    the other players' characters and name tags
src/game/bodies.js     the shared crates and balls, drawn
src/game/map.js        the map: painted from the world's grids; the minimap and the full map
src/game/settings.js   the player's settings, kept in the browser (read like URL options)
src/game/seed.js       world seeds: random, typed numbers or words
src/net/transport.js   Netlib (and a same-browser loopback for tests)
src/net/voice.js       voice chat over the players' WebRTC connections
src/net/session.js     roster, admission, presence, authority terms and handovers
src/net/election.js    who should run the world (a pure function)
src/net/coop.js        session ↔ simulation glue, poses, snapshot cadence
src/sim/sim.js         the shared simulation: clock, bodies, snapshots, interpolation
src/sim/physics.js     Rapier: bodies, streamed heightfield ground, player capsules, buoyancy
src/ui/session-ui.js   party panel, join requests, toasts, "session over"
src/ui/chat.js         text chat (lines starting with ! go to the game: commands)
src/ui/game-menu.js    the game menu (Esc): resume, character, players, settings, controls, quit
src/engine/            cel-forest's world and character modules (world, terrain, trees, character, creator…)
public/                models and textures (served as they are)
```

## Assets and licences

See [public/models/README.md](public/models/README.md) and [public/textures/README.md](public/textures/README.md).
Models from the "SG Environment Asset Pack" came with no licence: check its terms before making this repository
public. The bases (`girl.vrm`, `boy.vrm`) are exported from VRoid Studio's default models: check
VRoid's terms for them before publishing. `player.vrm` (the girl's hair donor) is pixiv's VRM sample, under the VRM
Public License 1.0.
