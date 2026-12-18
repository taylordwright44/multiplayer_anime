// My movement (game/mover.js: Rapier's character controller) against the other players: solid, shoulder to
// shoulder; two already inside each other ease apart; a head is slippery. On flat ground (y = 0), with the game's
// vertical rule (gravity 16 m/s², the ground holds her) as game.js does it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMover } from '../src/game/mover.js';

const flat = { heightAt: () => 0, obstacles: [] };

// steps her n frames (60 a second) moving (vx, vz) m/s, another player standing at `other`; her end state
function run( mover, me, other, n, vx = 0, vz = 0, watch = () => {} ) {

	const dt = 1 / 60;
	for ( let i = 0; i < n; i ++ ) {

		mover.setPlayer( 'player-x', ...other );
		me.vy -= 16 * dt;
		const dy = me.vy * dt, r = mover.move( me.x, me.y, me.z, { x: vx * dt, y: dy, z: vz * dt }, dt );
		if ( dy < 0 && r.y - me.y > dy * 0.5 && ! r.onThing ) me.vy = Math.max( me.vy, - 2 );
		me.x = r.x; me.y = r.y; me.z = r.z;
		if ( me.y <= 0 ) { me.y = 0; me.vy = 0; } else if ( r.onThing ) me.vy = 0;
		watch( me, r );

	}
	return me;

}
const apart = ( me, o ) => Math.hypot( me.x - o[ 0 ], me.z - o[ 2 ] );

test( 'walking into another player: stopped at their shoulder', async () => {

	const m = await createMover( flat ), other = [ 0, 0, 0 ];
	const me = run( m, { x: 0, y: 0, z: 3, vy: 0 }, other, 120, 0, - 3 );
	const d = apart( me, other );
	assert.ok( d > 0.6 && d < 0.68, `stopped ${ d.toFixed( 3 ) } m from their middle (0.63: touching)` );

} );

test( 'walking past another player: slides round them', async () => {

	const m = await createMover( flat ), other = [ 0, 0, 0 ];
	const me = run( m, { x: 0.2, y: 0, z: 3, vy: 0 }, other, 150, 0, - 3 );
	assert.ok( me.z < - 1, `got past (z ${ me.z.toFixed( 2 ) })` );

} );

test( 'inside each other (joining at one spot): eased apart, not stuck', async () => {

	const m = await createMover( flat ), other = [ 0, 0, 0 ];
	let biggest = 0, prev = null;
	const me = run( m, { x: 0.1, y: 0, z: 0, vy: 0 }, other, 60, 0, 0, ( s ) => { if ( prev ) biggest = Math.max( biggest, Math.hypot( s.x - prev.x, s.z - prev.z ) ); prev = { ...s }; } );
	const d = apart( me, other );
	assert.ok( d > 0.6, `apart after a second (${ d.toFixed( 3 ) } m)` );
	assert.ok( biggest < 0.1, `gently: the largest step a frame ${ biggest.toFixed( 3 ) } m` );
	// and she can walk away freely; back toward them, she's stopped at their shoulder again
	const off = run( m, me, other, 60, 2, 0 );
	assert.ok( off.x > 1.5, `walks off (x ${ off.x.toFixed( 2 ) })` );
	const back = run( m, off, other, 120, - 2, 0 );
	assert.ok( apart( back, other ) > 0.6, `and not back through them (${ apart( back, other ).toFixed( 2 ) } m)` );

} );

test( 'landing on someone\'s head: slides off onto the ground beside them, no hard fall', async () => {

	const m = await createMover( flat ), other = [ 0, 0, 0 ];
	let fastest = 0;
	const me = run( m, { x: 0.05, y: 2.4, z: 0, vy: 0 }, other, 120, 0, 0, ( s ) => { fastest = Math.min( fastest, s.vy ); } );
	assert.ok( me.y < 0.01, `on the ground (y ${ me.y.toFixed( 2 ) })` );
	assert.ok( apart( me, other ) > 0.6, `beside them (${ apart( me, other ).toFixed( 2 ) } m)` );
	assert.ok( fastest > - 7, `falling no faster than a short drop (${ fastest.toFixed( 1 ) } m/s)` );

} );
