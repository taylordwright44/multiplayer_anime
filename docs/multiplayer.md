# Multiplayer: session, authority handoff, shared world

Up to 4 players, peer-to-peer over WebRTC (Poki's Netlib: a full mesh, every player connected to every other; free
signalling, Google STUN, Cloudflare TURN as fallback). The game is a static site (GitHub Pages): no game server.

## Two roles, kept apart

| role | who | what | moves? |
|---|---|---|---|
| **owner** (the host) | whoever created the session | admits or denies joiners, kicks, ends the session, changes world settings (allowing cheats; while allowed, anyone may change the clock and the weather) | never: the owner leaving ends the session (as in Baldur's Gate 3) |
| **authority** | one *active* player | runs the shared simulation (physics, world clock, later NPCs): the only one stepping it; streams snapshots | yes: to whoever has the game in front of them |

A browser throttles a hidden tab (timers to ~1/s, after 5 min to 1/min; no requestAnimationFrame). A simulation run there
stalls for everyone. So the simulation follows focus, while the owner's powers do not.

## Election (src/net/election.js, a pure function every peer evaluates the same way)

Candidates: admitted members whose world is loaded (`ready`), whose tab is visible (`active`), and (others than me) whose
heartbeat is fresh (< 2 s). The owner if a candidate; else the current authority while it still is one (no needless handovers); else the
candidate who joined first. None: the world is
paused (nobody steps it) until someone comes back.

## Handoff (src/net/session.js)

Every change of authority carries a **term** (an integer that only grows). Messages from a lower term are ignored, so an
old authority can never overwrite the new one.

* **Graceful** (the usual case): the authority sees it should no longer be it (its tab went hidden:
  `visibilitychange` runs at once even in a tab being hidden; or the owner came back) and sends
  `handoff { term + 1, to, snap }` on the reliable channel: the full world state and who continues (or nobody).
  The successor resumes stepping from exactly that state.
* **Failover**: the authority vanished without a handoff (crash, sleep, lost connection, its heartbeat stopped). The
  peer the election now names sends `claim { term + 1 }` and a full snapshot from the latest state it received.
* **Simultaneous claims** (two players returning at once to a paused world): terms are unique to their maker (the
  count in the high bits, the maker's rank in the low 4: who joined first ranks higher), so one is always the higher;
  the loser stops and applies the winner's state.
* **Catching up**: heartbeats carry the sender's term. Whoever sees an older one answers it with how things stand (the
  authority with a claim, anyone else by repeating the last handover it knows), so a player cut off through a change
  of hands — even one handed the world while cut off — catches up within a heartbeat.
* **A copy only moves forward**: states count their steps (`tick`). A handover, claim or snapshot carrying an older
  state than the one a player holds is not applied over it; the player sends its newer state to the authority, which
  continues from it. After a split (some players cut off for a while, each side running), the world that ran
  longest is kept.
* **The owner returns**: the current authority hands back (the owner is preferred).

Non-authorities keep the same world (the same bodies) and apply every snapshot, including while hidden (message
events still run in a hidden tab), so whoever is chosen next already has the latest state.

## Admission

Netlib lobbies are joined by code; anyone with the code reaches the mesh. Membership is the owner's roster:

1. joiner → everyone: `hello { name, look }`
2. owner: accept (or auto-accept) → `welcome { seed, config, roster, term, authority }` to the joiner, the new
   `roster` to everyone; deny → `deny`, and everyone drops the connection
3. joiner loads the world from the seed, then `ready`; the authority sends it a full snapshot

Peers ignore everything from ids not on the roster. Owner-only messages (`roster`, `kick`, `end`, settings) are honoured
only from the owner's connection: Netlib names the sender by its connection, so they can't be spoofed by another
player. (Players themselves are trusted: it's a friends' co-op game, not anti-cheat.)

## The same world everywhere

The world is generated from the session's **seed** (terrain, forest, rocks, rivers: deterministic, including its
worker threads). Only what changes travels: player poses (each player owns their own avatar, 20 Hz, unreliable) and
the shared simulation (snapshots 20 Hz unreliable for moving bodies, full ones reliably on join and handoff).

## Physics (optional)

`config.physics: true` loads Rapier (`@dimforge/rapier3d-compat`, its WebAssembly inlined: no extra files to host).
The ground is streamed as heightfield tiles (32 m, 1 m spacing) around players and moving bodies, with the tree
trunks as cylinders; players are kinematic capsules that push things. Rapier has no rolling resistance, so a ball
on the ground loses speed each step, scaled by the grass there (`ground.grassAt`, from the seed, so the same on
every machine). Thick grass holds a ball still on slopes up to about 4° and stops a full punch on the flat after
about 4 m; bare ground holds it up to about 1°. Ground tiles stay under every body, asleep or not. Without it, the simulation still runs the world
clock and can host non-physical entities.

**Prediction** (src/sim/sim.js). Without it, a guest's push shows only after a round trip to the host plus the
drawing delay (230 ms at 100 ms each way). Instead, the guest's own copy of the physics does it at once: every
player keeps that copy anyway, so they can take over. The predicted body is drawn from that copy, and so is anything
it knocks while moving; walking into a crate starts a prediction too. Pushes are numbered, and the host's snapshots
acknowledge them. Once the host has done the push, each snapshot pulls the predicted body 15 % of the way toward the
host's state, carried forward by half the measured round trip. When the body rests on both sides, the guest eases
onto the host's version over 0.3 s. The host's word is final; a prediction lasts at most 6 s. If the guest takes
over mid-prediction, their predicted states become the real ones, so a push the old host never received still
happens. Everything else is drawn 50 ms behind the newest snapshot, carried on along its velocity if a snapshot is
late. This is the lighter of the usual approaches: full rollback (rewinding and re-simulating the whole world on
every correction) would need identical physics on every machine.

Rapier's first step in a page costs about 55 ms while its WebAssembly is compiled, so the game steps a throwaway
world while loading. A guest's copy builds the ground around them ahead of time, one tile per frame. When a player
walks into new ground, it is also built one tile per frame, except the tiles under moving bodies.

## Files

* `src/net/transport.js`: Netlib (real) and a BroadcastChannel loopback (same browser, for tests) behind one interface
* `src/net/election.js`: who should be authority
* `src/net/session.js`: roster, admission, presence, terms, handoff, message routing
* `src/sim/sim.js`, `src/sim/physics.js`: the shared simulation and its snapshots
