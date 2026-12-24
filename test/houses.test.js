// Houses and villages from the building pieces (src/game/houses.js): whole, held up, by a player's rules, lived in
// (the door reached, the stairs climbed), the same every time from the same seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLayout, PIECES, MATS, PACKS, TABS, MAT_TYPES, PIECE_TYPES, costOf, toWorld, WALL_H } from '../src/game/building.js';
import { planHouse, buildHouse, buildVillage, findVillages, LOOKS, VILLAGE_ID } from '../src/game/houses.js';
import { cellRandom } from '../src/engine/scatter.js';

const env = ( heightAt = () => 10, trees = [] ) => ( { heightAt, sea: 0, spawn: { x: - 500, z: - 500 }, obstaclesNear: ( x, z, r ) => trees.filter( ( t ) => Math.hypot( t[ 0 ] - x, t[ 1 ] - z ) < r + t[ 2 ] ) } );
const rng = ( n ) => cellRandom( n ).at( 1, 2, 3 );
const ids = ( n = 1 ) => () => n ++;
const count = ( list, type ) => list.filter( ( p ) => p.type === type ).length;

test( 'houses: 400 of them, every look, each whole and held up, with a door, a bed and a light', () => {

	const seen = new Set();
	for ( let n = 0; n < 400; n ++ ) {

		const look = Object.keys( LOOKS )[ n % Object.keys( LOOKS ).length ], rnd = rng( n ), L = createLayout( env() );
		L.set( new Map() );
		const plan = planHouse( rnd, look ), H = buildHouse( L, plan, { x: 5, z: - 3, rot: n * 0.37, rnd, id: ids() } );
		const what = `house ${ n } ${ JSON.stringify( plan ) }`;
		assert.ok( H, what );
		assert.deepEqual( H.missed, [], what );
		seen.add( `${ plan.roof }${ JSON.stringify( plan.blocks ) }` );
		const cells = H.cells.length, store = plan.kind === 'barn' || plan.kind === 'shed';
		assert.ok( H.pieces.every( ( p ) => ! p.mat || MATS[ p.mat ] ) && ( look === 'meadow' || ! H.pieces.some( ( p ) => p.mat === 'plaster' || p.mat === 'brick' ) ), 'of its own land\'s materials: ' + what );
		assert.equal( count( H.pieces, 'foundation' ), cells, what );
		assert.ok( count( H.pieces, 'roof' ) + count( H.pieces, 'flatroof' ) === cells, what );
		assert.equal( count( H.pieces, 'stairs' ), plan.storeys - 1, what );
		assert.ok( store || H.beds.length >= 1, 'a bed: ' + what );
		assert.ok( H.pieces.some( ( p ) => PIECES[ p.type ].light ), 'a light: ' + what );
		// (worked out afresh, as every machine does: all held up)
		const M = createLayout( env() );
		M.set( new Map( H.pieces.map( ( p ) => [ p.id, p ] ) ) );
		for ( const p of H.pieces ) assert.ok( M.held( p.id ), `${ p.type } held up: ${ what }` );

	}
	assert.ok( seen.size >= 30, `${ seen.size } shapes` );

} );

test( 'houses with stairs: from the door to every floor on foot, and room before the first step', () => {

	let n = 0;
	for ( let k = 0; n < 24; k ++ ) {

		const rnd = rng( 1000 + k ), plan = planHouse( rnd );
		if ( plan.storeys < 2 ) continue;
		n ++;
		const L = createLayout( env() );
		L.set( new Map() );
		const H = buildHouse( L, plan, { x: 0, z: 0, rot: 0, rnd, id: ids() } );
		// flood over 0.2 m steps: her feet follow the floors; no solid box (0.3 m round her) at her height; up at most
		// a step. She starts outside the door, which is open
		const solid = H.pieces.filter( ( p ) => p.type !== 'door' && p.type !== 'stairs' && p.type !== 'foundation' && p.type !== 'floor' && ! PIECES[ p.type ].soft ).flatMap( ( p ) => L.boxes( p ) ).filter( ( b ) => ! b.pitch );
		const S = 0.2, R = 0.3, start = [ Math.round( H.door.x / S ), Math.round( H.door.z / S ), 10 ], seen = new Set(), queue = [ start ];
		const top = Array( plan.storeys ).fill( 0 );
		while ( queue.length ) {

			const [ i, j, y ] = queue.pop();
			for ( const [ di, dj ] of [ [ 1, 0 ], [ - 1, 0 ], [ 0, 1 ], [ 0, - 1 ] ] ) {

				const x = ( i + di ) * S, z = ( j + dj ) * S;
				if ( Math.abs( x ) > H.hx + 2 || Math.abs( z ) > H.hz + 2 ) continue;
				const h = Math.max( 10, L.surfaceAt( x, z, y ) ), key = `${ i + di },${ j + dj },${ h.toFixed( 1 ) }`;
				if ( seen.has( key ) || h - y > 0.7 ) continue;
				if ( solid.some( ( b ) => { const c = Math.cos( b.rot ), s = Math.sin( b.rot ), dx = x - b.c[ 0 ], dz = z - b.c[ 2 ]; return Math.abs( dx * c - dz * s ) < b.h[ 0 ] + R && Math.abs( dx * s + dz * c ) < b.h[ 2 ] + R && b.c[ 1 ] - b.h[ 1 ] < h + 1.6 && b.c[ 1 ] + b.h[ 1 ] > h + 0.4; } ) ) continue;
				seen.add( key );
				for ( let s = 0; s < plan.storeys; s ++ ) if ( Math.abs( h - ( 10.25 + s * WALL_H ) ) < 0.05 ) top[ s ] ++;
				queue.push( [ i + di, j + dj, h ] );

			}

		}
		assert.ok( top.every( ( t ) => t > 150 ), `every floor (${ top } spots): ${ JSON.stringify( plan ) }` );
		// 2 m of clear floor before the first step, as wide as the stairs
		const clearBoxes = H.pieces.filter( ( p ) => ! PIECES[ p.type ].soft && ! [ 'foundation', 'floor', 'stairs' ].includes( p.type ) ).flatMap( ( p ) => L.boxes( p ) ).filter( ( b ) => ! b.pitch );
		for ( const p of H.pieces ) if ( p.type === 'stairs' ) for ( const lz of [ - 2.3, - 3, - 3.8 ] ) for ( const lx of [ - 1, 0, 1 ] ) {

			const [ dx, dz ] = toWorld( p.rot, lx, lz ), X = p.x + dx, Z = p.z + dz;
			assert.ok( Math.abs( L.surfaceAt( X, Z, p.y ) - p.y ) < 0.05, 'floor before the stairs' );
			assert.ok( ! clearBoxes.some( ( b ) => { const c = Math.cos( b.rot ), s = Math.sin( b.rot ), ex = X - b.c[ 0 ], ez = Z - b.c[ 2 ]; return Math.abs( ex * c - ez * s ) < b.h[ 0 ] && Math.abs( ex * s + ez * c ) < b.h[ 2 ] && b.c[ 1 ] - b.h[ 1 ] < p.y + 1.6 && b.c[ 1 ] + b.h[ 1 ] > p.y + 0.1; } ), 'nothing before the stairs' );

		}

	}

} );

test( 'on a slope: the floor level, a step up to the door, the base down to the ground; not on a cliff, in water, in a tree', () => {

	const plan = { kind: 'cottage', w: 2, d: 2, storeys: 1, roof: 'pitched', blocks: [ { i: 0, j: 0, w: 2, d: 2, n: 1, axis: 'x' } ], mats: { base: 'stone', walls: 'wood', upper: 'wood', roof: 'wood' }, door: 0, balcony: null, run: 0 };
	const make = ( e, rot = 0 ) => { const L = createLayout( e ); L.set( new Map() ); const H = buildHouse( L, plan, { x: 0, z: 0, rot, rnd: rng( 5 ), id: ids() } ); return H ?? ( assert.equal( L.pieces.size, 0, 'nothing left behind' ), null ); };
	const slope = env( ( x ) => 10 + x * 0.12 ), H = make( slope, Math.PI / 2 ); // (the door uphill)
	assert.ok( H );
	for ( const p of H.pieces ) if ( p.type === 'foundation' ) for ( const [ i, j ] of [ [ 1, 1 ], [ 1, - 1 ], [ - 1, 1 ], [ - 1, - 1 ] ] ) { const [ dx ] = toWorld( p.rot, i * 1.9, j * 1.9 ); assert.ok( p.b < slope.heightAt( p.x + dx ) ); }
	assert.equal( make( slope, - Math.PI / 2 ), null, 'the door too high over the ground downhill' );
	assert.equal( make( env( ( x ) => 10 + x * 0.5 ) ), null, 'too steep' );
	assert.equal( make( env( () => 0.5 ) ), null, 'too wet' );
	assert.equal( make( env( undefined, [ [ 1, 1, 0.5 ] ] ) ), null, 'a tree' );

} );

test( 'villages: found by the seed, the same every time, on fit ground, nothing in the air', () => {

	const heightAt = ( x, z ) => 14 + 9 * Math.sin( x / 260 ) * Math.cos( z / 310 ) + 0.5 * Math.sin( x / 23 + z / 31 );
	const bioAt = ( x, z, c ) => ( c === 1 ? 0.5 + 0.5 * Math.sin( x / 400 ) * Math.sin( z / 350 ) : c === 2 ? 0.6 : 0 );
	const trees = Array.from( { length: 3000 }, ( _, i ) => [ ( i * 733.7 % 4096 ) - 2048, ( i * 391.3 % 4096 ) - 2048, 0.5 ] );
	const e = { ...env( heightAt, trees ), spawn: { x: 0, z: 0 } }, opts = { half: 2048, sea: 0, spawn: { x: 0, z: 0 }, heightAt, bioAt, env: e };
	const A = findVillages( { seed: 7, ...opts } ), B = findVillages( { seed: 7, ...opts } ), C = findVillages( { seed: 8, ...opts } );
	assert.deepEqual( A, B );
	assert.notDeepEqual( A.map( ( v ) => [ v.x, v.z ] ), C.map( ( v ) => [ v.x, v.z ] ) );
	assert.equal( A.length, 5 );
	assert.ok( Math.hypot( A[ 0 ].x, A[ 0 ].z ) < 800, 'one within a walk of the spawn' );
	const all = A.flatMap( ( v ) => v.pieces );
	assert.equal( new Set( all.map( ( p ) => p.id ) ).size, all.length, 'ids of their own' );
	assert.ok( all.every( ( p ) => p.id >= VILLAGE_ID ) );
	const L = createLayout( e );
	L.set( new Map( all.map( ( p ) => [ p.id, p ] ) ) );
	const t0 = performance.now();
	for ( const p of all ) assert.ok( L.held( p.id ), p.type );
	console.log( `  ${ A.map( ( v ) => `${ v.name }: ${ v.size }, ${ v.layout }, ${ v.houses.length } houses, ${ v.pieces.length } pieces` ).join( '; ' ) }; what's held up worked out in ${ ( performance.now() - t0 ).toFixed( 0 ) } ms` );
	assert.ok( new Set( A.map( ( v ) => v.size ) ).size >= 2, 'not all one size' );
	assert.ok( A.every( ( v ) => v.houses.length >= 4 && v.houses.every( ( h ) => ! h.missed.length ) && v.pieces.some( ( p ) => p.type === 'well' ) ) );

} );

test( 'the packs: every material in one, every piece in the menu once, each paid for in logs or stone', () => {

	assert.deepEqual( PACKS.flatMap( ( P ) => P.mats ).sort(), [ ...MAT_TYPES ].sort() );
	const inMenu = TABS.flatMap( ( t ) => t.groups.flatMap( ( g ) => g.types ) );
	assert.deepEqual( [ ...inMenu ].sort(), [ ...PIECE_TYPES ].sort() );
	// (a saved world names them by their places in these lists: new ones only at the end)
	assert.deepEqual( MAT_TYPES.slice( 0, 4 ), [ 'wood', 'stone', 'plaster', 'brick' ] );
	assert.equal( PIECE_TYPES.indexOf( 'woodpile' ), 26 );
	const sum = ( c ) => Object.values( c ).reduce( ( a, n ) => a + n, 0 );
	for ( const mat of MAT_TYPES ) for ( const type of [ 'foundation', 'wall', 'roof', 'door' ] ) assert.equal( sum( costOf( type, mat ) ), sum( costOf( type ) ), `${ mat } ${ type }` );
	assert.deepEqual( costOf( 'wall', 'brick' ), { log: 1, stone: 2 } );
	assert.deepEqual( costOf( 'wall', 'plaster' ), { log: 2, stone: 1 } );

} );

test( 'places by their land: a fishing village by the water, cabins on a snowy slope, clay houses in the desert', () => {

	const build = ( look, size, e, x = 0 ) => { for ( let n = 0; n < 12; n ++ ) { const V = buildVillage( e, { x, z: 0, rnd: rng( 300 + n ), look, size, id: ids( VILLAGE_ID ) } ); if ( V ) return V; } return null; };
	const whole = ( V, e ) => { const L = createLayout( e ); L.set( new Map( V.pieces.map( ( p ) => [ p.id, p ] ) ) ); for ( const p of V.pieces ) assert.ok( L.held( p.id ), p.type ); assert.ok( V.houses.every( ( h ) => ! h.missed.length ) ); };
	const has = ( V, ...types ) => { for ( const t of types ) assert.ok( V.pieces.some( ( p ) => p.type === t ), `${ t }: ${ [ ...new Set( V.pieces.map( ( p ) => p.type ) ) ] }` ); };
	const shore = env( ( x ) => 3 - Math.max( 0, x - 40 ) * 0.08 ), B = build( 'beach', 'village', shore );
	whole( B, shore ); has( B, 'rowboat', 'tiki', 'fishrack', 'crabpot' );
	for ( const p of B.pieces ) if ( p.type === 'rowboat' ) assert.ok( shore.heightAt( p.x, p.z ) > 0.3 && shore.heightAt( p.x, p.z ) < 1.8, 'drawn up on the sand' );
	const hill = env( ( x, z ) => 350 + 0.22 * x + 1.5 * Math.sin( z / 30 ) ), S = build( 'peak', 'outpost', hill );
	whole( S, hill ); has( S, 'snowman', 'icelantern', 'firepit' );
	const field = env(), N = build( 'snow', 'town', field );
	whole( N, field ); has( N, 'snowman', 'icelantern', 'well', 'stall' );
	const sand = env(), D = build( 'desert', 'town', sand );
	whole( D, sand ); has( D, 'cactuspot', 'claypots', 'awning', 'desertrug', 'well' );

} );
