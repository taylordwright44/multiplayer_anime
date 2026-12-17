// The shared simulation: what every player must see the same — the world clock, and things that move on their own
// (physics bodies; later NPCs). One player (the authority: session.js) steps it; the others apply its snapshots and
// draw them smoothed (interpolated ~100 ms behind). Any player can take over at any moment from the state it holds.
//
//   const sim = await createSim( { physics: true, ground } )
//   sim.start( snap ) / sim.stop()        I run it / I don't (session 'start' / 'stop')
//   sim.update( dt, now )                  each frame: steps it if I run it (fixed 60 Hz)
//   sim.full() / sim.delta()               snapshots: everything / what moved since the last delta
//   sim.apply( snap, now )                 a snapshot from the authority
//   sim.act( from, act, { ownerId } )      a player's request (authority): push, spawn, time
//   sim.pose( id, out )                    a body's position + rotation to draw (7 numbers)
//   sim.tick, sim.clock, sim.bodies

import { initPhysics, createPhysics } from './physics.js';

const HZ = 60, INTERP_TICKS = 6; // (100 ms behind the newest snapshot)

const round = ( v, k = 1000 ) => Math.round( v * k ) / k;

export async function createSim( { physics: usePhysics = true, ground, clock = { hour: 15.5, day: 0, rate: 1 / 60, scrub: 0 } } = {} ) {

	let physics = null;
	if ( usePhysics ) { await initPhysics(); physics = createPhysics( ground ); }

	const bodies = new Map(); // id → { id, desc, s: Float64Array(13) (state), samples: [ { tick, s } ], awake }
	const sim = {
		tick: 0, clock: { ...clock }, running: false, nextId: 1, bodies, physics,
		// (replicas) the authority's tick, estimated between snapshots: where interpolation draws from
		est: { tick: 0, at: 0 }
	};
	let acc = 0, lastDeltaTick = - 1;
	const players = new Map(); // id → { x, y, z } (the authority places their capsules)

	// ---------------------------------------------------------------- bodies
	function addBody( desc, s, id = sim.nextId ++ ) {

		const b = { id, desc, s: Float64Array.from( s ), samples: [], awake: true };
		bodies.set( id, b );
		physics?.addBody( id, desc, s );
		sim.nextId = Math.max( sim.nextId, id + 1 );
		sim.structureChanged = true;
		return id;

	}

	function removeBody( id ) {

		bodies.delete( id );
		physics?.removeBody( id );
		sim.structureChanged = true;

	}

	// ---------------------------------------------------------------- running it
	sim.start = ( snap ) => {

		if ( snap ) sim.apply( snap, performance.now(), true );
		// (a replica's physics bodies hold the last snapshot's states already: stepping goes on from there)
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

	sim.setPlayer = ( id, x, y, z ) => { players.set( id, { x, y, z } ); };
	sim.dropPlayer = ( id ) => players.delete( id );

	sim.update = ( dt, now ) => {

		if ( ! sim.running ) {

			// a replica: the clock runs on between snapshots (its rate is in them)
			sim.clock.hour += ( sim.clock.rate + ( sim.clock.scrub ?? 0 ) ) * dt;
			wrapClock();
			return 0;

		}

		acc = Math.min( acc + dt, 0.25 ); // (a long stall: no spiral of catch-up steps)
		let steps = 0;
		while ( acc >= 1 / HZ ) {

			acc -= 1 / HZ;
			sim.clock.hour += ( sim.clock.rate + ( sim.clock.scrub ?? 0 ) ) / HZ;
			wrapClock();
			if ( physics ) {

				for ( const [ id, p ] of players ) physics.setPlayer( id, p.x, p.y, p.z, now );
				physics.step( now );
				for ( const b of bodies.values() ) { physics.getState( b.id, b.s ); b.awake = ! physics.isSleeping( b.id ); }

			}

			sim.tick ++;
			steps ++;

		}

		return steps;

	};

	function wrapClock() {

		const c = sim.clock;
		if ( c.hour >= 24 ) { c.hour -= 24; c.day ++; } else if ( c.hour < 0 ) { c.hour += 24; c.day --; }

	}

	// ---------------------------------------------------------------- snapshots
	const pack = ( b ) => Array.from( b.s, ( v, i ) => round( v, i >= 3 && i < 7 ? 1e5 : 1e3 ) );

	sim.full = () => ( {
		tick: sim.tick, full: true, clock: { ...sim.clock }, nextId: sim.nextId,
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
		return { tick: sim.tick, clock: { ...sim.clock }, bodies: list };

	};

	sim.apply = ( snap, now, takeover = false ) => {

		if ( ! snap ) return;
		if ( snap.tick < sim.tick && ! takeover ) return; // (older than what I have: the unreliable channel's order is kept, but a reliable full may lag)
		sim.clock = { ...snap.clock };
		if ( snap.full ) {

			const keep = new Set( snap.bodies.map( ( e ) => e.id ) );
			for ( const id of [ ...bodies.keys() ] ) if ( ! keep.has( id ) ) removeBody( id );
			sim.nextId = Math.max( sim.nextId, snap.nextId ?? 1 );

		}

		for ( const e of snap.bodies ) {

			let b = bodies.get( e.id );
			if ( ! b ) { addBody( e.d, e.s, e.id ); b = bodies.get( e.id ); }
			b.s.set( e.s );
			b.awake = ! e.z;
			physics?.setState( e.id, e.s, !! e.z );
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
		const S = b.samples;
		if ( sim.running || S.length < 2 ) { for ( let i = 0; i < 7; i ++ ) out[ i ] = b.s[ i ]; return out; }
		const t = sim.est.tick + ( now - sim.est.at ) * HZ / 1000 - INTERP_TICKS;
		let i = S.length - 1;
		while ( i > 0 && S[ i - 1 ].tick > t ) i --;
		if ( i === 0 || t >= S[ S.length - 1 ].tick ) { const s = t >= S[ S.length - 1 ].tick ? S[ S.length - 1 ].s : S[ 0 ].s; for ( let k = 0; k < 7; k ++ ) out[ k ] = s[ k ]; return out; }
		const a = S[ i - 1 ], c = S[ i ];
		const f = Math.min( 1, Math.max( 0, ( t - a.tick ) / Math.max( 1, c.tick - a.tick ) ) );
		for ( let k = 0; k < 3; k ++ ) out[ k ] = a.s[ k ] + ( c.s[ k ] - a.s[ k ] ) * f;
		slerp( a.s, c.s, f, out );
		return out;

	};

	// ---------------------------------------------------------------- requests (the authority does them)
	sim.act = ( from, act, { ownerId = null } = {} ) => {

		switch ( act?.type ) {

			case 'push': { // a punch or a shove: an impulse on a body, at a point

				if ( ! physics || ! bodies.has( act.id ) ) return;
				const [ x, y, z ] = act.impulse, l = Math.hypot( x, y, z ), k = l > 60 ? 60 / l : 1; // (capped)
				physics.impulse( act.id, { x: x * k, y: y * k, z: z * k }, act.point ? { x: act.point[ 0 ], y: act.point[ 1 ], z: act.point[ 2 ] } : null );
				break;

			}

			case 'spawn': // (testing) a crate or a ball dropped where asked
				if ( bodies.size >= 200 ) return;
				addBody( act.desc, [ ...act.at, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0 ] );
				break;

			case 'time': // the owner sets the clock: { hour }, { rate } (game hours per second), { scrub } (hours per second
				// added while a key is held: [ ]), { dayStep } (± days)
				if ( from !== ownerId ) return;
				if ( act.hour !== undefined ) sim.clock.hour = act.hour;
				if ( act.rate !== undefined ) sim.clock.rate = act.rate;
				if ( act.scrub !== undefined ) sim.clock.scrub = act.scrub;
				if ( act.dayStep ) sim.clock.day += act.dayStep;
				wrapClock();
				break;

		}

	};

	sim.addBody = addBody;
	sim.removeBody = removeBody;
	return sim;

}

// the shared things a new world starts with: a few crates and balls by the spawn, placed from the seed (the same on
// every player's machine; only the owner's are used, the rest come in snapshots)
export function startingBodies( sim, ground, spawn ) {

	const crate = ( s ) => ( { shape: 'box', size: [ s, s, s ], mass: 25 * s ** 3 / 0.343 } );
	const ball = ( r ) => ( { shape: 'ball', size: [ r ], mass: 6 } );
	const at = ( dx, dz, lift ) => { const x = spawn.x + dx, z = spawn.z + dz; return [ x, ground.heightAt( x, z ) + lift, z ]; };
	const put = ( desc, p ) => sim.addBody( desc, [ ...p, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0 ] );
	// a little stack of crates and a few balls, ahead of where she starts
	for ( let i = 0; i < 3; i ++ ) put( crate( 0.7 ), at( - 1 + i * 0.75, - 6, 0.36 ) );
	for ( let i = 0; i < 2; i ++ ) put( crate( 0.7 ), at( - 0.62 + i * 0.75, - 6, 1.08 ) );
	put( crate( 0.7 ), at( - 0.25, - 6, 1.8 ) );
	put( crate( 1.1 ), at( 3.5, - 4, 0.56 ) );
	for ( let i = 0; i < 3; i ++ ) put( ball( 0.3 ), at( - 4 + i * 0.9, - 3.5, 0.32 ) );

}
