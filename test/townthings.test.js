// The villages' barrels, crates and balls (game/townthings.js), and hopping over fences (game/vault.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildVillage, VILLAGE_ID } from '../src/game/houses.js';
import { thingsOf, createTownThings } from '../src/game/townthings.js';
import { createSim } from '../src/sim/sim.js';
import { boxesOf, toLocal, createLayout } from '../src/game/building.js';
import { bedOf, besideBed } from '../src/game/bedspawn.js';
import { vaultAt, vaultPose } from '../src/game/vault.js';

const rng = ( s ) => () => ( s = ( s * 16807 ) % 2147483647 ) / 2147483647;
const heightAt = () => 10, env = { heightAt, sea: 0, spawn: { x: 1e5, z: 1e5 }, obstaclesNear: () => [] };
const village = ( look, size, n = 1 ) => { for ( let k = 0; k < 12; k ++ ) { let id = VILLAGE_ID; const V = buildVillage( env, { x: 0, z: 0, rnd: rng( 100 * n + k + 1 ), look, size, id: () => id ++ } ); if ( V ) return V; } };

for ( const [ look, size, n ] of [ [ 'meadow', 'hamlet', 1 ], [ 'snow', 'town', 2 ], [ 'beach', 'village', 3 ] ] ) test( `${ look } ${ size }: barrels, crates and balls, none in a wall or a street, the same for everyone`, () => {

	const V = village( look, size, n ), A = thingsOf( V, { seed: 5, heightAt } );
	assert.deepEqual( A, thingsOf( V, { seed: 5, heightAt } ) );
	const count = ( f ) => A.filter( ( t ) => f( t.desc ) ).length;
	assert.ok( count( ( d ) => d.kind === 'barrel' ) >= 2 && count( ( d ) => d.shape === 'box' ) >= 2 && count( ( d ) => d.shape === 'ball' ) >= 1, JSON.stringify( A.map( ( t ) => t.desc.shape ) ) );
	assert.ok( A.length <= 32 );
	for ( const { desc, p } of A ) for ( const b of V.pieces.flatMap( boxesOf ) ) {

		const r = desc.shape === 'box' ? desc.size[ 0 ] / 2 : desc.size[ 0 ], [ lx, lz ] = toLocal( b.rot, p[ 0 ] - b.c[ 0 ], p[ 2 ] - b.c[ 2 ] );
		if ( b.c[ 1 ] - b.h[ 1 ] < p[ 1 ] + 0.4 && b.c[ 1 ] + b.h[ 1 ] > p[ 1 ] - 0.4 ) assert.ok( Math.hypot( Math.max( 0, Math.abs( lx ) - b.h[ 0 ] ), Math.max( 0, Math.abs( lz ) - b.h[ 2 ] ) ) > r, 'in something built' );

	}

} );

test( 'put there as someone comes, gone when nobody is, a slashed barrel back later, nothing twice', async () => {

	const V = village( 'snow', 'town', 2 ), sim = await createSim( { physics: true, ground: { heightAt, trunks: [], sea: 0 } } );
	sim.me = 'me'; sim.start( null );
	const T = createTownThings( { sim, villages: () => [ V ], seed: 5, heightAt } ), n = T.things( V, 0 ).length;
	const at = ( x, k = 30 ) => { for ( let i = 0; i < k; i ++ ) { T.step( [ { x, z: 0 } ] ); for ( let j = 0; j < 7; j ++ ) sim.update( 1 / 60, performance.now() ); } return sim.bodies.size; };
	assert.equal( at( 900 ), 0 );
	assert.equal( at( V.r + 100 ), n );
	assert.equal( at( V.r + 100 ), n, 'not twice' );
	at( 0, 60 );
	for ( const b of sim.bodies.values() ) { const t = T.things( V, 0 ).find( ( o ) => o.desc.town === b.desc.town ); assert.ok( Math.hypot( b.s[ 0 ] - t.p[ 0 ], b.s[ 1 ] - t.p[ 1 ], b.s[ 2 ] - t.p[ 2 ] ) < 0.25, `${ b.desc.shape } stays where it was put` ); }
	const barrel = [ ...sim.bodies.values() ].find( ( b ) => b.desc.kind === 'barrel' );
	sim.act( 'me', { type: 'break', id: barrel.id, cut: { n: [ 0, 1, 0 ], o: [ 0, 0, 0 ] }, seed: 1, mode: 'slice' } );
	assert.equal( at( 0, 10 ), n - 1, 'slashed: gone' );
	assert.equal( at( 0, 540 ), n, 'back a minute later' );
	assert.equal( at( 900 ), 0, 'nobody there' );
	assert.equal( at( 0 ), n );

} );

test( 'over a fence: from either side, clear of its rail; not along it, not into a wall, off a balcony only by a jump', () => {

	const L = createLayout( env );
	L.add?.( { id: 1, type: 'fence', x: 0, y: 10, z: 0, rot: 0.4 } );
	const near = L.near( 0, 0, 2 ).length ? L : { near: () => [ { id: 1, type: 'fence', x: 0, y: 10, z: 0, rot: 0.4 } ] };
	const s = Math.sin( 0.4 ), c = Math.cos( 0.4 ), G = { ground: () => 10 };
	for ( const side of [ 1, - 1 ] ) {

		const at = { x: s * 0.45 * side, z: c * 0.45 * side, y: 10, dx: - s * side, dz: - c * side }, V = vaultAt( near, at, G );
		assert.ok( V );
		assert.ok( ( V.x1 * s + V.z1 * c ) * side < - 0.5, 'on the other side' );
		for ( let u = 0; u <= 1; u += 0.02 ) { const p = vaultPose( V, u ); if ( Math.abs( p.x * s + p.z * c ) < 0.08 ) assert.ok( p.y > 11, `over the rail (${ p.y })` ); }
		assert.equal( vaultPose( V, 1 ).y, 10 );
		assert.equal( vaultAt( near, { ...at, dx: c, dz: - s }, G ), null, 'along it' );
		assert.equal( vaultAt( near, { ...at, dx: - at.dx, dz: - at.dz }, G ), null, 'away from it' );
		assert.equal( vaultAt( near, at, { ...G, clear: () => false } ), null, 'no room' );
		assert.equal( vaultAt( near, at, { ground: () => 7 } ), null, 'a balcony' );
		assert.ok( vaultAt( near, at, { ground: () => 7, far: true } ) );

	}

} );

test( 'back to her bed while it stands: beside it where there is room; gone, or another thing in its place: none', () => {

	const bed = { id: 9, type: 'bed', x: 5, y: 3, z: - 2, rot: 0.7 }, home = { id: 9, x: 5, y: 3, z: - 2 };
	assert.equal( bedOf( home, new Map( [ [ 9, bed ] ] ) ), bed );
	assert.equal( bedOf( home, new Map() ), null );
	assert.equal( bedOf( null, new Map() ), null );
	assert.equal( bedOf( home, new Map( [ [ 9, { ...bed, type: 'table' } ] ] ) ), null );
	assert.equal( bedOf( home, new Map( [ [ 9, { ...bed, x: 50 } ] ] ) ), null );
	const [ x, y, z ] = besideBed( bed, { ground: () => 3, room: () => true } );
	assert.ok( Math.abs( Math.hypot( x - 5, z + 2 ) - 1 ) < 0.01 && y === 3 );
	assert.deepEqual( besideBed( bed, { ground: () => 3, room: () => false } ), [ 5, 3.6, - 2 ] );
	assert.deepEqual( besideBed( bed, { ground: () => 0, room: () => true } ), [ 5, 3.6, - 2 ], 'not off the edge of an upper floor' );

} );
