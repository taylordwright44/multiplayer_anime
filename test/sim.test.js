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
