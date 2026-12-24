// What the villagers say, and a trader's deals (game/talk.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linesFor, towards, howFar, DEALS } from '../src/game/talk.js';
import { ITEMS } from '../src/game/inventory.js';

const V = [ { name: 'Here', look: 'snow', x: 0, z: 0 }, { name: 'There', look: 'desert', x: 0, z: - 1500 } ];
const who = ( o ) => ( { name: 'Ada', role: 'farmer', seed: 5, ...o } );

test( 'the way to the next place: the map\'s north is −z, its east +x', () => {

	assert.deepEqual( [ [ 0, - 9 ], [ 9, - 9 ], [ 9, 0 ], [ 9, 9 ], [ 0, 9 ], [ - 9, 9 ], [ - 9, 0 ], [ - 9, - 9 ] ].map( ( p ) => towards( 0, 0, ...p ) ), [ 'north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west' ] );
	assert.deepEqual( [ 420, 1000, 1500, 3020 ].map( howFar ), [ '400 metres', '1 kilometre', '1½ kilometres', '3 kilometres' ] );
	assert.ok( linesFor( who(), { village: V[ 0 ], villages: V } ).some( ( l ) => l.startsWith( 'There is about 1½ kilometres north of here' ) ) );

} );

test( 'something to say for everyone, at any hour, the same all through it', () => {

	for ( const role of [ 'farmer', 'child', 'trader', 'elder', 'nobody we know' ] ) for ( const weather of [ null, 'rain', 'snow', 'storm' ] ) for ( let hour = 0; hour < 24; hour ++ ) {

		const o = { day: 2, weather, village: V[ 0 ], villages: V }, a = linesFor( who( { role } ), { ...o, hour } );
		assert.ok( a.length >= 2 && a.every( ( l ) => typeof l === 'string' && l && ! l.includes( 'undefined' ) ) );
		assert.deepEqual( a, linesFor( who( { role } ), { ...o, hour: hour + 0.9 } ) );

	}
	assert.ok( linesFor( who(), { village: V[ 0 ] } ).length );

} );

test( 'the deals are in things there are, and no way round them makes something of nothing', () => {

	for ( const D of DEALS ) for ( const k of [ ...Object.keys( D.give ), ...Object.keys( D.get ) ] ) assert.ok( ITEMS[ k ], k );
	const [ A, B ] = DEALS;
	assert.ok( ( A.get.stone / A.give.log ) * ( B.get.log / B.give.stone ) < 1 );

} );
