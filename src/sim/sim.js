// The shared simulation: what every player must see the same — the world clock, and things that move on their own
// (physics bodies; later NPCs). One player (the authority: session.js) steps it; the others apply its snapshots and
// draw them smoothed (interpolated ~100 ms behind). Any player can take over at any moment from the state it holds.
//
//   const sim = await createSim( { physics: true, ground } )
//   sim.start( snap ) / sim.stop()        I run it / I don't (session 'start' / 'stop')
//   sim.update( dt, now )                  each frame: steps it if I run it (fixed 60 Hz)
//   sim.full() / sim.delta()               snapshots: everything / what moved since the last delta
//   sim.apply( snap, now )                 a snapshot from the authority
//   sim.act( from, act, { ownerId, cheats } ) a player's request (authority): push, spawn, time, hold (telekinesis)
//   sim.predict( act, now )                (not the authority) my push, done here at once too: see "prediction"
//   sim.pose( id, out )                    a body's position + rotation to draw (7 numbers)
//   sim.where( b )                         a body's state as I see it (predicted, or the authority's)
//   sim.me, sim.tick, sim.clock, sim.bodies
//   sim.world                              (set by the game) what players change: buildings, trees and rocks cut
//                                          (worldstate.js) — stepped, sent and applied with the rest
//
// Prediction (players who don't run the world): my push would show only after a round trip to the authority and
// back, plus the drawing delay — a split second. So my copy does it at once: the body I push, or walk into, is
// stepped here (my copy of the physics, which every player keeps anyway for taking over) and drawn from that, and so
// is anything it knocks into while moving. When the authority has done my push (its snapshots say so: acks) and the
// body has come to rest on both sides, I ease back to the authority's version over BLEND_MS — the authority's word
// is final. Meanwhile (once it has done my push), every frame pulls my body a little toward its version, carried
// forward by the network's delay (it was measured that long ago) — gently while I'm still touching it (what I do to it
// reaches the authority late), firmly once I'm not — so the two never drift far apart; at rest on its side and not
// sending updates any more, too. What's left of the difference when it's handed back eases away, slower the bigger it is. Taking over the world in between: my predicted states become the real ones.

import { initPhysics, createPhysics } from './physics.js';

const HZ = 60, INTERP_TICKS = 3; // (50 ms behind the newest snapshot: one snapshot apart; extrapolated if one's late)
const EXTRAPOLATE_TICKS = 6; // at most this far past the newest snapshot (then it waits)
const BLEND_MS = 300; // a prediction handed back: eased onto the authority's version over this
const PREDICT_MAX_MS = 6000; // a prediction never lasts longer than this
const REST_MS = 250; // still this long (here, and at the authority) before handing back
const TOUCH_MS = 400; // …and not touched by me for this long
const PULL_S = 0.3, PULL_TOUCH_S = 1.0; // a predicted body pulled toward the authority's: the gap shrinks by e in this
// long (s), or this long while I'm touching it

const round = ( v, k = 1000 ) => Math.round( v * k ) / k;

// sleeping (beds: game.js): from this hour to that one it's night enough; everyone in bed this long (s) and it's
// this hour the next morning
export const SLEEP = { from: 19, until: 5.5, wake: 6.5, wait: 3 };

export async function createSim( { physics: usePhysics = true, ground, clock = { hour: 15.5, day: 0, rate: 1 / 60, scrub: 0 } } = {} ) {

	let physics = null;
	if ( usePhysics ) { await initPhysics(); physics = createPhysics( ground ); }

	const bodies = new Map(); // id → { id, desc, s: Float64Array(13) (state), samples: [ { tick, s } ], awake,
	//                               pred: null | { since, seq, touch, still } (predicted here), p: Float64Array(13) (its
	//                               predicted state), blend: null | { off, q, start } (easing back) }
	const sim = {
		me: null, prediction: true, tick: 0, clock: { ...clock }, running: false, nextId: 1, bodies, physics,
		// (replicas) the authority's tick, estimated between snapshots: where interpolation draws from
		est: { tick: 0, at: 0 }
	};
	let acc = 0, lastDeltaTick = - 1;
	const players = new Map(); // id → { x, y, z } (the authority places their capsules)
	const acks = new Map(); // (the authority) player → the last of their pushes done (sent in snapshots)
	// things broken (a barrel slashed: the 'break' act): { id, tick, d (what it was), s (where), cut, seed, mode } — sent
	// in every snapshot for a few seconds, so everyone breaks it the same way once (sim.onBreak: game.js); and what
	// comes back where after a while ({ tick, d, s }: the authority's, in full snapshots so a new authority keeps them)
	let breaks = [], respawns = [];
	// telekinesis (game.js): body id → { by, to: [ x, y, z ], tick } — steered there each step while its holder keeps
	// saying so (a hold not renewed for HOLD_TICKS lapses: they've gone, or the world changed hands — their next renewal
	// takes it up again at the new authority); one holder at a time
	const holds = new Map(), HOLD_TICKS = 30;
	sim.holds = holds;
	const broken = new Set(); // (everyone) the ids broken, as seen here: not made again by a late snapshot
	const BREAK_KEEP = 3 * HZ, RESPAWN = 60 * HZ;
	const seeBreak = ( e ) => {

		if ( broken.has( e.id ) ) return;
		broken.add( e.id );
		if ( bodies.has( e.id ) ) removeBody( e.id );
		sim.onBreak?.( e );

	};
	/** (my own blow, at once: the authority's word follows) a body broken here — onBreak, as for everyone's */
	sim.breakHere = ( e ) => { if ( ! sim.running ) seeBreak( e ); }; // (running the world: the act itself does it)
	let pushSeq = 0, ackMine = 0; // (a player) my pushes, numbered; the last the authority says it did
	const pushedAt = new Map(); // seq → when sent (the round trip, measured: the time until it's acked)
	let rtt = 200; // ms
	let predAcc = 0, predicting = 0;

	// ---------------------------------------------------------------- bodies
	function addBody( desc, s, id = sim.nextId ++ ) {

		const b = { id, desc, s: Float64Array.from( s ), samples: [], awake: true, pred: null, p: new Float64Array( 13 ), blend: null };
		bodies.set( id, b );
		physics?.addBody( id, desc, s );
		sim.nextId = Math.max( sim.nextId, id + 1 );
		sim.structureChanged = true;
		return id;

	}

	function removeBody( id ) {

		if ( bodies.get( id )?.pred ) predicting --;
		bodies.delete( id );
		physics?.removeBody( id );
		sim.structureChanged = true;

	}

	// ---------------------------------------------------------------- running it
	sim.start = ( snap ) => {

		if ( snap ) sim.apply( snap, performance.now(), true );
		// steps go on from the states held: the authority's (its last snapshot), and mine where I was predicting —
		// the newest I know of (a push of mine the last authority never got still happens)
		for ( const b of bodies.values() ) {

			if ( b.pred ) { b.s.set( b.p ); b.pred = null; } else if ( physics && ! snap ) physics.setState( b.id, b.s, ! b.awake );
			b.blend = null;

		}

		predicting = 0;
		sim.npcs?.adopt();
		sim.running = true;
		acc = 0;

	};

	sim.stop = () => {

		sim.running = false;
		// drawn from snapshots from now on: start the interpolation from where the bodies are
		const now = performance.now();
		sim.est = { tick: sim.tick, at: now };
		for ( const b of bodies.values() ) b.samples = [ { tick: sim.tick, s: Float64Array.from( b.s ) } ];

	};

	// (extra: what creatures need to know of them — down, fly: npcs.js)
	sim.setPlayer = ( id, x, y, z, extra = null ) => { players.set( id, { x, y, z, down: !! extra?.down, fly: !! extra?.fly, sleep: !! extra?.sleep } ); };
	sim.dropPlayer = ( id ) => players.delete( id );

	sim.update = ( dt, now ) => {

		if ( ! sim.running ) {

			// a replica: the clock runs on between snapshots (its rate is in them)
			sim.clock.hour += ( sim.clock.rate + ( sim.clock.scrub ?? 0 ) ) * dt;
			wrapClock();
			predictStep( dt, now );
			return 0;

		}

		acc = Math.min( acc + dt, 0.25 ); // (a long stall: no spiral of catch-up steps)
		let steps = 0;
		while ( acc >= 1 / HZ ) {

			acc -= 1 / HZ;
			sim.clock.hour += ( sim.clock.rate + ( sim.clock.scrub ?? 0 ) ) / HZ;
			wrapClock();
			sleepStep();
			if ( physics ) {

				for ( const [ id, p ] of players ) physics.setPlayer( id, p.x, p.y, p.z, now );
				for ( const [ id, h ] of holds ) if ( ! bodies.has( id ) || sim.tick - h.tick > HOLD_TICKS ) holds.delete( id ); else physics.steer( id, h.to );
				physics.step( now );
				for ( const b of bodies.values() ) { physics.getState( b.id, b.s ); b.awake = ! physics.isSleeping( b.id ); }

			}

			sim.npcs?.step( 1 / HZ, players );
			sim.tick ++;
			// (what lasts a while — a felled tree, a smashed rock's pieces: game.js — gone at its time)
			if ( sim.tick % 30 === 0 ) for ( const b of [ ...bodies.values() ] ) if ( b.desc.die && sim.tick >= b.desc.die ) removeBody( b.id );
			if ( sim.world ) { sim.world.step( sim.tick ); if ( sim.world.takeDirty() ) sim.structureChanged = true; }
			steps ++;
			for ( let i = respawns.length - 1; i >= 0; i -- ) if ( respawns[ i ].tick <= sim.tick ) { addBody( respawns[ i ].d, respawns[ i ].s ); respawns.splice( i, 1 ); }
			if ( breaks.length && breaks[ 0 ].tick < sim.tick - BREAK_KEEP ) breaks = breaks.filter( ( e ) => e.tick >= sim.tick - BREAK_KEEP );

		}

		return steps;

	};

	// everyone in a bed at night (players' extra.sleep: game.js) for SLEEP.wait s: the morning, at once
	let sleepT = 0;
	function sleepStep() {

		const c = sim.clock, night = c.hour >= SLEEP.from || c.hour < SLEEP.until;
		let all = players.size > 0 && night;
		if ( all ) for ( const p of players.values() ) if ( ! p.sleep ) { all = false; break; }
		sleepT = all ? sleepT + 1 / HZ : 0;
		if ( sleepT < SLEEP.wait ) return;
		sleepT = 0;
		if ( c.hour >= SLEEP.from ) c.day ++; // (slept through midnight)
		c.hour = SLEEP.wake;

	}

	function wrapClock() {

		const c = sim.clock;
		if ( c.hour >= 24 ) { c.hour -= 24; c.day ++; } else if ( c.hour < 0 ) { c.hour += 24; c.day --; }

	}

	// ---------------------------------------------------------------- snapshots
	const pack = ( b ) => Array.from( b.s, ( v, i ) => round( v, i >= 3 && i < 7 ? 1e5 : 1e3 ) );

	sim.full = () => ( {
		tick: sim.tick, full: true, clock: { ...sim.clock }, nextId: sim.nextId, acks: Object.fromEntries( acks ),
		...( breaks.length ? { breaks } : {} ), ...( respawns.length ? { respawns } : {} ), ...( sim.npcs ? { npcs: sim.npcs.pack() } : {} ),
		...( sim.world ? { ws: sim.world.pack( true, sim.tick ) } : {} ),
		bodies: [ ...bodies.values() ].map( ( b ) => ( { id: b.id, d: b.desc, s: pack( b ), z: b.awake ? 0 : 1 } ) )
	} );

	// what moved: awake bodies, and the ones that fell asleep since the last delta (their resting place); with their
	// description, so a replica that missed a full snapshot can still make them
	const sentAwake = new Set();
	sim.delta = () => {

		const list = [];
		for ( const b of bodies.values() ) {

			if ( b.awake || sentAwake.has( b.id ) ) list.push( { id: b.id, d: b.desc, s: pack( b ), z: b.awake ? 0 : 1 } );
			if ( b.awake ) sentAwake.add( b.id ); else sentAwake.delete( b.id );

		}

		lastDeltaTick = sim.tick;
		const ws = sim.world?.pack( false, sim.tick );
		return { tick: sim.tick, clock: { ...sim.clock }, bodies: list, ...( acks.size ? { acks: Object.fromEntries( acks ) } : {} ), ...( breaks.length ? { breaks } : {} ), ...( sim.npcs ? { npcs: sim.npcs.pack() } : {} ), ...( ws ? { ws } : {} ) };

	};

	sim.apply = ( snap, now, takeover = false ) => {

		if ( ! snap ) return;
		if ( snap.tick < sim.tick && ! takeover ) return; // (older than what I have: the unreliable channel's order is kept, but a reliable full may lag)
		sim.clock = { ...snap.clock };
		if ( sim.me && snap.acks?.[ sim.me ] > ackMine ) {

			ackMine = snap.acks[ sim.me ];
			for ( const [ seq, at ] of pushedAt ) if ( seq <= ackMine ) { if ( seq === ackMine ) rtt += ( Math.min( 1000, now - at ) - rtt ) * 0.3; pushedAt.delete( seq ); }

		}
		if ( snap.full ) {

			respawns = snap.respawns ?? []; // (kept, should I take over the world)
			const keep = new Set( snap.bodies.map( ( e ) => e.id ) );
			for ( const id of [ ...bodies.keys() ] ) if ( ! keep.has( id ) ) removeBody( id );
			sim.nextId = Math.max( sim.nextId, snap.nextId ?? 1 );

		}

		sim.npcs?.apply( snap.npcs, snap.tick, takeover );
		sim.world?.apply( snap.ws, takeover );
		for ( const e of snap.breaks ?? [] ) seeBreak( e );
		if ( snap.breaks ) breaks = snap.breaks;
		for ( const e of snap.bodies ) {

			if ( broken.has( e.id ) ) continue;
			let b = bodies.get( e.id );
			if ( ! b ) { addBody( e.d, e.s, e.id ); b = bodies.get( e.id ); }
			b.s.set( e.s );
			b.sAt = now;
			b.awake = ! e.z;
			if ( ! b.pred ) physics?.setState( e.id, e.s, !! e.z ); // (a predicted one: mine goes on, pulled toward theirs: predictStep)
			b.samples.push( { tick: snap.tick, s: Float64Array.from( e.s ) } );
			if ( b.samples.length > 12 ) b.samples.shift();
			if ( takeover ) b.samples.length = 0;

		}

		sim.tick = snap.tick;
		// the authority's clock as seen from here: snapshots arrive ~20 Hz; between them it's extrapolated
		const predicted = sim.est.tick + ( now - sim.est.at ) * HZ / 1000;
		sim.est = { tick: Math.abs( predicted - snap.tick ) > 30 ? snap.tick : predicted + ( snap.tick - predicted ) * 0.1, at: now };

	};

	// ---------------------------------------------------------------- drawing
	const qmul = ( a, b ) => [
		a[ 3 ] * b[ 0 ] + a[ 0 ] * b[ 3 ] + a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ],
		a[ 3 ] * b[ 1 ] - a[ 0 ] * b[ 2 ] + a[ 1 ] * b[ 3 ] + a[ 2 ] * b[ 0 ],
		a[ 3 ] * b[ 2 ] + a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] + a[ 2 ] * b[ 3 ],
		a[ 3 ] * b[ 3 ] - a[ 0 ] * b[ 0 ] - a[ 1 ] * b[ 1 ] - a[ 2 ] * b[ 2 ]
	];
	const slerp = ( a, b, t, out ) => {

		let [ ax, ay, az, aw ] = [ a[ 3 ], a[ 4 ], a[ 5 ], a[ 6 ] ];
		let bx = b[ 3 ], by = b[ 4 ], bz = b[ 5 ], bw = b[ 6 ];
		if ( ax * bx + ay * by + az * bz + aw * bw < 0 ) { bx = - bx; by = - by; bz = - bz; bw = - bw; }
		const x = ax + ( bx - ax ) * t, y = ay + ( by - ay ) * t, z = az + ( bz - az ) * t, w = aw + ( bw - aw ) * t;
		const l = Math.hypot( x, y, z, w ) || 1;
		out[ 3 ] = x / l; out[ 4 ] = y / l; out[ 5 ] = z / l; out[ 6 ] = w / l;

	};

	// position + rotation to draw: as stepped (I run it), else interpolated between the snapshots around "now − 100 ms"
	sim.pose = ( id, out, now = performance.now() ) => {

		const b = bodies.get( id );
		if ( ! b ) return null;
		if ( b.pred ) { for ( let i = 0; i < 7; i ++ ) out[ i ] = b.p[ i ]; return out; }
		interpolate( b, out, now );
		if ( b.blend ) {

			const f = ( now - b.blend.start ) / b.blend.ms;
			if ( f >= 1 ) b.blend = null;
			else {

				const k = 1 - f * f * ( 3 - 2 * f ), o = b.blend.off, q = b.blend.q;
				out[ 0 ] += o[ 0 ] * k; out[ 1 ] += o[ 1 ] * k; out[ 2 ] += o[ 2 ] * k;
				// (the rotation difference, scaled by k: a slerp from none to q)
				const part = [ 0, 0, 0, 1, 0, 0, 0 ];
				slerp( [ 0, 0, 0, 0, 0, 0, 1 ], [ 0, 0, 0, q[ 0 ], q[ 1 ], q[ 2 ], q[ 3 ] ], k, part );
				const r = qmul( part.slice( 3, 7 ), [ out[ 3 ], out[ 4 ], out[ 5 ], out[ 6 ] ] );
				out[ 3 ] = r[ 0 ]; out[ 4 ] = r[ 1 ]; out[ 5 ] = r[ 2 ]; out[ 6 ] = r[ 3 ];

			}

		}

		return out;

	};

	function interpolate( b, out, now ) {

		const S = b.samples;
		if ( sim.running || S.length < 1 ) { for ( let i = 0; i < 7; i ++ ) out[ i ] = b.s[ i ]; return; }
		const t = sim.est.tick + ( now - sim.est.at ) * HZ / 1000 - INTERP_TICKS;
		const last = S[ S.length - 1 ];
		if ( t >= last.tick ) {

			// past the newest snapshot (a late one): on along its velocity, a little way (a body at rest stays put)
			const dt = Math.min( t - last.tick, EXTRAPOLATE_TICKS ) / HZ;
			for ( let k = 0; k < 3; k ++ ) out[ k ] = last.s[ k ] + ( last.s[ 7 + k ] ?? 0 ) * dt;
			for ( let k = 3; k < 7; k ++ ) out[ k ] = last.s[ k ];
			return;

		}

		let i = S.length - 1;
		while ( i > 0 && S[ i - 1 ].tick > t ) i --;
		if ( i === 0 ) { for ( let k = 0; k < 7; k ++ ) out[ k ] = S[ 0 ].s[ k ]; return; }
		const a = S[ i - 1 ], c = S[ i ];
		const f = Math.min( 1, Math.max( 0, ( t - a.tick ) / Math.max( 1, c.tick - a.tick ) ) );
		for ( let k = 0; k < 3; k ++ ) out[ k ] = a.s[ k ] + ( c.s[ k ] - a.s[ k ] ) * f;
		slerp( a.s, c.s, f, out );

	};

	const push = ( act ) => {

		// (capped: at most 9 m/s of change to the body — a slam's blast throws a crate as far as a ball — and never
		// under 60, a punch's)
		const m = bodies.get( act.id )?.desc.mass ?? 20, cap = Math.max( 60, m * 9 );
		const [ x, y, z ] = act.impulse, l = Math.hypot( x, y, z ), k = l > cap ? cap / l : 1;
		physics.impulse( act.id, { x: x * k, y: y * k, z: z * k }, act.point ? { x: act.point[ 0 ], y: act.point[ 1 ], z: act.point[ 2 ] } : null );

	};

	// ---------------------------------------------------------------- prediction (players who don't run the world)
	sim.where = ( b ) => ( b.pred ? b.p : b.s );

	// my push: numbered (the authority's snapshots say when it's done), and done here at once. Returns the act to send
	sim.predict = ( act, now = performance.now() ) => {

		if ( sim.running || ! sim.prediction || act?.type !== 'push' || ! physics || ! bodies.has( act.id ) ) return act;
		act = { ...act, seq: ++ pushSeq };
		pushedAt.set( act.seq, now );
		const b = bodies.get( act.id );
		predictBody( b, now );
		b.pred.seq = act.seq;
		push( act );
		return act;

	};

	function predictBody( b, now ) {

		if ( b.pred ) { b.pred.touch = now; return; }
		// from where it's drawn now (the authority's, ~50 ms ago, or still easing back from an earlier prediction)
		if ( b.blend || b.samples.length ) {

			const q = new Array( 7 );
			sim.pose( b.id, q, now );
			const s = Float64Array.from( b.s );
			for ( let i = 0; i < 7; i ++ ) s[ i ] = q[ i ];
			physics.setState( b.id, s, false );

		} else physics.setState( b.id, b.s, false );

		physics.getState( b.id, b.p );
		b.pred = { since: now, seq: 0, touch: now, still: 0 };
		b.blend = null;
		predicting ++;

	}

	function release( b, now ) {

		// the drawn pose now (mine) vs the authority's: the difference eases away
		const mine = Array.from( b.p.subarray( 0, 7 ) );
		b.pred = null;
		predicting --;
		const theirs = new Array( 7 );
		sim.pose( b.id, theirs, now );
		const off = [ mine[ 0 ] - theirs[ 0 ], mine[ 1 ] - theirs[ 1 ], mine[ 2 ] - theirs[ 2 ] ];
		// rotation: mine = q · theirs → q = mine · theirs⁻¹
		const q = qmul( mine.slice( 3, 7 ), [ - theirs[ 3 ], - theirs[ 4 ], - theirs[ 5 ], theirs[ 6 ] ] );
		// (eased away over BLEND_MS, longer for a bigger difference: never a dash across)
		b.blend = { off, q, start: now, ms: BLEND_MS + 700 * Math.min( 1, Math.hypot( ...off ) ) };
		physics.setState( b.id, b.s, ! b.awake );

	}

	// the predicted bodies stepped here (fixed 60 Hz), with everything else where the authority last put it; my
	// capsule and the bodies near it start a prediction (walking into a crate shoves it), so does a predicted body
	// moving into another; handed back once all's settled
	function predictStep( dt, now ) {

		if ( ! physics ) return;
		const me = sim.prediction && sim.me && players.get( sim.me );
		if ( me ) for ( const b of bodies.values() ) if ( nearMe( b, me ) ) predictBody( b, now );
		if ( ! predicting ) { predAcc = 0; if ( me ) physics.prepare( me.x, me.z ); return; }
		predAcc = Math.min( predAcc + dt, 0.1 );
		while ( predAcc >= 1 / HZ ) {

			predAcc -= 1 / HZ;
			for ( const [ id, p ] of players ) physics.setPlayer( id, p.x, p.y, p.z, now );
			physics.step( now );
			for ( const b of bodies.values() ) {

				if ( ! b.pred ) continue;
				physics.getState( b.id, b.p );
				const moving = Math.hypot( b.p[ 7 ], b.p[ 8 ], b.p[ 9 ] ) > 0.3;
				if ( moving ) for ( const id of physics.touching( b.id ) ) { const o = bodies.get( id ); if ( ! o.pred ) predictBody( o, now ); }

			}

		}

		for ( const b of bodies.values() ) if ( b.pred ) pull( b, now, dt );
		for ( const b of bodies.values() ) {

			const P = b.pred;
			if ( ! P ) continue;
			const still = physics.isSleeping( b.id ) || ( Math.hypot( b.p[ 7 ], b.p[ 8 ], b.p[ 9 ] ) < 0.08 && Math.hypot( b.p[ 10 ], b.p[ 11 ], b.p[ 12 ] ) < 0.25 );
			P.still = still ? P.still + dt * 1000 : 0;
			const theirsStill = ! b.awake || Math.hypot( b.s[ 7 ], b.s[ 8 ], b.s[ 9 ] ) < 0.08;
			const settled = P.still > REST_MS && theirsStill && ackMine >= P.seq && now - P.touch > TOUCH_MS;
			if ( settled || now - P.since > PREDICT_MAX_MS ) release( b, now );

		}

	}

	// a predicted body, each frame, toward the authority's (b.s, its latest): once the authority has my push (acked; a
	// body I only walked into: at once), part of the way to its state carried forward by the delay and by how long ago
	// it came — gently while I'm touching it (the authority hears of my moves a half round trip late), firmly after
	function pull( b, now, dt ) {

		const P = b.pred;
		if ( P.seq && ackMine < P.seq ) return; // (the authority hasn't done my push yet: its version is from before it)
		const touching = now - Math.max( P.since, P.touch ) < rtt + 50;
		const f = 1 - Math.exp( - dt / ( touching ? PULL_TOUCH_S : PULL_S ) );
		const lag = Math.min( 0.3, rtt / 2000 + ( b.awake ? ( now - ( b.sAt ?? now ) ) / 1000 : 0 ) ), s = b.s, p = b.p;
		const flying = b.awake && Math.abs( s[ 8 ] ) > 0.5; // (falling or thrown: gravity carries it on too)
		for ( let k = 0; k < 3; k ++ ) {

			const target = s[ k ] + ( b.awake ? s[ 7 + k ] * lag : 0 ) + ( k === 1 && flying ? - 8 * lag * lag : 0 ); // (½ g t²: −16 m/s²)
			p[ k ] += ( target - p[ k ] ) * f;
			p[ 7 + k ] += ( ( b.awake ? s[ 7 + k ] : 0 ) - p[ 7 + k ] ) * f;
			p[ 10 + k ] += ( ( b.awake ? s[ 10 + k ] : 0 ) - p[ 10 + k ] ) * f;

		}

		// (the rotation: a little toward theirs too)
		const q = [ 0, 0, 0, 0, 0, 0, 0 ];
		slerp( p, s, f, q );
		for ( let k = 3; k < 7; k ++ ) p[ k ] = q[ k ];
		physics.setState( b.id, p, false );

	}

	function nearMe( b, me ) {

		const r = b.desc.shape === 'box' ? b.desc.size[ 0 ] * 0.6 : b.desc.size[ 0 ];
		const s = sim.where( b );
		return Math.hypot( s[ 0 ] - me.x, s[ 2 ] - me.z ) < r + 0.5 && s[ 1 ] + r > me.y - 0.3 && s[ 1 ] - r < me.y + 1.9;

	}

	// ---------------------------------------------------------------- requests (the authority does them)
	sim.act = ( from, act, { ownerId = null, cheats = false } = {} ) => {

		switch ( act?.type ) {

			case 'push': { // a punch or a shove: an impulse on a body, at a point

				if ( ! physics || ! bodies.has( act.id ) ) return;
				push( act );
				if ( act.seq > ( acks.get( from ) ?? 0 ) ) acks.set( from, act.seq );
				break;

			}

			case 'hold': { // telekinesis: { id, to: [ x, y, z ] } held there, or { id, to: null, fling?: [ vx, vy, vz ] } let go (thrown)

				const b = bodies.get( act.id );
				if ( ! physics || ! b ) return;
				const h = holds.get( act.id );
				if ( h && h.by !== from && sim.tick - h.tick <= HOLD_TICKS ) return; // (someone else's)
				if ( act.to == null ) {

					holds.delete( act.id );
					const v = act.fling;
					if ( Array.isArray( v ) && v.length === 3 && v.every( Number.isFinite ) ) {

						// (thrown: at most 26 m/s, slower the heavier — a felled tree ~15)
						const cap = Math.min( 26, 2400 / ( b.desc.mass ?? 20 ) ), l = Math.hypot( ...v ), k = l > cap ? cap / l : 1;
						physics.throwBody( act.id, v.map( ( c ) => c * k ) );

					}
					break;

				}
				if ( ! Array.isArray( act.to ) || act.to.length !== 3 || ! act.to.every( Number.isFinite ) ) return;
				holds.set( act.id, { by: from, to: act.to, tick: sim.tick } );
				break;

			}

			case 'break': { // a blow that breaks a barrel: { id, cut: { n, o } (the cut's plane, in its own frame), seed, mode }

				const b = bodies.get( act.id );
				if ( ! b || b.desc.kind !== 'barrel' || broken.has( act.id ) ) return;
				const n = act.cut?.n, o = act.cut?.o;
				if ( ! [ ...( n ?? [] ), ...( o ?? [] ) ].every( Number.isFinite ) || n.length !== 3 || o.length !== 3 ) return;
				const dir = Array.isArray( act.dir ) && act.dir.length === 2 && act.dir.every( Number.isFinite ) ? act.dir : null;
				const e = { id: act.id, tick: sim.tick, d: b.desc, s: pack( b ), cut: { n, o }, seed: act.seed | 0, mode: act.mode === 'smash' ? 'smash' : 'slice', dir };
				breaks.push( e );
				if ( b.desc.home ) respawns.push( { tick: sim.tick + RESPAWN, d: b.desc, s: [ ...b.desc.home, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0 ] } );
				seeBreak( e );
				break;

			}

			case 'give': // (cheats) items into a player's inventory (worldstate.js: an event they take)
				if ( from !== ownerId && ! cheats ) return;
				sim.world?.act( from, act, sim.tick );
				break;

			case 'build': case 'unbuild': case 'restyle': case 'door': case 'harvest': // what players change: buildings, trees and rocks (worldstate.js)
				if ( sim.world?.act( from, act, sim.tick ) || sim.world?.takeDirty() ) sim.structureChanged = true;
				break;

			case 'hurt': // a blow on a creature (npcs.js): { id, dmg, dir, kb }
				sim.npcs?.hurt( act, from );
				break;

			case 'npcs': // (cheats) creatures on or off ({ on }), or one made where asked ({ at: [ x, z ] })
				if ( ! sim.npcs || ( from !== ownerId && ! cheats ) ) return;
				if ( typeof act.on === 'boolean' ) sim.npcs.enabled = act.on;
				if ( Array.isArray( act.at ) && act.at.length === 2 && act.at.every( Number.isFinite ) ) sim.npcs.spawnAt( act.at[ 0 ], act.at[ 1 ] );
				break;

			case 'spawn': // (testing) a crate or a ball dropped where asked
				if ( bodies.size >= 200 ) return;
				addBody( act.desc, [ ...act.at, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0 ] );
				break;

			case 'time': // the clock and the weather (cheats: game.js's !commands): { hour }, { rate } (game hours per
				// second), { scrub } (hours per second added, held), { dayStep } (± days: the moon's phase follows),
				// { fog } (0 off … 3 thick; null: morning fog as it comes), { cover } (cloud cover 0–1; null: the weather's own), { weather } (a fixed
				// weather by name, environment.js FIXED; null: as it comes). The owner, or anyone
				// while the owner allows cheats
				if ( from !== ownerId && ! cheats ) return;
				if ( Number.isFinite( act.hour ) ) sim.clock.hour = act.hour;
				if ( Number.isFinite( act.rate ) ) sim.clock.rate = Math.min( Math.max( act.rate, 0 ), 2 );
				if ( Number.isFinite( act.scrub ) ) sim.clock.scrub = act.scrub;
				if ( Number.isFinite( act.dayStep ) ) sim.clock.day += Math.round( act.dayStep );
				if ( act.fog === null || ( Number.isInteger( act.fog ) && act.fog >= 0 && act.fog <= 3 ) ) sim.clock.fog = act.fog; // (null: the mornings' own)
				if ( act.cover === null || ( Number.isFinite( act.cover ) && act.cover >= 0 && act.cover <= 1 ) ) sim.clock.cover = act.cover;
				if ( act.weather === null || [ 'clear', 'cloudy', 'overcast', 'rain', 'storm' ].includes( act.weather ) ) sim.clock.weather = act.weather;
				wrapClock();
				break;

		}

	};

	// the tick to draw at: as stepped (I run it), else the authority's, a little behind (as the bodies: interpolate)
	sim.drawTick = ( now = performance.now() ) => ( sim.running ? sim.tick : sim.est.tick + ( now - sim.est.at ) * HZ / 1000 - INTERP_TICKS );
	/** what comes back after a while (barrels): is one like that on its way; none like that any more */
	sim.comesBack = ( f ) => respawns.some( ( r ) => f( r.d ) );
	sim.dropRespawns = ( f ) => { respawns = respawns.filter( ( r ) => ! f( r.d ) ); };
	sim.addBody = addBody;
	sim.removeBody = removeBody;
	return sim;

}

// the shared things a new world starts with: a few crates and balls by the spawn, placed from the seed (the same on
// every player's machine; only the owner's are used, the rest come in snapshots)
export function startingBodies( sim, ground, spawn ) {

	const crate = ( s ) => ( { shape: 'box', size: [ s, s, s ], mass: 25 * s ** 3 / 0.343 } );
	const ball = ( r ) => ( { shape: 'ball', size: [ r ], mass: 6 } );
	const barrel = ( p ) => ( { shape: 'cylinder', size: [ 0.36, 0.95 ], mass: 30, kind: 'barrel', home: p } );
	const at = ( dx, dz, lift ) => { const x = spawn.x + dx, z = spawn.z + dz; return [ x, ground.heightAt( x, z ) + lift, z ]; };
	const put = ( desc, p ) => sim.addBody( desc, [ ...p, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0 ] );
	// a little stack of crates and a few balls, ahead of where she starts
	for ( let i = 0; i < 3; i ++ ) put( crate( 0.7 ), at( - 1 + i * 0.75, - 6, 0.36 ) );
	for ( let i = 0; i < 2; i ++ ) put( crate( 0.7 ), at( - 0.62 + i * 0.75, - 6, 1.08 ) );
	put( crate( 0.7 ), at( - 0.25, - 6, 1.8 ) );
	put( crate( 1.1 ), at( 3.5, - 4, 0.56 ) );
	for ( let i = 0; i < 3; i ++ ) put( ball( 0.3 ), at( - 4 + i * 0.9, - 3.5, 0.32 ) );
	// barrels to slash (game.js: a sword's blow breaks one; it's back a minute later)
	for ( const [ dx, dz ] of [ [ - 3.2, - 7.2 ], [ - 4.1, - 7.8 ], [ - 3.4, - 8.6 ], [ 5.6, - 6.2 ], [ 6.3, - 7.1 ] ] ) { const p = at( dx, dz, 0.48 ); put( barrel( p ), p ); }

}
