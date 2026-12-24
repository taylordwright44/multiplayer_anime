// Frozen lakes (engine/ice.js) and sliding on them (game/slip.js), a crate shoved over one (sim/physics.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTerrain } from '../src/engine/terrain-gen.js';
import { createIce } from '../src/engine/ice.js';
import { slip } from '../src/game/slip.js';
import { createPhysics, initPhysics } from '../src/sim/physics.js';

for ( const seed of [ 7, 99, 2024 ] ) test( `seed ${ seed }: lakes in the cold country frozen, rivers and the sea not`, () => {

	const half = 4096, T = createTerrain( seed, half ), t0 = performance.now(), ice = createIce( { T, half } );
	console.log( `  ${ ice.lakes.map( ( l ) => `${ ( l.area / 1e4 ).toFixed( 1 ) } ha at ${ l.x.toFixed( 0 ) } ${ l.z.toFixed( 0 ) }` ).join( ', ' ) }; ${ ( performance.now() - t0 ).toFixed( 0 ) } ms` );
	assert.ok( ice.lakes.length > 0 );
	const B = createIce( { T: createTerrain( seed, half ), half } );
	assert.deepEqual( ice.mask, B.mask );
	for ( const l of ice.lakes ) assert.ok( T.cold( l.x, l.z ) > 0.3 && l.area <= 250000 );
	let n = 0;
	for ( let x = - half + 9; x < half; x += 18 ) for ( let z = - half + 9; z < half; z += 18 ) if ( ice.at( x, z ) ) {

		n ++;
		assert.ok( T.seawardAt( x, z ) < - 100, 'the sea' );
		assert.ok( [ - 12, - 6, 0, 6, 12 ].some( ( a ) => [ - 12, - 6, 0, 6, 12 ].some( ( b ) => T.still( x + a, z + b ) < 0.4 ) ), 'a river, or land' );

	}
	assert.ok( n > 10 );
	// (a lake whole or not at all: no water beside ice left open)
	for ( const l of ice.lakes ) for ( let x = l.x - 500; x < l.x + 500; x += 8 ) for ( let z = l.z - 500; z < l.z + 500; z += 8 ) if ( ice.at( x, z ) && T.still( x, z ) < - 0.3 )
		for ( const [ a, b ] of [ [ 8, 0 ], [ - 8, 0 ], [ 0, 8 ], [ 0, - 8 ] ] ) if ( T.still( x + a, z + b ) < - 0.3 && T.still( x + a / 2, z + b / 2 ) < - 0.3 ) assert.ok( ice.at( x + a, z + b ), `open water by the ice at ${ x } ${ z }` );
	for ( const R of T.rivers ) for ( const p of R.points ?? R.pts ?? [] ) { const x = p.x ?? p[ 0 ], z = p.z ?? p[ 1 ]; if ( T.still( x, z ) > 4 ) assert.ok( ! ice.at( x, z ), 'a river under ice' ); }

} );

test( 'sliding: off slowly, a long glide, further crouched, a wide turn; the same at any frame rate', () => {

	const run = ( v, want, s, o, fps = 60 ) => { let d = 0; for ( let i = 0; i < s * fps; i ++ ) { slip( v, want, { dt: 1 / fps, ...o } ); d += Math.hypot( v.x, v.z ) / fps; } return d; };
	const go = { x: 0, z: 0 };
	run( go, { x: 9.9, z: 0 }, 0.5 );
	assert.ok( go.x > 2 && go.x < 6, `${ go.x } m/s after half a second` );
	const stand = run( { x: 9.9, z: 0 }, { x: 0, z: 0 }, 4, { steering: false } ), low = run( { x: 9.9, z: 0 }, { x: 0, z: 0 }, 4, { steering: false, crouch: true } );
	assert.ok( stand > 12 && low > stand * 1.2, `${ stand } m, crouched ${ low } m` );
	const turn = { x: 9.9, z: 0 };
	run( turn, { x: - 9.9, z: 0 }, 0.4 );
	assert.ok( turn.x > 0, 'still going the old way' );
	const a = { x: 5, z: 1 }, b = { x: 5, z: 1 };
	run( a, { x: 0, z: 6 }, 1, {}, 30 ); run( b, { x: 0, z: 6 }, 1, {}, 120 );
	assert.ok( Math.hypot( a.x - b.x, a.z - b.z ) < 0.01 );
	const still = { x: 1, z: 0 };
	run( still, { x: 0, z: 0 }, 12, { steering: false } );
	assert.equal( still.x, 0, 'stops in the end' );

} );

test( 'a crate shoved over the ice goes far; over the ground it doesn\'t; it rests on the ice, not in the water', async () => {

	await initPhysics();
	const far = ( icy ) => {

		const P = createPhysics( { heightAt: () => 0, sea: icy ? 0 : - 50, iceAt: () => icy, trunks: [] } );
		P.addBody( 1, { shape: 'box', size: [ 0.8, 0.8, 0.8 ], mass: 20 }, [ 0, 0.41, 0, 0, 0, 0, 1, 6, 0, 0, 0, 0, 0 ] );
		for ( let i = 0; i < 180; i ++ ) P.step( i * 16 );
		return P.getState( 1, [] );

	};
	const I = far( true ), G = far( false );
	assert.ok( I[ 0 ] > 9 && I[ 0 ] > 3 * G[ 0 ], `${ I[ 0 ] } m, on the ground ${ G[ 0 ] } m` );
	assert.ok( Math.abs( I[ 1 ] - 0.4 ) < 0.05, `at ${ I[ 1 ] }` );

} );
