// The simulation: physics continues seamlessly when another player takes over from a snapshot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, startingBodies } from '../src/sim/sim.js';

// gently sloped ground with one tree
const ground = { heightAt: ( x, z ) => 0.02 * x, trunks: [ [ 3, - 8, 0.4 ] ], sea: - 5 };
const spawn = { x: 0, z: 0 };

test( 'crates settle; a replica follows; the replica takes over and the world goes on from there', async () => {

	const a = await createSim( { ground } ), b = await createSim( { ground } );
	startingBodies( a, ground, spawn );
	a.start( null );
	let now = 0;
	for ( let i = 0; i < 240; i ++ ) { now += 1000 / 60; a.update( 1 / 60, now ); if ( i % 3 === 0 ) b.apply( i === 0 ? a.full() : a.delta(), now ); }
	b.apply( a.full(), now );
	assert.equal( b.bodies.size, a.bodies.size );
	for ( const [ id, ab ] of a.bodies ) {

		const y = ab.s[ 1 ], g = ground.heightAt( ab.s[ 0 ], ab.s[ 2 ] );
		assert.ok( y > g - 0.05 && y < g + 2.5, `body ${ id } rests on the ground (y ${ y.toFixed( 2 ) }, ground ${ g.toFixed( 2 ) })` );
		assert.ok( Math.hypot( ab.s[ 0 ] - b.bodies.get( id ).s[ 0 ], ab.s[ 1 ] - b.bodies.get( id ).s[ 1 ] ) < 1e-2, 'the replica has the same state' );

	}

	// a punch on the top crate (id 6), at the authority
	a.act( 'A', { type: 'push', id: 6, impulse: [ 0, 25, - 45 ] } );
	for ( let i = 0; i < 6; i ++ ) { now += 1000 / 60; a.update( 1 / 60, now ); }
	// handover: a stops, b continues from a's state
	const snap = a.full();
	a.stop();
	b.start( snap );
	const z0 = b.bodies.get( 6 ).s[ 2 ];
	for ( let i = 0; i < 60; i ++ ) { now += 1000 / 60; b.update( 1 / 60, now ); }
	assert.ok( b.tick > snap.tick, 'b steps on' );
	assert.ok( b.bodies.get( 6 ).s[ 2 ] < z0 - 0.3, 'the punched crate keeps flying the way it was hit, at b' );
	assert.ok( b.physics.tiles > 0, 'b built its ground' );

} );

test( 'a clock change is the owner\'s alone', async () => {

	const a = await createSim( { physics: false, ground } );
	a.start( null );
	a.act( 'B', { type: 'time', hour: 3 }, { ownerId: 'A' } );
	assert.notEqual( a.clock.hour, 3 );
	a.act( 'A', { type: 'time', hour: 3 }, { ownerId: 'A' } );
	assert.equal( a.clock.hour, 3 );

} );

test( 'with cheats allowed anyone changes the clock and the weather; nonsense is ignored; a replica gets it all', async () => {

	const a = await createSim( { physics: false, ground } ), b = await createSim( { physics: false, ground } );
	a.start( null );
	a.act( 'B', { type: 'time', fog: 2 }, { ownerId: 'A' } );
	assert.equal( a.clock.fog, undefined ); // (cheats off: not B's to change)
	a.act( 'B', { type: 'time', hour: 22, dayStep: 3, fog: 2, cover: 0.95, rate: 0 }, { ownerId: 'A', cheats: true } );
	assert.deepEqual( [ a.clock.hour, a.clock.day, a.clock.fog, a.clock.cover, a.clock.rate ], [ 22, 3, 2, 0.95, 0 ] );
	a.act( 'B', { type: 'time', hour: 'x', fog: 9, cover: 7, rate: 50, dayStep: NaN }, { ownerId: 'A', cheats: true } );
	assert.deepEqual( [ a.clock.hour, a.clock.day, a.clock.fog, a.clock.cover, a.clock.rate ], [ 22, 3, 2, 0.95, 2 ] ); // (rate: capped)
	a.act( 'B', { type: 'time', cover: null }, { ownerId: 'A', cheats: true } );
	assert.equal( a.clock.cover, null ); // (back to the weather's own)
	b.apply( a.full(), 0, true );
	assert.deepEqual( b.clock, a.clock );

} );

test( 'grass slows a rolling ball to a stop (and holds it on a gentle slope); bare ground lets it roll', async () => {

	const run = async ( grass, slope, impulse ) => {

		const g = { heightAt: ( x, z ) => slope * x, trunks: [], sea: - 50, grassAt: () => grass };
		const sim = await createSim( { ground: g } );
		const id = sim.addBody( { shape: 'ball', size: [ 0.3 ], mass: 6 }, [ 0, 0.31, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0 ] );
		sim.start( null );
		let now = 0;
		for ( let i = 0; i < 30; i ++ ) { now += 1000 / 60; sim.update( 1 / 60, now ); }
		if ( impulse ) sim.act( 'A', { type: 'push', id, impulse } );
		const x0 = sim.bodies.get( id ).s[ 0 ];
		for ( let i = 0; i < 60 * 12; i ++ ) { now += 1000 / 60; sim.update( 1 / 60, now ); }
		const b = sim.bodies.get( id );
		return { moved: Math.abs( b.s[ 0 ] - x0 ), speed: Math.hypot( b.s[ 7 ], b.s[ 8 ], b.s[ 9 ] ), asleep: ! b.awake };

	};

	// a 3° slope (downhill: −x): thick grass holds it (up to ~4°)
	const bare = await run( 0, 0.05 ), grass = await run( 1, 0.05 );
	assert.ok( bare.speed > 1 && bare.moved > 10, `bare ground: still rolling after 12 s (${ bare.speed.toFixed( 2 ) } m/s, ${ bare.moved.toFixed( 1 ) } m)` );
	assert.ok( grass.asleep && grass.moved < 0.5, `grass: held still (${ grass.moved.toFixed( 2 ) } m, asleep ${ grass.asleep }; 12 s: past the time a tile unused is dropped — not from under a body)` );
	// flat grass: a full-strength punch (5 m/s) rolls a few metres, then stops (~4 m)
	const punched = await run( 1, 0, [ 30, 0, 0 ] );
	assert.ok( punched.asleep && punched.moved > 2 && punched.moved < 12, `flat grass, punched: stopped after ${ punched.moved.toFixed( 1 ) } m` );

} );

test( 'telekinesis: a held crate goes where it is held, one holder at a time, and is thrown when let go', async () => {

	const a = await createSim( { ground } );
	startingBodies( a, ground, spawn );
	a.start( null );
	let now = 0;
	const run = ( n ) => { for ( let i = 0; i < n; i ++ ) { now += 1000 / 60; a.update( 1 / 60, now ); } };
	run( 120 );
	const s = a.bodies.get( 6 ).s, to = [ s[ 0 ] + 2, s[ 1 ] + 2.5, s[ 2 ] - 1 ];
	for ( let i = 0; i < 12; i ++ ) { a.act( 'A', { type: 'hold', id: 6, to } ); run( 6 ); }
	const p = a.bodies.get( 6 ).s;
	assert.ok( Math.hypot( p[ 0 ] - to[ 0 ], p[ 1 ] - to[ 1 ], p[ 2 ] - to[ 2 ] ) < 0.3, `held there (${ [ ...p.slice( 0, 3 ) ].map( ( v ) => v.toFixed( 2 ) ) } vs ${ to })` );
	a.act( 'B', { type: 'hold', id: 6, to: [ 0, 9, 0 ] } );
	assert.deepEqual( a.holds.get( 6 ).to, to, 'not taken by another player while held' );
	a.act( 'A', { type: 'hold', id: 6, to: null, fling: [ 0, 0, - 100 ] } );
	assert.equal( a.holds.has( 6 ), false );
	const z0 = a.bodies.get( 6 ).s[ 2 ];
	run( 10 );
	assert.ok( a.bodies.get( 6 ).s[ 2 ] < z0 - 1.5, 'thrown the way it was flung (its speed capped)' );
	a.act( 'B', { type: 'hold', id: 6, to: [ 0, 4, 0 ] } );
	run( 31 + 1 );
	assert.equal( a.holds.has( 6 ), false, 'a hold not renewed lapses' );

} );
