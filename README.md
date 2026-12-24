# cel-coop

The cel-shaded open world from [cel-forest](../cel-forest) turned into a game for up to 4 players, in the browser:
peer-to-peer, with no game server, so it can be hosted as a static site (GitHub Pages).

- **Title screen:** New game, Load game, Join game (with a code) and Character. Behind the menu is a small
  hand-made clearing drawn with the game's own looks (toon shading, ink outlines, grade, grass, flowers, trees, the
  campfire, fireflies, drifting clouds, a low sun with shafts through the trees): your character sits by the fire, and stands up and
  turns to you when Character opens the editor (`src/ui/title-stage.js`; `?bg=0` leaves it out). It is kept small (the
  scene at most 900 px tall, no AO), and the game goes on with its GPU device. While it, or a world, loads, a painted
  sky in the same colours stands in (no black screen).
- **New and load:** "Open to friends" (in both) hosts the world so friends can join with a code; left off, you play
  solo, and can still open it later from the Players page. Cheats, open-or-not, voice chat and letting people in are
  kept in the browser as your last choice. A new world's seed is filled in at random (🎲 for another); type any
  number or words instead, and the same seed always makes the same world. Every seed works: the terrain always keeps
  the spawn a dry, gentle meadow (`test/seed.test.js` checks 300 random seeds).
- **Voice chat:** the host picks none, proximity (each voice comes from its character, panned and fading out by
  40 m) or global (everyone at full volume). Hold T (🎤 on a phone) to talk, or choose an open mic in Settings → Game,
  where there is also a voice volume. Each player can mute anyone in the Players page, and a 🎤 by a name shows who's
  talking. The audio goes straight between the players over the same WebRTC connections as the game (`src/net/voice.js`).
  Netlib has no voice API, so this adds the microphone to Netlib's own connections: after a Netlib update, check that file first.
- **Game menu (Esc, or ☰ on a phone):** resume, character, players (the session, invites, kick, allow cheats, PvP),
  settings (graphics and game; kept in the browser), controls, quit. Losing the mouse (Esc, tabbing away) opens it.
- **Map:** a minimap (top right; M opens the full map) that turns with the camera, with a compass ring, your coordinates and
  heading, the other players and their waypoints. The menu's Map page shows the whole world: drag, zoom, and click to
  set a waypoint, which the other players see in your colour. A village you've been to has a blue ring: click it (or the spawn) and
  *Travel to …* takes you there. The map is painted at load from the same seeded
  grids as the terrain (heights, ground colours, every tree), so it costs nothing on the network. North is −z.
- **The host owns the session:** they let people in (or not), kick, and end it. When the host leaves, the session
  ends, as in Baldur's Gate 3. A solo world can be opened to friends from the menu's Players page (Tab).
- **Day and night are part of the world**, the same for everyone: one shared clock (a day in 24 minutes) drives the
  sun, the moon and its phase (a lunar month of 8 days), the weather and the fog. Fronts come through now and then:
  the cloud thickens, the light greys and dims, then rain (about a quarter of the time) with the grass blown hard and
  the far hills misted, and at worst a thunderstorm with lightning (struck by the wall clock: everyone sees the same
  bolts). About one morning in four (likelier after a wet night) a low fog lies in the valley at dawn and burns off
  by mid-morning. Fireflies over the grass from sunset into the night (not in the rain); now and then a shooting star.
- **The camp** (`src/game/camp.js`): where everyone starts, and respawns until they've slept in a bed — a tent, a campfire (cel flame cards, embers,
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
- **Magic** (the weapon wheel's fourth, key **4**; `src/game/magic.js`, clips from Mixamo's *Pro Magic Pack*): an orb
  in the right hand. Left click casts a bolt from the hand each click, as fast as you click (a rune circle as she winds up, a
  trail, a burst where it lands; locked on, they bend after the target). Right click (held) aims instead of blocking: the
  camera comes in over her right shoulder, she walks, and a crosshair (red on something to hit) shows where bolts
  go; the others' copies fly to the same point (it's in the pose). Bolts stop at the ground and at what's built, and hurt slimes, sway the punching bag and push crates and
  other players; each machine draws everyone's casts and decides what reaches its own player, like the blades. All
  pooled and solid (cut-out shapes in colours over 1), so nothing is made or compiled mid-fight.
- **Skills and mana** (`src/game/skills.js`, how they look: `src/game/skillfx.js`): spells and skills cost **mana**
  (the blue bar; blades, running and rolling still cost stamina). The **mouse wheel** scrolls through the skills of
  the weapon held, shown bottom right with their cost and cooldown. Magic casts the one picked with a click; the
  greatsword uses its skill with **F** (F still opens doors, sits and sleeps when there's something to do).
  - Magic: *Arcane Bolt* (the bolts above), *Arcane Nova* (a ground circle, a light pillar, a shockwave that throws
    back what's within ~5 m), *Telekinesis* and *Rolling Orb* (below; all four at level 1), *Ice Lances* (five shards in a fan;
    level 2) and *Thunderstrike* (lightning where you aim, on your locked-on target, or 9 m ahead; level 3).
  - *Rolling Orb*, as a monkey ball: click and she's inside a ball of glass that rolls under its own weight —
    downhill as fast as the hill takes it (up to 50 m/s) — steered with the keys the way the camera looks. It bounces
    on hard landings and off trees, rocks, buildings and players, bowls crates, dummies and creatures over (hurting
    creatures by how fast it hits them), and skims across water; no fall hurts her inside it. It's a bouncy ball:
    it rebounds off what it hits rather than stopping. **Space** jumps it (~2 m), **Z** dashes, a click lets her out. 15 mana, then 1 a second. Everyone sees the ball (it's in her pose).
  - *Telekinesis*, as a physics gun: click to take hold of the crate, ball or barrel under the crosshair (within
    ~18 m); a beam runs from her raised hand to it, the camera goes over her shoulder, and it floats where you aim,
    following you. The wheel brings it nearer or pushes it further while it's held; click again to set it down, **F**
    to throw it (hard enough to hurt a creature it flies into). Mana: 6 to take hold, 4 a second, 10 a throw. The
    world's host moves it (`sim.js` 'hold'), so everyone sees it go, and their beam too; one holder at a time.
    A player in their *Rolling Orb* can be grabbed too: held up, swung about, set down or thrown — their own game
    moves their ball toward where the holder aims (it's in the holder's pose), and a throw is theirs at once.
  - Greatsword: *Fissure* (level 1: the jumping slash's slam from a hop; the ground splits ahead, slabs heave up
    along a molten crack, the grass parts, anything loose on it is thrown into the air and rocks on it break) and
    *Crescent Wave* (level 2: a flying blade of light that cuts through everything in a line: barrels sliced as a
    sword slices them, trees felled at once).
  - The jumping slash's slam (and so the Fissure) blows the grass flat in a ring around it.
  - With magic, the dodge (Z) is a blink instead of a roll: she vanishes in a burst of light, streaks ~5.5 m as a mist
    of motes (untouchable, as in a roll; agility takes her further) and bursts back into view.
  - The others see every skill and are knocked by it; as with blows, the caster decides what it does to creatures.
- **Levels and attributes** (`src/game/progress.js`): defeating monsters gives experience, shared by everyone who hurt
  them. Each level gives 3 points for Vitality (health), Strength (blade, fist and greatsword-skill damage), Stamina,
  Mana (pool, regen, spell damage) and Agility (move speed, jump height, dodge roll distance). Saved with what you carry.
- **The inventory** (**I**; **K** opens it on the skills) has four pages: Items; Equipment (slots for armour and
  clothes, still empty); Skills (every skill by weapon, its cost, cooldown and level, and whether it's on the wheel);
  Character (level, experience, attributes to spend points on, and what they come to).
- **Climbing:** push into a steep slope (from ~46°, before it gets too steep to walk at ~50°) and she takes hold:
  toward the slope climbs up, away climbs down, sideways goes across. Where it levels off she pulls herself over the
  top, and Space lets go. A weapon in hand is put away while she climbs and drawn again after; drawing one mid-climb
  lets go. No blows, guard or aim on the wall (a guard still held goes up once she's off). Buildings climb the same way: walls, a doorway's posts, foundations' sides and roofs. She can stand on a
  wall's top or a roof, and build while climbing. Slopes are otherwise slower going from ~25° and can't be walked up
  past ~50°.
- **The time and weather for game code:** `env` (`src/game/environment.js`; `window.env` in the console) answers
  `env.isNight`, `env.period`, `env.moon.isFull`, `env.raining`, `env.storm`, `env.foggy`, `env.weather`, `env.wind`…, forecasts
  any time (`env.forecast( day, hour )`: the weather is worked out from the clock, so it is known ahead), and has
  events, the same on every machine: `env.on( 'fullmoon' | 'sunset' | 'sunrise' | 'night' | 'rainstart' | 'stormstart'
  | 'fogstart' | 'lightning' | 'hour' | 'newday' | 'weather' …, fn )`. Shared things (a werewolf pack) are spawned where
  `env.runsWorld` is true, on the one machine that runs the world. The file's header lists it all.
- **PvP:** off unless the host turns it on: on the title screen (with "Open to friends"), in the Players page or with
  `!pvp on`. Off, the others' blows, spells and skills pass you by (bolts fly through players). On, they knock you
  back and hurt you (three quarters of what they'd do to a slime, raised by the attacker's strength or mana); a
  guard facing the blow takes it on stamina. Each player's own game decides what reaches them, as with everything else.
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
- **Gathering:** hit a tree (with fists or a weapon) to cut it for logs, or a smaller rock to smash it for stone. Your
  share comes as your blows land; whoever lands the last blow brings it down. Trees grow back after 3 minutes and
  rocks after 4 (not while something is built over the spot). Press **I** for the inventory. Each player keeps their
  own inventory.
  - A felled tree lies where it fell for a minute, and a smashed rock leaves five pieces for 45 s: physics bodies like
    the crates (pushed, knocked about by the orb, held and thrown with telekinesis — a tree by any part of its trunk),
    shrinking away at the end. The world's host makes them; there are never many (the oldest go first), their meshes
    are made at load, and once still they sleep and cost nothing to send.
- **Building (B):** Palworld-style pieces on a 4 m grid. **B** opens the build menu: the pieces in groups, with their
  costs, in the chosen material. Pick one and it's shown where you look, snapped to what is already built: blue where it can
  go, red where it can't (with the reason why). Click to build it, **R** to turn it, the mouse wheel or **1–9, 0** for
  another piece, **B** for the menu again, right click to stop, and hold **X** to take a piece down. Taking a piece down gives back what it cost, along with
  anything that stood on it. **G** switches the material within its pack; the menu
  changes packs (`building.js` `PACKS`, `MATS`). Each costs the same count in all, paid in logs, stone or some of both:
  - Classic: wood, stone (twice as strong), plaster (thatched), brick (green shingles).
  - Desert: adobe (clay walls and roofs), sandstone (terracotta tiles).
  - Snow: pine logs and ice, both under snowy roofs.
  - Beach: driftwood (palm roof), blue boards, coral boards.

  **F** makes the piece you look at of the chosen material, giving back the old one's cost.
  The menu has three tabs, **Building pieces**, **Furniture** and **Themed** (the desert's, the snow's and the beach's
  decorations: potted cactus, shade cloth, snowman, sled, fishing rods, rowing boat, …), each piece shown by a picture of it (drawn from its
  model a few seconds after loading). The bar at the bottom shows what you'd place ("Stone stairs").
  - Furniture (table, chair, bench, bed, shelf, hearth), rugs, plants and the outdoor things (lamp post, well, market
    stall, hay, woodpile) don't snap: it goes where you look, on the ground or on a foundation, floor
    or flat roof (turned square to it there), facing you; **R** turns it an eighth more. It's made of what it's made
    of: no choice of material. It can't go into a wall or other furniture, is solid to walk into, and comes down
    (refunded) with the floor under it.
  - Paintings, banners and wall lanterns hang on a wall where you look (either side, not across a window or door) and
    come down with it. Fences join end to end, in line or turned by eighths. Creatures go round fences, wells, stalls,
    hay and woodpiles.
  - Lanterns and lamp posts light up from dusk to dawn; hearths always burn. Every lamp's glass glows, but only the 3
    nearest give light (`decor.js` `LAMPS`: each costs every pixel of every material), without shadows.
  - **Beds:** at night (19:00–5:30), **F** by one lies her down on it (moving or F gets her up). Everyone in the world
    in a bed for 3 s — the screen darkening, the prompt counting who's in — and whoever runs the world makes it
    6:30 the next morning (`sim.js` `SLEEP`); everyone gets up. The bed you last lay down in is where you come back to when
    you die, until it's taken down (`bedspawn.js`; each player their own, saved with them). Lying in bed heals like sitting by the fire. The
    lying pose is the backward death clip's last frame until a sleeping clip is added (`character.js` uses a set's
    `sleep` clip if it has one).
  - A foundation needs clear ground (no tree, rock or other foundation in its way), no more than a 4 m drop under it,
    and must be away from the camp.
  - Walls, doorways and windows go on a foundation's edges or on other walls.
  - A floor needs walls under it, and can reach one cell past a wall.
  - A roof needs a foundation or floor under it, and rests on a wall along its low edge or a side (or reaches up to
    two cells from a roof that does).
  - A roof rises one storey (3 m) across its cell, so it runs from one wall's top to the next storey's. Press **R** to
    lean it against a wall instead (its high edge at that wall's top), as for a porch.
  - A gable (the triangle) goes on a wall's top and fills the space under a roof's side, sloping the same way. Higher
    up a roof's side, stack walls and a gable.
  - A flat roof goes on walls as a floor does, but as the top of a building (nothing is built on it).
  - A door hangs in a doorway. **F** (the action key, which also sits you by the fire) opens or closes it for
    everyone. Shut, slimes can't get through it, and they attack it instead.
  - Stairs go on a foundation or a floor.
  The one running the world checks every piece, so all players see the same buildings. Slimes can't walk through
  walls (they path around them and through doorways). A slime walled away from you attacks the wall; enough hits
  break it, and whatever it held comes down too. No slimes spawn within 30 m of a foundation.
- **Villages:** new worlds have a few (5, 7 or 9 for a 4, 8 or 16 km world), one within a walk of the spawn where the land allows: houses of
  one to three storeys, furnished, round a well with stalls and lamps. The map shows them; `!tp village` (a cheat) goes
  to the next one. They're made of the ordinary building pieces, so they can be lived in, changed or taken down.
  Every machine builds them from the seed; only what players changed of them is sent. Worlds saved before there were
  villages stay without. `?villages=0`: none.
  - Hamlets (6–8 houses), villages (11–14) and towns (18–24), in a ring, along a street or at a crossroads. Sheds,
    cottages, longhouses, barns, houses, townhouses, manors and towers, some with a wing or a balcony; each place keeps
    to a few sets of materials.
  - Each looks as its land does (`houses.js` `LOOKS`: materials, kinds of house, decorations): meadow, desert
    (flat clay roofs), beach (shanties by the water, boats on the sand), snow (log
    and ice houses), and up on the mountains, where nothing is level, an outpost: 4–8 cabins on a slope, their doors uphill. `PLACES` is what the map is searched for, in
    order; a land the map doesn't have (a 4 km world has had no desert) gives its place to another.
  - Streets (`engine/streets.js`) are painted on the ground, no grass on them: dirt or cobbles, sand or flagstones,
    trodden snow or icy cobbles, by the land and the size of the place (`STREET_OF`).
  - Barrels (slash them; back a minute later), crates and balls lie about them (`townthings.js`): put there by whoever runs
    the world as someone comes near, taken away when nobody is, so what was moved is back in its place next time.
  - Fences are hopped over (`vault.js`): run or keep walking into one, or jump at it; a balcony's rail only by a jump.
  - `houses.js` makes them; whenever what it makes changes, raise `BASE_V` (`worldstate.js`): worlds saved before keep
    the houses they had, as ordinary pieces (no name, no mark on the map).
  - Pieces are solid only near players and moving things (`sim/statics.js`): thousands of colliders in the physics
    worlds cost 3 ms a frame.
- **Villagers:** up to 22 to a village. Out by day (stalls, work, the well, benches), home and in bed at night. F talks
  to one, F again goes on; a trader swaps logs and stone (1, 2). `?people=0`: none.
  - Where each is follows from the seed and the world's clock alone (`villagers.js`), so nothing of them is sent.
    `villager-view.js` draws them: one instanced mesh per body part, only the nearest village's.
  - They can't be hurt, and don't walk round players or what players build in their way.
- **Climate:** snow in the north of every map, desert only in the south, green country between (`terrain-gen.js` `coldSite`,
  `climate`), each coming on gradually: the meadows' grass frosts over white and sinks into the snow; or to gold, then sand. In the snow,
  and up by the snow line, the trees are all pines under snow, the few flowers white, and rain falls as snow.
- **Northern lights:** over the snow country in the north on clear nights, about 19:30 to 5:30,
  some nights faint, some bright, the same for every player (`src/engine/aurora.js`). Overhead there, low over that horizon from
  the green country; the ice and the water reflect them.
- **Frozen lakes:** in the snow, small lakes (up to 25 ha, not joined to the sea) lie under ice (`src/engine/ice.js`: from the
  seed, the same on every machine); rivers and the sea don't. She slides on it (`src/game/slip.js`): off slowly, wide
  turns, a long glide after letting go, longer crouched (C), and a roll (Z) is a push off. Shoved crates and balls slide too,
  slimes cross it, and you can build on it.
- **Shelter:** no rain falls under a roof or a floor, and no grass grows through a foundation.
- **Saves:** kept in the browser's own files (OPFS; localStorage where the browser can't write them).
  - Load game lists your worlds, newest first: play (or, open to friends, host) one, rename it (✏️) or delete it (🗑,
    asked first). New game starts one with a name and a seed. Several worlds can share a seed.
  - The world file holds its name, the buildings, the cut trees and rocks, and the day. Only the world's owner (solo,
    or the host) saves it.
  - Your inventory and where you stood are saved with the world; a guest's under the host's seed.
  - Saves happen a few seconds after a change, every 30 s, when the tab is hidden and with `!save`. The title screen
    lists the saved worlds. `?load=0` starts without the save. `!give wood 999`, `!give stone 50` (a cheat) fill your
    inventory, and with a player ID from the Players page (`!give wood 999 X5S6`) theirs. With no amount, you get 1.
  - `!xp 500` gives experience (levels as it adds up); `!respec` gives every attribute point back.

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
src/game/building.js   building pieces and their rules: snapping, support, collapse, surfaces, creature nav
src/game/build-view.js the pieces drawn, the ghost, build mode
src/game/decor.js      the decorations' meshes, the lamps' light
src/game/houses.js     houses and villages made of the pieces, from the seed
src/game/villagers.js   the villages' people: who, and where at any hour, from the seed
src/game/villager-view.js the villagers drawn
src/game/talk.js       what they say, the panel, the traders' deals
src/game/harvest.js    trees and rocks cut: hidden, felled (then drawn where its body lies), chips; the target of a blow
src/game/inventory.js  what the player carries, the pickup popups, the book (I, K): items, equipment, skills, character
src/game/progress.js   levels, experience, attributes and what they make of her
src/game/skills.js     the skills by weapon, which are on the wheel, cooldowns, the skill box
src/game/skillfx.js    Thunderstrike, Fissure and Crescent Wave drawn
src/game/save.js       saves in OPFS (localStorage as the fallback)
src/sim/worldstate.js  the shared buildings and cut trees/rocks: acts, regrowth, snapshots, saves
src/net/transport.js   Netlib (and a same-browser loopback for tests)
src/net/voice.js       voice chat over the players' WebRTC connections
src/net/session.js     roster, admission, presence, authority terms and handovers
src/net/election.js    who should run the world (a pure function)
src/net/coop.js        session ↔ simulation glue, poses, snapshot cadence
src/sim/sim.js         the shared simulation: clock, bodies, snapshots, interpolation
src/sim/statics.js     what's built, solid only near players and moving things
src/sim/physics.js     Rapier: bodies, streamed heightfield ground, player capsules, buoyancy
src/ui/session-ui.js   party panel, join requests, toasts, "session over"
src/ui/chat.js         text chat (lines starting with ! go to the game: commands)
src/ui/game-menu.js    the game menu (Esc): resume, character, players, settings, controls, quit
src/ui/title-stage.js  the title screen's campfire scene (and the character editor's stage there)
src/engine/celpost.js  the outlines and final grade, shared by the game and the title scene
src/engine/            cel-forest's world and character modules (world, terrain, trees, character, creator…)
public/                models and textures (served as they are)
```

## Assets and licences

See [public/models/README.md](public/models/README.md) and [public/textures/README.md](public/textures/README.md).
Models from the "SG Environment Asset Pack" came with no licence: check its terms before making this repository
public. The bases (`girl.vrm`, `boy.vrm`) are exported from VRoid Studio's default models: check
VRoid's terms for them before publishing. `player.vrm` (the girl's hair donor) is pixiv's VRM sample, under the VRM
Public License 1.0.
The magic's look borrows ideas (a spell's wind-up → release → impact → after, launch rune circles, sparks) from
[Ultra Elements](https://github.com/IanCadle/ultra-elements) (MIT); none of its code, which is WebGL2 GLSL. Fissure is
after its earth spell of that name, Ice Lances and Thunderstrike after ideas in its spellbook.
