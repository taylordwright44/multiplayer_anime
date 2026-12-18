// Every seed makes a playable world: the spawn on dry, gentle ground, and typed seeds read the same way every time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTerrain, SEA } from '../src/engine/terrain-gen.js';
import { parseSeed, SEED_MAX } from '../src/game/seed.js';
import { mulberry32 } from '../src/engine/lib/noise.js';

test( 'any seed: the spawn is dry, gentle ground', () => {

	const r = mulberry32( 2024 );
	const seeds = [ 1, 2, 7, 42, 999999, SEED_MAX, SEED_MAX - 1, ...Array.from( { length: 300 }, () => 1 + Math.floor( r() * ( SEED_MAX - 1 ) ) ) ];
	let lowest = Infinity, steepest = 0;
	for ( const seed of seeds ) {

		const T = createTerrain( seed );
		for ( let a = 0; a < 16; a ++ ) for ( const d of [ 0, 10, 25, 40 ] ) {

			const x = 1.5 + Math.cos( a / 16 * Math.PI * 2 ) * d, z = 14 + Math.sin( a / 16 * Math.PI * 2 ) * d;
			const h = T.height( x, z ), slope = Math.hypot( T.height( x + 1, z ) - h, T.height( x, z + 1 ) - h );
			lowest = Math.min( lowest, h - SEA ); steepest = Math.max( steepest, slope );
			assert.ok( h > SEA + 3, `seed ${ seed }: water near the spawn (${ h.toFixed( 1 ) } m at ${ x.toFixed( 0 ) }, ${ z.toFixed( 0 ) })` );
			assert.ok( slope < 0.45, `seed ${ seed }: a steep spawn (${ slope.toFixed( 2 ) })` );

		}

	}

	console.log( `  ${ seeds.length } seeds: spawn at least ${ lowest.toFixed( 1 ) } m above the water, slope at most ${ steepest.toFixed( 2 ) }` );

} );

test( 'seeds as typed: numbers are kept, words are hashed the same way every time, all in range', () => {

	assert.equal( parseSeed( '7' ), 7 );
	assert.equal( parseSeed( ' 123456 ' ), 123456 );
	assert.equal( parseSeed( '0' ), 1 );
	assert.equal( parseSeed( '-55' ), 55 );
	assert.equal( parseSeed( '99999999999999' ), 99999999999999 % SEED_MAX );
	assert.equal( parseSeed( 'cozy forest' ), parseSeed( 'cozy forest' ) );
	assert.notEqual( parseSeed( 'cozy forest' ), parseSeed( 'cozy forests' ) );
	for ( const s of [ 'a', 'cozy forest', '🌲🌲', '1.5', '', 'x'.repeat( 500 ) ] ) { const v = parseSeed( s ); assert.ok( Number.isInteger( v ) && v >= 1 && v <= SEED_MAX, `${ s } → ${ v }` ); }

} );
