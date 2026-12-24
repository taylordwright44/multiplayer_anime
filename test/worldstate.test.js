// The shared building and harvesting state (src/sim/worldstate.js): built by whoever runs the world, refunded when
// it can't be, taken down with what it held, trees cut and grown back (not into a building), copied over snapshots
// to another player's state, saved and loaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLayout } from '../src/game/building.js';
import { createWorldState, REGROW } from '../src/sim/worldstate.js';
import { planHouse, buildHouse, VILLAGE_ID } from '../src/game/houses.js';
import { cellRandom } from '../src/engine/scatter.js';

const env = { heightAt: () => 10, sea: 0, spawn: { x: - 500, z: - 500 }, obstaclesNear: () => [] };
const nodes = { b1: { kind: 'tree', x: 30, z: 0, r: 0.5, hp: 60 }, b2: { kind: 'tree', x: 1, z: 1, r: 0.5, hp: 60 }, r1: { kind: 'rock', x: 50, z: 0, r: 1, hp: 40 } };
const make = () => createWorldState( { layout: createLayout( env ), node: ( k ) => nodes[ k ] ?? null } );

test( 'build, refund, take down with what it held', () => {

	const ws = make();
	assert.ok( ws.act( 'A', { type: 'build', p: { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } }, 1 ) );
	assert.ok( ws.act( 'A', { type: 'build', p: { type: 'wall', x: 0, y: 10.3, z: 2, rot: 0 } }, 2 ) );
	assert.equal( ws.pieces.size, 2 );
	// a wall in the air: refused, paid back to who asked
	assert.equal( ws.act( 'B', { type: 'build', p: { type: 'wall', x: 20, y: 10.3, z: 2, rot: 0 } }, 3 ), false );
	assert.deepEqual( ws.events.at( - 1 ), { n: ws.events.at( - 1 ).n, at: 3, k: 'refund', to: 'B', items: { log: 3 } } );
	// junk: nothing
	assert.equal( ws.act( 'B', { type: 'build', p: { type: 'castle', x: 0, y: 0, z: 0, rot: 0 } }, 3 ), false );
	assert.equal( ws.act( 'B', { type: 'build', p: { type: 'wall', x: NaN, y: 0, z: 0, rot: 0 } }, 3 ), false );
	// the foundation taken down: the wall with it, both paid back
	const f = [ ...ws.pieces.values() ].find( ( p ) => p.type === 'foundation' );
	assert.ok( ws.act( 'A', { type: 'unbuild', id: f.id }, 4 ) );
	assert.equal( ws.pieces.size, 0 );
	const refund = ws.events.find( ( e ) => e.k === 'refund' && e.to === 'A' );
	assert.deepEqual( refund.items, { log: 7, stone: 2 } );
	assert.ok( ws.events.some( ( e ) => e.k === 'wreck' && e.at3.length === 2 ) );

} );

test( 'pieces break under attack, and what they held comes down', () => {

	const ws = make();
	ws.act( 'A', { type: 'build', p: { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } }, 1 );
	ws.act( 'A', { type: 'build', p: { type: 'wall', x: 0, y: 10.3, z: 2, rot: 0 } }, 1 );
	ws.act( 'A', { type: 'build', p: { type: 'wall', x: 0, y: 13.3, z: 2, rot: 0 } }, 1 );
	const low = [ ...ws.pieces.values() ].find( ( p ) => p.type === 'wall' && p.y < 11 );
	ws.hurtPiece( low.id, 200, 2 );
	assert.equal( ws.pieces.size, 3 );
	ws.hurtPiece( low.id, 60, 3 );
	assert.equal( ws.pieces.size, 1, 'the wall and the one on it gone' );

} );

test( 'trees cut by blows, grown back later, not into a building', () => {

	const ws = make();
	assert.equal( ws.act( 'A', { type: 'harvest', key: 'b1', dmg: 30, dir: [ 1, 0 ] }, 10 ), false );
	assert.equal( ws.act( 'A', { type: 'harvest', key: 'b1', dmg: 30, dir: [ 1, 0 ] }, 11 ), true );
	assert.equal( ws.cut.get( 'b1' ), 11 + REGROW.tree );
	assert.ok( ws.events.some( ( e ) => e.k === 'fell' && e.key === 'b1' ) );
	assert.equal( ws.act( 'A', { type: 'harvest', key: 'b1', dmg: 60 }, 12 ), false, 'already down' );
	assert.equal( ws.act( 'A', { type: 'harvest', key: 'nope', dmg: 60 }, 12 ), false );
	// (a felling blow — the Crescent Wave, the Fissure: a tree down at once, a rock broken)
	const ws2 = make();
	assert.equal( ws2.act( 'A', { type: 'harvest', key: 'b1', dmg: 1, fell: 1, dir: [ 1, 0 ] }, 5 ), true, 'felled at once' );
	assert.equal( ws2.act( 'A', { type: 'harvest', key: 'r1', dmg: 1, fell: 1 }, 5 ), true, 'a rock broken at once' );
	// a tree right by where we build: cut, then a foundation over its spot
	ws.act( 'A', { type: 'harvest', key: 'b2', dmg: 60 }, 12 );
	ws.act( 'A', { type: 'build', p: { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } }, 13 );
	const t = 12 + REGROW.tree + 30;
	ws.step( t - ( t % 30 ) + 30 );
	assert.equal( ws.cut.has( 'b1' ), false, 'b1 back' );
	assert.ok( ws.cut.has( 'b2' ), 'b2 waits: built over' );

} );

test( 'snapshots carry it to another player; saves keep it', () => {

	const A = make(), B = make();
	A.act( 'A', { type: 'build', p: { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0.25 } }, 1 );
	A.act( 'A', { type: 'harvest', key: 'r1', dmg: 60 }, 2 );
	B.apply( JSON.parse( JSON.stringify( A.pack( true, 2 ) ) ) );
	assert.equal( B.pieces.size, 1 );
	assert.equal( B.pieces.values().next().value.rot, 0.25 );
	assert.ok( B.cut.has( 'r1' ) );
	assert.equal( B.version, A.version );
	// nothing new: deltas carry only the events (then nothing at all)
	const quiet = A.pack( false, 2 + 4 * 60 );
	assert.ok( ! quiet || ! quiet.p );
	// a save, and a new world loaded from it (its tick from 0)
	const data = JSON.parse( JSON.stringify( A.save( 1000 ) ) );
	const C = make();
	C.load( data, 0 );
	assert.equal( C.pieces.size, 1 );
	assert.equal( C.cut.get( 'r1' ), 2 + REGROW.rock - 1000 );
	assert.ok( C.nextId > [ ...C.pieces.keys() ][ 0 ] );

} );

test( 'stone pieces: built of stone, made of stone after (the wood back), carried over snapshots; a !give', () => {

	const ws = make();
	ws.act( 'A', { type: 'build', p: { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0, mat: 'stone' } }, 1 );
	ws.act( 'A', { type: 'build', p: { type: 'wall', x: 0, y: 10.3, z: 2, rot: 0 } }, 1 );
	const [ f, w ] = [ ...ws.pieces.values() ];
	assert.equal( f.mat, 'stone' );
	assert.equal( f.hp, 800 );
	assert.equal( w.mat, undefined );
	w.hp = 125; // (half)
	assert.ok( ws.act( 'B', { type: 'restyle', id: w.id, mat: 'stone' }, 2 ) );
	const w2 = ws.pieces.get( w.id );
	assert.notEqual( w2, w ); // (a new object)
	assert.equal( w2.mat, 'stone' );
	assert.equal( w2.hp, 250 ); // (still half)
	assert.deepEqual( ws.events.at( - 1 ).items, { log: 3 } ); // (the old wood back to B)
	// the same again: nothing, B's stone back
	assert.equal( ws.act( 'B', { type: 'restyle', id: w.id, mat: 'stone' }, 3 ), false );
	assert.deepEqual( ws.events.at( - 1 ), { n: ws.events.at( - 1 ).n, at: 3, k: 'refund', to: 'B', items: { stone: 3 } } );
	// another player's copy
	const other = make();
	other.apply( ws.pack( true, 3 ) );
	assert.deepEqual( [ ...other.pieces.values() ].map( ( p ) => p.mat ), [ 'stone', 'stone' ] );
	// taken down: stone back
	ws.act( 'A', { type: 'unbuild', id: f.id }, 4 );
	assert.deepEqual( ws.events.at( - 2 ).items, { stone: 9 } );
	// a give: an event for that player; junk: none
	const n = ws.events.length;
	ws.act( 'A', { type: 'give', to: 'B', items: { log: 999 } }, 5 );
	assert.deepEqual( ws.events.at( - 1 ).items, { log: 999 } );
	ws.act( 'A', { type: 'give', to: 'B', items: { gold: 5, log: - 3 } }, 5 );
	assert.equal( ws.events.length, n + 1 );

} );

test( 'doors open and shut for everyone', () => {

	const ws = make();
	ws.act( 'A', { type: 'build', p: { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } }, 1 );
	ws.act( 'A', { type: 'build', p: { type: 'doorway', x: 0, y: 10.3, z: 2, rot: 0 } }, 1 );
	ws.act( 'A', { type: 'build', p: { type: 'door', x: 0, y: 10.3, z: 2, rot: 0 } }, 1 );
	const d = [ ...ws.pieces.values() ].find( ( p ) => p.type === 'door' );
	assert.ok( ws.act( 'B', { type: 'door', id: d.id, open: true }, 2 ) );
	assert.equal( ws.act( 'B', { type: 'door', id: d.id, open: true }, 2 ), false, 'already' );
	const other = make();
	other.apply( ws.pack( true, 2 ) );
	assert.equal( other.pieces.get( d.id ).open, true );
	assert.ok( ws.act( 'A', { type: 'door', id: d.id }, 3 ) );
	assert.equal( ws.pieces.get( d.id ).open, undefined );

} );

test( 'what stands from the seed: never sent as it was; what changed of it is; saved whole; a world without it stays without', () => {

	const L = createLayout( env );
	L.set( new Map() );
	let n = VILLAGE_ID;
	const H = buildHouse( L, planHouse( cellRandom( 3 ).at( 1, 1, 1 ) ), { x: 100, z: 100, rot: 0.4, rnd: cellRandom( 4 ).at( 1, 1, 1 ), id: () => n ++ } );
	const seeded = () => { const ws = make(); ws.setBase( H.pieces ); return ws; };
	const A = seeded(), B = seeded(), size = H.pieces.length, wire = ( ws ) => JSON.parse( JSON.stringify( ws.pack( true, 1 ) ) );
	assert.equal( wire( A ).p.length, 0 );
	A.act( 'me', { type: 'build', p: { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } }, 1 );
	assert.ok( [ ...A.pieces.keys() ].some( ( i ) => i < 10 ), 'players\' ids their own' );
	const door = H.pieces.find( ( p ) => p.type === 'door' ), wall = H.pieces.find( ( p ) => p.type === 'wall' || p.type === 'window' );
	A.act( 'me', { type: 'door', id: door.id }, 2 );
	A.hurtPiece( wall.id, 10, 3 );
	A.act( 'me', { type: 'unbuild', id: H.beds[ 0 ] }, 4 );
	const s = wire( A );
	assert.equal( s.p.length, 3 );
	assert.deepEqual( s.g, [ H.beds[ 0 ] ] );
	B.apply( s );
	const flatten = ( ws ) => [ ...ws.pieces.values() ].sort( ( a, b ) => a.id - b.id );
	assert.deepEqual( flatten( B ), flatten( A ) );
	assert.equal( B.pieces.size, size );
	assert.equal( B.pieces.get( door.id ).open, true );
	// the other one running the world now: still only what differs
	assert.equal( wire( B ).p.length, 3 );
	// saved and loaded: the same, and still only what differs is sent
	const C = seeded();
	C.load( JSON.parse( JSON.stringify( A.save( 5 ) ) ), 5 );
	assert.deepEqual( flatten( C ), flatten( A ) );
	assert.equal( wire( C ).p.length, 3 );
	assert.equal( C.nextId, A.nextId );
	// a world saved before: nothing of it, here or at a guest's
	const old = make(); old.act( 'me', { type: 'build', p: { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } }, 1 );
	const D = seeded(), E = seeded();
	D.load( JSON.parse( JSON.stringify( old.save( 5 ) ) ), 5 );
	assert.equal( D.pieces.size, 1 );
	E.apply( wire( D ), true );
	assert.equal( E.pieces.size, 1 );
	assert.equal( E.hasBase, false );

} );
