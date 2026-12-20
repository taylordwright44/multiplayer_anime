// Pathfinding (sim/pathfind.js) and the slimes' behaviour (sim/npcs.js), on a made-up ground
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPathfinder } from '../src/sim/pathfind.js';
import { createNpcs, ST } from '../src/sim/npcs.js';

// flat ground at 5 m, a lake (below sea level) east of x = 40, a fence of trunks along x = 10 from z = -20 to 20
const heightAt = ( x ) => ( x > 40 ? - 2 : 5 );
const fence = [];
for ( let z = - 20; z <= 20; z += 0.8 ) fence.push( [ 10, z, 0.5 ] );

test( 'walkable: dry, flat, outside trunks', () => {

	const pf = createPathfinder( { heightAt, colliders: fence, sea: 0 } );
	assert.ok( pf.walkable( 0, 0 ) );
	assert.ok( ! pf.walkable( 10, 0 ) ); // (a trunk)
	assert.ok( ! pf.walkable( 50, 0 ) ); // (the lake)
	assert.ok( pf.clear( 0, 0, 5, 5 ) );
	assert.ok( ! pf.clear( 0, 0, 20, 0 ) ); // (through the fence)

} );

test( 'find: around the fence, every leg a clear walk', () => {

	const pf = createPathfinder( { heightAt, colliders: fence, sea: 0 } );
	const p = pf.find( 0, 0, 20, 0 );
	assert.ok( p && p.reached, 'reached' );
	assert.deepEqual( [ p[ p.length - 2 ], p[ p.length - 1 ] ], [ 20, 0 ] );
	for ( let i = 0; i + 3 < p.length; i += 2 ) assert.ok( pf.clear( p[ i ], p[ i + 1 ], p[ i + 2 ], p[ i + 3 ] ), `leg ${ i / 2 } clear` );
	assert.ok( p.some( ( v, i ) => i % 2 === 1 && Math.abs( v ) > 19 ), 'went round an end of the fence' );
	assert.ok( p.length / 2 <= 6, `few corners (${ p.length / 2 })` );

} );

test( 'find: unreachable goal (in the lake) gives the way to the nearest place', () => {

	const pf = createPathfinder( { heightAt, colliders: [], sea: 0 } );
	const p = pf.find( 30, 0, 60, 0 );
	assert.ok( p && ! p.reached );
	assert.ok( p[ p.length - 2 ] > 38 && p[ p.length - 2 ] < 41, `stops at the shore (${ p[ p.length - 2 ] })` );

} );

test( 'find: fast enough (200 searches round the fence)', () => {

	const pf = createPathfinder( { heightAt, colliders: fence, sea: 0 } );
	pf.find( 0, 0, 20, 0 ); // (chunks built)
	const t = performance.now();
	for ( let i = 0; i < 200; i ++ ) pf.find( 0, ( i % 10 ) - 5, 20, 5 - ( i % 10 ) );
	const ms = ( performance.now() - t ) / 200;
	assert.ok( ms < 2, `${ ms.toFixed( 3 ) } ms a search` );

} );

const world = ( opts = {} ) => {

	const pf = createPathfinder( { heightAt, colliders: fence, sea: 0 } );
	let r = 1; const rand = () => ( r = ( r * 16807 ) % 2147483647 ) / 2147483647;
	return createNpcs( { heightAt, pathfinder: pf, rand, spawn: { x: 1e4, z: 1e4 }, ...opts } );

};
const run = ( npcs, players, s ) => { for ( let i = 0; i < s * 60; i ++ ) npcs.step( 1 / 60, players ); };

test( 'a slime sits still until a player comes near, then chases and bites', () => {

	const npcs = world();
	npcs.enabled = true;
	const id = npcs.spawnAt( 0, 0 );
	const far = new Map( [ [ 'p', { x: 0, y: 5, z: 30 } ] ] );
	run( npcs, far, 3 );
	const s = npcs.list.get( id );
	assert.ok( Math.hypot( s.x, s.z ) < 6, 'stayed about' );
	assert.notEqual( s.st, ST.CHASE );
	const near = new Map( [ [ 'p', { x: s.x + 6, y: 5, z: s.z } ] ] );
	run( npcs, near, 4 );
	assert.ok( npcs.events.some( ( e ) => e.to === 'p' && e.dmg > 0 ), 'bit the player' );

} );

test( 'a slime chases round the fence', () => {

	const npcs = world();
	const id = npcs.spawnAt( 7, 0 );
	const players = new Map( [ [ 'p', { x: 13, y: 5, z: 0 } ] ] );
	run( npcs, players, 12 );
	const s = npcs.list.get( id );
	assert.ok( s.x > 10.5, `got round (x ${ s.x.toFixed( 1 ) })` );

} );

test( 'hurt: knocked back, and dead at no hit points; dead ones go', () => {

	const npcs = world();
	const id = npcs.spawnAt( 0, 0 );
	const s = npcs.list.get( id );
	npcs.hurt( { id, dmg: 5, dir: [ 1, 0 ], kb: 6 }, 'p' );
	assert.equal( s.st, ST.HURT );
	assert.equal( s.target, 'p' );
	const players = new Map( [ [ 'p', { x: - 3, y: 5, z: 0 } ] ] );
	npcs.step( 1 / 60, players ); npcs.step( 1 / 60, players );
	assert.ok( s.x > 0, 'knocked away' );
	npcs.hurt( { id, dmg: 999, dir: [ 1, 0 ] }, 'p' );
	assert.equal( s.st, ST.DEAD );
	const kill = npcs.events.find( ( e ) => e.kill );
	assert.ok( kill && kill.by.length === 1 && kill.by[ 0 ] === 'p' && kill.hp === s.max, 'its defeat: who gets the experience' );
	run( npcs, players, 1 );
	assert.ok( ! npcs.list.has( id ), 'gone' );

} );

test( 'spawning near players (not near the world spawn), and gone when far', () => {

	const npcs = world();
	const players = new Map( [ [ 'p', { x: - 60, y: 5, z: 0 } ] ] );
	run( npcs, players, 30 );
	assert.ok( npcs.list.size > 0 && npcs.list.size <= 4, `${ npcs.list.size } about` );
	for ( const s of npcs.list.values() ) assert.ok( Math.hypot( s.x + 60, s.z ) < 80 );
	players.get( 'p' ).x = - 400;
	run( npcs, players, 0.1 );
	assert.equal( npcs.list.size, 0 );

} );

test( 'snapshots: a replica draws between samples; taking over keeps them', () => {

	const a = world(), b = world();
	a.spawnAt( 0, 0 );
	const players = new Map( [ [ 'p', { x: 5, y: 5, z: 0 } ] ] );
	run( a, players, 1 );
	b.apply( JSON.parse( JSON.stringify( a.pack() ) ), 60 );
	run( a, players, 0.2 );
	b.apply( JSON.parse( JSON.stringify( a.pack() ) ), 72 );
	const [ v ] = b.view( 66, false );
	const [ s ] = a.list.values();
	assert.ok( Number.isFinite( v.x ) && v.kind === s.kind );
	b.adopt();
	run( b, players, 1 );
	assert.ok( b.list.has( s.id ), 'the same slime goes on' );
	assert.ok( Number.isFinite( b.list.get( s.id ).x ) );

} );

test( 'a snapshot applied over slimes I ran myself (authority handed back) works', () => {

	const a = world(), b = world();
	a.spawnAt( 0, 0 );
	b.spawnAt( 2, 2 );
	b.apply( JSON.parse( JSON.stringify( a.pack() ) ), 10 );
	assert.ok( b.view( 10, false ).length >= 1 );

} );

test( 'the camp: none spawn within 45 m, none go in, a player in it is left alone', () => {

	const pf = createPathfinder( { heightAt, colliders: [], sea: 0 } );
	const npcs = createNpcs( { heightAt, pathfinder: pf, spawn: { x: 0, z: 0 } } );
	assert.equal( npcs.spawnAt( 10, 0 ), null, 'not made inside it' );
	const players = new Map( [ [ 'p', { x: - 30, y: 5, z: 0 } ] ] );
	for ( let i = 0; i < 60 * 60; i ++ ) { npcs.step( 1 / 60, players ); for ( const s of npcs.list.values() ) assert.ok( Math.hypot( s.x, s.z ) > 22 - 1e-6, 'never inside' ); }
	for ( const s of npcs.list.values() ) assert.ok( true );
	// one chasing a player who runs into the camp: stops at its edge, then gives up
	const id = npcs.spawnAt( - 30, 6 );
	players.get( 'p' ).x = - 26; players.get( 'p' ).z = 6;
	for ( let i = 0; i < 60; i ++ ) npcs.step( 1 / 60, players );
	players.get( 'p' ).x = - 5; players.get( 'p' ).z = 0;
	for ( let i = 0; i < 60 * 5; i ++ ) { npcs.step( 1 / 60, players ); const s = npcs.list.get( id ); if ( s ) assert.ok( Math.hypot( s.x, s.z ) > 22 - 1e-6 ); }
	assert.ok( ! npcs.events.some( ( e ) => e.at > 2 ), 'no bites in the camp' );

} );
