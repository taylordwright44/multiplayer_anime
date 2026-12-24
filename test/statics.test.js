// What's built, solid only near where it matters (src/sim/statics.js), in both physics worlds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStatics } from '../src/sim/statics.js';
import { initPhysics, createPhysics } from '../src/sim/physics.js';
import { createMover } from '../src/game/mover.js';

const box = ( x, y, z, h = [ 2, 0.2, 2 ] ) => ( { c: [ x, y, z ], h, q: [ 0, 0, 0, 1 ] } );

test( 'colliders: made near the points, dropped when they leave, none left over', () => {

	const have = new Set();
	const S = createStatics( { make: ( b ) => { const c = { b }; have.add( c ); return c; }, drop: ( c ) => { assert.ok( have.delete( c ) ); } } );
	for ( let i = 0; i < 100; i ++ ) S.add( 'p' + i, [ box( i * 20, 0, 0 ), box( i * 20, 3, 0 ) ] );
	assert.equal( have.size, 0 );
	S.keep( [ [ 200, 0, 8 ] ] );
	assert.ok( have.size >= 2 && have.size <= 8, String( have.size ) );
	assert.ok( [ ...have ].some( ( c ) => c.b.c[ 0 ] === 200 ) );
	S.add( 'new', [ box( 201, 6, 0 ) ] ); // (put up near: solid at once)
	assert.ok( [ ...have ].some( ( c ) => c.b.c[ 1 ] === 6 ) );
	for ( const c of S.remove( 'new' ) ) have.delete( c );
	assert.equal( S.active, have.size );
	S.keep( [ [ 1000, 0, 8 ], [ 200, 0, 8 ] ] );
	assert.ok( [ ...have ].some( ( c ) => c.b.c[ 0 ] === 1000 ) && [ ...have ].some( ( c ) => c.b.c[ 0 ] === 200 ) );
	S.keep( [] );
	assert.equal( have.size, 0 );
	assert.equal( S.active, 0 );

} );

test( 'a crate left on a far floor stays there, with no player near; the floor taken away, it falls', async () => {

	await initPhysics();
	const P = createPhysics( { heightAt: () => 0, trunks: [], sea: - 50 } );
	P.addStatic( 'floor', [ box( 500, 3, 500 ) ] );
	for ( let i = 0; i < 500; i ++ ) P.addStatic( 'far' + i, [ box( - 900 + i, 3, - 900 ) ] );
	P.addBody( 'c', { shape: 'box', size: [ 0.8, 0.8, 0.8 ], mass: 20 }, [ 500, 4, 500, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0 ] );
	P.setPlayer( 'me', 0, 0, 0, 0 );
	for ( let i = 0; i < 600; i ++ ) P.step( 0 );
	const y = () => P.bodies.get( 'c' ).translation().y;
	assert.ok( Math.abs( y() - 3.6 ) < 0.05, `on the floor: ${ y() }` );
	assert.equal( P.statics, 1, 'only the floor under it is in the world' );
	P.removeStatic( 'floor' );
	for ( let i = 0; i < 200; i ++ ) P.step( 0 );
	assert.ok( y() < 0.5, `fallen: ${ y() }` );

} );

test( 'a wall far from where she started stops her', async () => {

	const M = await createMover( { heightAt: () => 0, obstacles: [] } );
	M.addStatic( 'w', [ box( 300, 1.5, 0, [ 0.1, 1.5, 2 ] ) ] );
	let x = 0;
	for ( let i = 0; i < 4000; i ++ ) x = M.move( x, 0, 0, { x: 0.1, y: 0, z: 0 } ).x;
	assert.ok( x > 299 && x < 299.7, String( x ) );
	M.dispose();

} );
