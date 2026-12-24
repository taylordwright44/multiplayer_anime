// The villages' people (game/villagers.js): the same for everyone, home at night, never through a wall
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVillage, VILLAGE_ID } from '../src/game/houses.js';
import { createFolk, WALK } from '../src/game/villagers.js';

const rng = ( s ) => () => ( s = ( s * 16807 ) % 2147483647 ) / 2147483647;
const env = ( heightAt = () => 10 ) => ( { heightAt, sea: 0, spawn: { x: 1e5, z: 1e5 }, obstaclesNear: () => [] } );
const village = ( look, size, n = 1, e = env(), layout ) => { for ( let k = 0; k < 12; k ++ ) { let id = VILLAGE_ID; const V = buildVillage( e, { x: 0, z: 0, rnd: rng( 100 * n + k + 1 ), look, size, id: () => id ++, ...( layout ? { layout } : {} ) } ); if ( V ) return V; } throw new Error( 'no village' ); };
const hill = env( ( x, z ) => 350 + 0.22 * x + 1.5 * Math.sin( z / 30 ) );
const ALL = [ [ 'meadow', 'hamlet', 1, env(), 'ring' ], [ 'meadow', 'village', 2, env(), 'street' ], [ 'desert', 'town', 3, env(), 'cross' ], [ 'snow', 'town', 4, env(), 'street' ], [ 'beach', 'village', 5, env(), 'ring' ], [ 'peak', 'outpost', 6, hill ] ];

test( 'the same people, in the same places, whoever works it out and whenever they join', () => {

	const V = village( 'meadow', 'village' ), A = createFolk( V, { seed: 7 } ), B = createFolk( village( 'meadow', 'village' ), { seed: 7 } ), C = createFolk( V, { seed: 8 } );
	assert.deepEqual( A.people.map( ( p ) => [ p.name, p.role, p.look ] ), B.people.map( ( p ) => [ p.name, p.role, p.look ] ) );
	assert.notDeepEqual( A.people.map( ( p ) => p.name ), C.people.map( ( p ) => p.name ) );
	// (A has lived through three days; B asks for the third at once)
	for ( let T = 0; T < 72; T += 0.5 ) for ( const p of A.people ) A.at( p.id, T );
	for ( let T = 60; T < 72; T += 0.37 ) for ( const p of A.people ) { const { place: a, ...x } = A.at( p.id, T ), { place: b, ...y } = B.at( p.id, T ); assert.deepEqual( x, y ); assert.equal( a.id, b.id ); }

} );

for ( const [ look, size, n, e, layout ] of ALL ) test( `${ look } ${ size }${ layout ? ', ' + layout : '' }: a day of theirs`, () => {

	const V = village( look, size, n, e, layout ), t0 = performance.now(), F = createFolk( V, { seed: 7 } ), made = performance.now() - t0, P = F.people;
	assert.ok( P.length >= ( size === 'outpost' ? 3 : 5 ), `${ P.length } people` );
	assert.equal( new Set( P.map( ( p ) => p.name ) ).size, P.length );
	if ( size !== 'outpost' ) assert.ok( P.some( ( p ) => p.shop && p.role === 'trader' ), 'a trader' );
	let walked = 0, out = 0, n1 = 0, worst = 0;
	const acts = new Set();
	for ( const p of P ) {

		for ( const T of [ 0, 3, 5, 22.5, 23.9, 27 ] ) assert.equal( F.at( p.id, T ).act, 'home', `${ p.name } at ${ T }` );
		let last = F.at( p.id, 0 );
		for ( let T = 0; T < 48; T += 1 / 120 ) {

			const q = F.at( p.id, T ), d = Math.hypot( q.x - last.x, q.z - last.z );
			assert.ok( Number.isFinite( q.x + q.z + q.yaw ) );
			// (half a second a step: no jumps)
			worst = Math.max( worst, d );
			walked += d; acts.add( q.act );
			if ( T % 24 > 9 && T % 24 < 17 ) { n1 ++; if ( q.act !== 'home' ) out ++; }
			// (not in a house's wall, nor in a well, but where a place is: on a bench, behind a stall)
			if ( q.act === 'walk' && Math.hypot( q.x - q.place.x, q.z - q.place.z ) > 3 && Math.hypot( q.x - p.home.x, q.z - p.home.z ) > 3.5 && ! F.free( q.x, q.z, - 0.1 ) ) {

				const from = F.places.find( ( o ) => ( o.act === 'sit' || o.kind === 'stall' || o.kind === 'home' ) && Math.hypot( o.x - q.x, o.z - q.z ) < 3 );
				assert.ok( from, `${ p.name } walks through something at ${ T.toFixed( 2 ) }: ${ q.x.toFixed( 1 ) } ${ q.z.toFixed( 1 ) } to ${ q.at }` );

			}
			last = { ...q };

		}

	}
	assert.ok( worst < WALK * 1.25 * 0.5 + 0.7, `no jumps (${ worst.toFixed( 2 ) } m in half a second)` );
	assert.ok( out / n1 > 0.75, `out by day (${ ( out / n1 * 100 ).toFixed( 0 ) } %)` );
	assert.ok( walked / P.length > ( size === 'outpost' ? 8 : 60 ), 'they get about' );
	assert.ok( acts.has( 'walk' ) && acts.has( 'stand' ) );
	console.log( `  ${ P.length } people, ${ F.places.length } places (${ F.works.length } work, ${ F.seats.length } seats, ${ F.shops.length } stalls), ${ ( walked / P.length / 2 ).toFixed( 0 ) } m each a day, ${ [ ...acts ] }; made in ${ made.toFixed( 0 ) } ms` );

} );

test( 'no two on one bench, or behind one stall', () => {

	const F = createFolk( village( 'desert', 'town', 3 ), { seed: 11 } );
	for ( let T = 6; T < 21; T += 0.25 ) {

		const at = new Map();
		for ( const p of F.people ) { const q = F.at( p.id, T ); if ( q.act !== 'sit' && q.at !== 'stall' || q.act === 'walk' ) continue; assert.ok( ! at.has( q.place ), `${ p.name } and ${ at.get( q.place ) } at ${ T }` ); at.set( q.place, p.name ); }

	}

} );
