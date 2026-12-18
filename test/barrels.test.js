// Barrels: a blow that breaks one (the 'break' act) takes it out of the shared world for everyone, each once (the
// breaker at once, the others from the authority's snapshots, the event repeated in several), with the same cut;
// it comes back home a minute later, and a late snapshot doesn't bring a broken one back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, startingBodies } from '../src/sim/sim.js';

const flat = { heightAt: () => 0, trunks: [], sea: - 5 };

test( 'a barrel broken: gone for everyone, once each, back after a minute', async () => {

	const A = await createSim( { ground: flat } ), B = await createSim( { ground: flat } );
	A.me = 'A'; B.me = 'B';
	startingBodies( A, flat, { x: 0, z: 0 } );
	A.start( null );
	B.apply( A.full(), 0, true ); B.stop();
	const barrels = [ ...A.bodies.values() ].filter( ( b ) => b.desc.kind === 'barrel' );
	assert.ok( barrels.length >= 3, 'barrels in the starting world' );
	let now = 0;
	const run = ( s ) => { for ( let i = 0; i < s * 60; i ++ ) { now += 1000 / 60; A.update( 1 / 60, now ); if ( i % 3 === 0 ) B.apply( A.delta(), now ); } };
	run( 1 ); // (settled)
	const id = barrels[ 0 ].id, n = A.bodies.size;
	const seenA = [], seenB = [];
	A.onBreak = ( e ) => seenA.push( e ); B.onBreak = ( e ) => seenB.push( e );
	const act = { type: 'break', id, cut: { n: [ 0, 1, 0 ], o: [ 0, 0.1, 0 ] }, seed: 1234, mode: 'slice', dir: [ 1, 0 ] };
	// B swings: broken on B's screen at once…
	B.breakHere( { ...act, s: Array.from( B.bodies.get( id ).s ) } );
	assert.equal( seenB.length, 1 ); assert.ok( ! B.bodies.has( id ) );
	// …then the authority does it, and its snapshots repeat the event: nothing more on B
	A.act( 'B', act );
	assert.equal( seenA.length, 1 ); assert.ok( ! A.bodies.has( id ) ); assert.equal( A.bodies.size, n - 1 );
	assert.deepEqual( seenA[ 0 ].cut, act.cut ); assert.equal( seenA[ 0 ].seed, 1234 );
	run( 2 );
	B.apply( A.full(), now );
	assert.equal( seenB.length, 1, 'once on B' ); assert.ok( ! B.bodies.has( id ) );
	// a second blow on it: nothing
	A.act( 'B', act ); assert.equal( seenA.length, 1 );
	// a barrel that isn't there, or bad numbers: nothing
	A.act( 'B', { ...act, id: barrels[ 1 ].id, cut: { n: [ 0, 'x', 0 ], o: [ 0, 0, 0 ] } } ); assert.ok( A.bodies.has( barrels[ 1 ].id ) );
	// a crate can't be broken
	const crate = [ ...A.bodies.values() ].find( ( b ) => b.desc.shape === 'box' );
	A.act( 'B', { ...act, id: crate.id } ); assert.ok( A.bodies.has( crate.id ) );
	// a minute on: a new barrel at its home, on both
	run( 59 );
	assert.equal( A.bodies.size, n, 'back on the authority' );
	const back = [ ...A.bodies.values() ].find( ( b ) => b.desc.kind === 'barrel' && ! barrels.some( ( o ) => o.id === b.id ) );
	assert.ok( back );
	assert.ok( Math.hypot( back.s[ 0 ] - barrels[ 0 ].desc.home[ 0 ], back.s[ 2 ] - barrels[ 0 ].desc.home[ 2 ] ) < 0.2, 'at home' );
	B.apply( A.full(), now );
	assert.ok( B.bodies.has( back.id ) );

} );

test( 'the respawns go with the world to a new authority', async () => {

	const A = await createSim( { ground: flat } ), B = await createSim( { ground: flat } );
	startingBodies( A, flat, { x: 0, z: 0 } );
	A.start( null );
	const id = [ ...A.bodies.values() ].find( ( b ) => b.desc.kind === 'barrel' ).id, n = A.bodies.size;
	A.act( 'A', { type: 'break', id, cut: { n: [ 1, 0, 0 ], o: [ 0, 0, 0 ] }, seed: 1, mode: 'smash' } );
	B.apply( A.full(), 0, true );
	B.start( null ); // (B takes over)
	let now = 0;
	for ( let i = 0; i < 61 * 60; i ++ ) { now += 1000 / 60; B.update( 1 / 60, now ); }
	assert.equal( B.bodies.size, n );

} );
