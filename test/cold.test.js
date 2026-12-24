// The climate (engine/terrain-gen.js): snow in the north of the map (−z), desert in the south, never near each other; the
// same for everyone, clear of the spawn
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTerrain } from '../src/engine/terrain-gen.js';

for ( const seed of [ 7, 42, 99, 2024 ] ) test( `seed ${ seed }: snow in the north, desert in the south`, () => {

	const half = 4096, A = createTerrain( seed, half ), B = createTerrain( seed, half ), S = A.coldSite();
	assert.deepEqual( S, B.coldSite() );
	assert.ok( Math.abs( S.x ) < half && Math.abs( S.z ) < half );
	assert.ok( A.cold( S.x, S.z ) > 0.5, 'under snow in the middle' );
	assert.ok( A.cold( 1.5, 14 ) < 0.5, 'none at the spawn' );
	let snowy = 0, n = 0;
	const snows = [], deserts = [];
	for ( let x = - half + 64; x < half; x += 128 ) for ( let z = - half + 64; z < half; z += 128 ) {

		const c = A.cold( x, z ), f = A.fields( x, z );
		assert.equal( c, B.cold( x, z ) );
		assert.ok( c >= 0 && c <= 1 && Math.abs( c - f.cold ) < 1e-9 );
		if ( c > 0.3 ) snows.push( [ x, z ] );
		if ( f.arid > 0.3 ) deserts.push( [ x, z ] );
		if ( c > 0.5 ) snowy ++;
		n ++;

	}
	assert.ok( deserts.length > 40, `some desert (${ deserts.length })` );
	assert.ok( snows.every( ( [ , z ] ) => z < 0 ), 'snow only in the north' );
	assert.ok( deserts.reduce( ( s, [ , z ] ) => s + z, 0 ) / deserts.length > 0.2 * half, 'the desert in the south' );
	let gap = Infinity;
	for ( const [ x, z ] of snows ) for ( const [ a, b ] of deserts ) gap = Math.min( gap, Math.hypot( x - a, z - b ) );
	console.log( `  seed ${ seed }: ${ gap.toFixed( 0 ) } m between snow and desert at the nearest` );
	assert.ok( gap > 400, `${ gap } m between` );
	assert.ok( snowy / n > 0.01 && snowy / n < 0.4, `${ ( snowy / n * 100 ).toFixed( 1 ) }% of the map` );

} );
