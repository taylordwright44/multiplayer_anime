// The building rules (src/game/building.js): snapping, what may go where, what holds what up, what falls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLayout, toWorld, toLocal, boxesOf, G, WALL_H, ROOF_RISE, FLAT_T, costOf, hpOf } from '../src/game/building.js';

const flat = ( obstacles = [] ) => ( { heightAt: () => 10, sea: 0, spawn: { x: - 500, z: - 500 }, obstaclesNear: () => obstacles } );
let nextId = 1;
const build = ( L, p ) => { const c = L.check( p ); assert.ok( c.ok, `${ p.type } at ${ p.x.toFixed( 2 ) },${ p.y.toFixed( 2 ) },${ p.z.toFixed( 2 ) }: ${ c.why }` ); const m = new Map( L.pieces ); const q = { ...p, id: nextId ++ }; m.set( q.id, q ); L.set( m ); return q; };
const aimAt = ( x, y, z, hit = null, yaw = 0, turn = 0 ) => ( { x, y, z, hit, yaw, turn } );

test( 'the frame turns both ways', () => {

	for ( const rot of [ 0, 0.3, 1.7, - 2.4 ] ) {

		const [ dx, dz ] = toWorld( rot, 1.5, - 0.7 ), [ lx, lz ] = toLocal( rot, dx, dz );
		assert.ok( Math.abs( lx - 1.5 ) < 1e-9 && Math.abs( lz + 0.7 ) < 1e-9 );

	}
	// (three's rotation.y: local x to (cos, 0, −sin))
	const [ x, z ] = toWorld( 0.5, 1, 0 );
	assert.ok( Math.abs( x - Math.cos( 0.5 ) ) < 1e-9 && Math.abs( z + Math.sin( 0.5 ) ) < 1e-9 );

} );

test( 'a foundation on its own, then one snapped beside it; not on a tree; not overlapping', () => {

	const L = createLayout( flat( [ [ 30, 30, 0.5 ] ] ) );
	L.set( new Map() );
	const f = L.snap( 'foundation', aimAt( 0, 10, 0, null, 0.3 ) );
	assert.ok( Math.abs( f.y - 10.3 ) < 1e-9 && Math.abs( f.rot - 0.3 ) < 1e-9 );
	const a = build( L, f );
	const n = L.snap( 'foundation', aimAt( a.x + 3.5 * Math.cos( 0.3 ), 10.3, a.z - 3.5 * Math.sin( 0.3 ), a ) );
	assert.ok( Math.abs( Math.hypot( n.x - a.x, n.z - a.z ) - G ) < 1e-6 && n.rot === a.rot && n.y === a.y, 'snapped beside' );
	build( L, n );
	assert.equal( L.check( { type: 'foundation', x: a.x + 1, y: a.y, z: a.z, rot: 0 } ).ok, false, 'overlap refused' );
	assert.equal( L.check( { type: 'foundation', x: 30.5, y: 10.3, z: 29, rot: 0 } ).why, 'Something is in the way' );
	assert.equal( L.check( { type: 'foundation', x: - 498, y: 10.3, z: - 500, rot: 0 } ).why, 'Too close to the camp' );

} );

test( 'a foundation needs the ground under it (not a cliff drop)', () => {

	const env = { ...flat(), heightAt: ( x ) => ( x > 0 ? 10 : 4 ) };
	const L = createLayout( env );
	L.set( new Map() );
	const f = L.snap( 'foundation', aimAt( 0, 10, 0 ) );
	assert.equal( L.check( f ).ok, false );

} );

test( 'walls on the edges, a doorway, a floor on the walls, a roof; what falls when a wall goes', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	const f = build( L, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } );
	// a wall where I look at the foundation's edge (+z side)
	const w1 = build( L, L.snap( 'wall', aimAt( 0, 10.3, 1.8, f ) ) );
	assert.ok( Math.abs( w1.z - 2 ) < 1e-9 && Math.abs( w1.x ) < 1e-9 && Math.abs( w1.y - 10.3 ) < 1e-9 );
	// the same edge again: not offered (taken); the next nearest edge instead
	const again = L.snap( 'wall', aimAt( 0, 10.3, 1.8, f ) );
	assert.ok( ! ( Math.abs( again.z - 2 ) < 0.1 && Math.abs( again.x ) < 0.1 && Math.abs( again.y - w1.y ) < 0.1 ), 'not the taken slot' );
	const w2 = build( L, L.snap( 'doorway', aimAt( 1.8, 10.3, 0, f ) ) );
	assert.ok( Math.abs( w2.x - 2 ) < 1e-9 );
	// a wall on a wall
	const w3 = build( L, L.snap( 'wall', aimAt( 0, 13.2, 2.1, w1 ) ) );
	assert.ok( Math.abs( w3.y - 10.3 - WALL_H ) < 1e-9, 'stacked: ' + w3.y );
	// a floor on top of the walls; then one cell out (cantilever), not two
	const fl = build( L, L.snap( 'floor', aimAt( 0, 13.3, 0 ) ) );
	assert.ok( Math.abs( fl.y - 13.3 ) < 1e-9 && Math.hypot( fl.x, fl.z ) < 1e-9, `floor at ${ fl.x },${ fl.z }` );
	const out1 = build( L, L.snap( 'floor', aimAt( - 4, 13.3, 0 ) ) );
	const out2 = { ...out1, id: undefined, x: out1.x - 4 };
	assert.equal( L.check( out2 ).why, 'Needs a wall under it' );
	// no stairs under the floor
	assert.equal( L.check( L.snap( 'stairs', aimAt( 0.5, 10.3, 0.5, f, Math.PI ) ) ).why, 'A floor is in the way' );
	// the first wall goes: only it — the floor still rests on the doorway, and the wall that stood on it now stands
	// on the floor's edge
	assert.deepEqual( L.fallsWithout( w1.id ), [ w1.id ] );
	// the doorway goes as well: the floor, the one beside it and that wall fall
	const m = new Map( L.pieces ); m.delete( w1.id ); L.set( m );
	assert.deepEqual( L.fallsWithout( w2.id ).sort(), [ w2.id, fl.id, out1.id, w3.id ].sort() );
	// the foundation goes: everything
	assert.equal( L.fallsWithout( f.id ).length, L.pieces.size );

} );

test( 'roofs rise from a wall, up to two cells out', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	for ( const z of [ 0, 4, 8, 12 ] ) build( L, { type: 'foundation', x: 0, y: 10.3, z, rot: 0 } );
	const w = build( L, { type: 'wall', x: 0, y: 10.3, z: - 2, rot: 0 } );
	const r1 = build( L, L.snap( 'roof', aimAt( 0, 13.3, 0 ) ) );
	assert.ok( Math.abs( r1.y - 13.3 ) < 1e-9 && Math.abs( r1.z ) < 1e-9, `roof at ${ r1.z }` );
	void w;
	const r2 = build( L, { ...r1, z: r1.z + G * Math.cos( r1.rot ), x: r1.x + G * Math.sin( r1.rot ), y: r1.y + ROOF_RISE } );
	const r3 = { ...r2, z: r2.z + G * Math.cos( r2.rot ), x: r2.x + G * Math.sin( r2.rot ), y: r2.y + ROOF_RISE };
	assert.ok( L.check( r3 ).ok, 'two out' );
	build( L, r3 );
	const r4 = { ...r3, z: r3.z + G * Math.cos( r3.rot ), x: r3.x + G * Math.sin( r3.rot ), y: r3.y + ROOF_RISE };
	assert.equal( L.check( r4 ).ok, false, 'three out: no' );

} );

test( 'surfaces to stand on, and the creatures\' ground: foundations walkable, walls not, doorways open', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	build( L, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } );
	build( L, { type: 'doorway', x: 0, y: 10.3, z: 2, rot: 0 } );
	build( L, { type: 'wall', x: 2, y: 10.3, z: 0, rot: Math.PI / 2 } );
	assert.equal( L.navAt( 0, 2.0, 10 ).blocked, false, 'the doorway\'s opening' );
	build( L, { type: 'stairs', x: 0, y: 10.3, z: 0, rot: 0 } );
	assert.equal( L.surfaceAt( 1.5, - 1.5, 10 ), 10.3 );
	assert.ok( Math.abs( L.surfaceAt( 0, 0, 12 ) - 11.8 ) < 1e-9, 'half way up the stairs' );
	assert.equal( L.surfaceAt( 1.5, - 1.5, 5 ), - Infinity, 'too far above her' );
	assert.equal( L.surfaceAt( 9, 9, 10 ), - Infinity );
	assert.deepEqual( ( ( { h, blocked } ) => ( { h, blocked } ) )( L.navAt( - 1.6, - 1.6, 10 ) ), { h: 10.3, blocked: false } );
	assert.equal( L.navAt( 1.95, - 1, 10 ).blocked, true, 'the wall' );
	assert.equal( L.navAt( 1.4, 2.0, 10 ).blocked, true, 'the doorway\'s post' );
	assert.equal( L.navAt( 0, 0, 10 ).blocked, true, 'the stairs' );
	assert.equal( L.navAt( 9, 9, 10 ), null );

} );

test( 'raycast finds the nearest piece', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	const f = build( L, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0.4 } );
	const w = build( L, L.snap( 'wall', aimAt( 0, 10.3, 2, f ) ) );
	const hit = L.raycast( [ 0, 11.5, 8 ], [ 0, 0, - 1 ], 20 );
	assert.equal( hit.piece, w );
	const down = L.raycast( [ - 1, 15, - 1 ], [ 0, - 1, 0 ], 20 );
	assert.equal( down.piece, f );
	assert.ok( Math.abs( down.t - 4.7 ) < 1e-6 );
	assert.ok( boxesOf( w ).length === 1 );

} );

test( 'creatures: a wall on a cell line still stops them; a doorway lets them in', async () => {

	const { createPathfinder } = await import( '../src/sim/pathfind.js' );
	for ( const door of [ false, true ] ) {

		const L = createLayout( flat() );
		// a foundation whose edges lie on the 1 m grid's lines (x 20…24, z 0…4)
		const f = build( L, { type: 'foundation', x: 22, y: 10.3, z: 2, rot: 0 } );
		for ( const [ dx, dz ] of [ [ 0, - 2 ], [ - 2, 0 ], [ 0, 2 ], [ 2, 0 ] ] ) {

			const p = L.snap( door && dx === 2 ? 'doorway' : 'wall', aimAt( f.x + dx * 0.95, f.y, f.z + dz * 0.95, f, Math.atan2( dx, dz ) ) );
			assert.ok( p, 'snapped' );
			build( L, p );

		}
		const pf = createPathfinder( { heightAt: () => 10, nav: ( x, z, h ) => L.navAt( x, z, h ), cross: ( ...a ) => L.crosses( ...a ) } );
		// (straight through the east wall's middle, from outside to the room)
		assert.equal( pf.step( 24.3, 2.5, 23.7, 2.5 ), door, door ? 'through the doorway' : 'not through the wall' );
		assert.equal( pf.step( 20.3, 1.5, 19.7, 1.5 ), false, 'the west wall' );
		const path = pf.find( 28.5, 2.5, 22.5, 2.5, 4000 );
		const inside = path && path.reached !== false && Math.hypot( path.at( - 2 ) - 22.5, path.at( - 1 ) - 2.5 ) < 0.6;
		assert.equal( !! inside, door, door ? 'a way in by the door' : 'no way in' );

	}

} );

test( 'creatures: walled out on flat ground or a slope, they never get in, and they attack the walls', async () => {

	const { createPathfinder } = await import( '../src/sim/pathfind.js' );
	const { createNpcs } = await import( '../src/sim/npcs.js' );
	for ( const heightAt of [ () => 10, ( x, z ) => 10 + 0.3 * ( x - 20 ) + 0.1 * z ] ) {

		const L = createLayout( { ...flat(), heightAt } );
		const f = build( L, L.snap( 'foundation', aimAt( 20.3, heightAt( 20.3, 0.4 ), 0.4 ) ) );
		for ( const [ dx, dz ] of [ [ 0, - 2 ], [ - 2, 0 ], [ 0, 2 ], [ 2, 0 ] ] ) build( L, L.snap( 'wall', aimAt( f.x + dx * 0.95, f.y, f.z + dz * 0.95, f, Math.atan2( dx, dz ) ) ) );
		const pf = createPathfinder( { heightAt, nav: ( x, z, h ) => L.navAt( x, z, h ), cross: ( ...a ) => L.crosses( ...a ) } );
		let hits = 0;
		const pieces = { near: ( x, z, r ) => L.near( x, z, r + 2 ).find( ( p ) => p.type !== 'foundation' && L.distTo( p, x, z ) < r ) ?? null, hurt: () => hits ++, base: () => false };
		let seed = 3;
		const npcs = createNpcs( { heightAt, pathfinder: pf, pieces, spawn: { x: 1e4, z: 1e4 }, rand: () => ( ( seed = seed * 16807 % 2147483647 ) / 2147483647 ) } );
		const players = new Map( [ [ 'p', { x: f.x, y: f.y, z: f.z } ] ] );
		for ( let a = 0; a < 6.28; a += 0.8 ) {

			for ( const k of [ ...npcs.list.keys() ] ) npcs.list.delete( k );
			if ( npcs.spawnAt( f.x + Math.cos( a ) * 7, f.z + Math.sin( a ) * 7 ) === null ) continue;
			const h0 = hits;
			for ( let i = 0; i < 60 * 12; i ++ ) {

				npcs.step( 1 / 60, players );
				for ( const s of npcs.list.values() ) assert.ok( L.distTo( f, s.x, s.z ) > 0, `got in from ${ a.toFixed( 1 ) }` );

			}
			assert.ok( hits > h0, `attacked a wall, from ${ a.toFixed( 1 ) }` );

		}

	}

} );

test( 'a roof only over a cell, resting on its low edge or a side — never hanging out over nothing', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	build( L, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } );
	build( L, { type: 'wall', x: 0, y: 10.3, z: - 2, rot: 0 } );
	// (outside the wall: no cell under it — not offered, and not allowed)
	assert.equal( L.check( { type: 'roof', x: 0, y: 13.3, z: - 4, rot: Math.PI } ).ok, false );
	const s = L.snap( 'roof', aimAt( 0, 13.3, - 4.5 ) );
	assert.ok( ! s || s.z > - 1, 'not offered outside' );
	// (its high edge on the wall, the low edge floating in the room: no)
	assert.equal( L.check( { type: 'roof', x: 0, y: 13.3, z: 0, rot: Math.PI } ).ok, false );
	assert.ok( L.check( { type: 'roof', x: 0, y: 13.3, z: 0, rot: 0 } ).ok );
	// (on a side wall: yes)
	const L2 = createLayout( flat() );
	L2.set( new Map() );
	build( L2, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } );
	build( L2, { type: 'wall', x: 2, y: 10.3, z: 0, rot: Math.PI / 2 } );
	assert.ok( L2.check( { type: 'roof', x: 0, y: 13.3, z: 0, rot: 0 } ).ok );

} );

test( 'windows stand as walls; a gable on a wall under a roof\'s side rises with it', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	build( L, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } );
	build( L, { type: 'wall', x: 0, y: 10.3, z: - 2, rot: 0 } );
	const win = build( L, L.snap( 'window', aimAt( 2, 11.5, 0 ) ) );
	assert.ok( Math.abs( win.x - 2 ) < 1e-9 && Math.abs( win.y - 10.3 ) < 1e-9 );
	assert.equal( boxesOf( win ).length, 4 );
	// (a window's opening: nothing solid in it)
	const inBox = ( b, x, y, z ) => { const [ lx, lz ] = toLocal( b.rot, x - b.c[ 0 ], z - b.c[ 2 ] ); return Math.abs( lx ) <= b.h[ 0 ] && Math.abs( y - b.c[ 1 ] ) <= b.h[ 1 ] && Math.abs( lz ) <= b.h[ 2 ]; };
	assert.ok( ! boxesOf( win ).some( ( b ) => inBox( b, 2, 11.9, 0 ) ) );
	assert.ok( boxesOf( win ).some( ( b ) => inBox( b, 2, 10.6, 0 ) ) );
	const roof = build( L, { type: 'roof', x: 0, y: 13.3, z: 0, rot: 0 } ); // (rising to +z)
	// a gable on the window's top: rising toward +z, as the roof (whatever R says)
	for ( const turn of [ 0, 1 ] ) {

		const g = L.snap( 'gable', aimAt( 2, 14, 0, null, 0, turn ) );
		assert.ok( g && Math.abs( g.y - 13.3 ) < 1e-9 && Math.abs( g.x - 2 ) < 1e-9 );
		const [ ux, uz ] = toWorld( g.rot, 1, 0 );
		assert.ok( uz > 0.99 && Math.abs( ux ) < 1e-6, 'rises as the roof' );

	}
	const g = build( L, L.snap( 'gable', aimAt( 2, 14, 0 ) ) );
	// (its top under the roof's: the high end ROOF_RISE up)
	assert.ok( Math.abs( L.surfaceAt( 2, 1.9, 20 ) - ( 13.3 + ROOF_RISE * 3.9 / 4 ) ) < 0.2 );
	// nothing more on that wall's top; a gable needs a wall under it
	assert.equal( L.snap( 'wall', aimAt( 2, 14, 0 ) )?.y === 13.3 && L.check( { type: 'wall', x: 2, y: 13.3, z: 0, rot: Math.PI / 2 } ).ok, false );
	assert.equal( L.check( { type: 'gable', x: - 2, y: 13.3, z: 0, rot: Math.PI / 2 } ).ok, false );
	// taking the window down takes the gable with it
	assert.deepEqual( new Set( L.fallsWithout( win.id ) ), new Set( [ win.id, g.id ] ) );
	void roof;

} );

test( 'climbing: a roof over her head is no wall at the doorway; climbing up to it, it is there', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	build( L, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } );
	build( L, { type: 'wall', x: 0, y: 10.3, z: - 2, rot: 0 } );
	build( L, { type: 'doorway', x: 0, y: 10.3, z: 2, rot: 0 } );
	build( L, { type: 'roof', x: 0, y: 13.3, z: 0, rot: 0 } );
	// standing in the doorway, on the foundation: only the foundation's top (and the posts, off to the sides)
	assert.ok( Math.abs( L.climbAt( 0, 1.9, 10.3 ) - 10.3 ) < 1e-9 );
	assert.ok( L.climbAt( 0, 2.3, 10.3 ) < 10.3 + 1e-9 );
	// up the back wall (under the roof's low edge), near its top: the roof's there
	assert.ok( L.climbAt( 0, - 2.2, 12.8 ) > 13.3 );
	assert.ok( L.climbAt( 0, - 2.2, 10.3 ) < 13.3 + 1e-9 ); // (from the ground: the wall's top only)
	// with no height given: everything (as before)
	assert.ok( L.climbAt( 0, 1.9 ) > 13.3 );

} );

test( 'materials: stone costs stone, and is twice as strong', () => {

	assert.deepEqual( costOf( 'wall', 'stone' ), { stone: 3 } );
	assert.deepEqual( costOf( 'foundation', 'stone' ), { stone: 6 } );
	assert.deepEqual( costOf( 'foundation' ), { log: 4, stone: 2 } );
	assert.equal( hpOf( 'wall', 'stone' ), 2 * hpOf( 'wall' ) );

} );

test( 'a roof rises a storey: from a wall up to the next storey\'s top, leaning on it; walls and gables fill its side', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	assert.equal( ROOF_RISE, WALL_H );
	// two cells; a storey over the back one; a roof over the front one leaning on that storey's front wall
	build( L, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } );
	build( L, { type: 'foundation', x: 0, y: 10.3, z: 4, rot: 0 } );
	build( L, { type: 'wall', x: 0, y: 10.3, z: - 2, rot: 0 } );
	build( L, { type: 'wall', x: 0, y: 10.3, z: 2, rot: 0 } );
	build( L, { type: 'floor', x: 0, y: 13.3, z: 0, rot: 0 } );
	build( L, { type: 'wall', x: 0, y: 13.3, z: 2, rot: 0 } ); // (the upper storey's front)
	// R: leaning on it — in the front cell, its high edge at that wall's top
	const r = L.snap( 'roof', aimAt( 0, 14.8, 4, null, 0, 1 ) );
	assert.ok( r && Math.abs( r.z - 4 ) < 1e-9 && Math.abs( r.y - 13.3 ) < 1e-9, JSON.stringify( r ) );
	const [ ux, uz ] = toWorld( r.rot, 0, 1 );
	assert.ok( uz < - 0.99 && Math.abs( ux ) < 1e-6, 'rising toward the wall' );
	build( L, r );
	// (its top at the high edge: the wall's top)
	assert.ok( Math.abs( L.surfaceAt( 0, 2.15, 30 ) - 16.3 ) < 0.25 );
	// a side wall of the back cell, up two storeys; on the front cell's side: a wall, then a gable rising toward the back
	build( L, { type: 'wall', x: 2, y: 10.3, z: 4, rot: Math.PI / 2 } );
	const g = build( L, L.snap( 'gable', aimAt( 2, 14.5, 4 ) ) );
	assert.ok( Math.abs( g.y - 13.3 ) < 1e-9 );
	const [ gx, gz ] = toWorld( g.rot, 1, 0 );
	assert.ok( gz < - 0.99 && Math.abs( gx ) < 1e-6, 'rising as the roof' );

} );

test( 'a flat roof: on walls as a floor, a surface FLAT_T over their tops, one cell out at most; no floor in its place', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	build( L, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } );
	build( L, { type: 'wall', x: 0, y: 10.3, z: - 2, rot: 0 } );
	const f = build( L, L.snap( 'flatroof', aimAt( 0, 13.3, 0 ) ) );
	assert.ok( Math.abs( f.y - 13.3 ) < 1e-9 && Math.abs( f.z ) < 1e-9 );
	assert.ok( Math.abs( L.surfaceAt( 0, 0, 13.4 ) - ( 13.3 + FLAT_T ) ) < 1e-9 );
	const f2 = build( L, L.snap( 'flatroof', aimAt( 0, 13.3, 4.5 ) ) );
	assert.ok( Math.abs( f2.z - 4 ) < 1e-9 );
	assert.equal( L.check( { ...f2, z: 8 } ).ok, false, 'two out: no' );
	assert.equal( L.check( { type: 'floor', x: 0, y: 13.3, z: 0, rot: 0 } ).ok, false );
	// nothing stands on it
	assert.equal( L.check( { type: 'wall', x: 0, y: 13.3 + FLAT_T, z: 2, rot: 0 } ).ok, false );

} );

test( 'a door hangs in a doorway; shut, it closes the opening to the creatures; open, it swings aside', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	build( L, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } );
	build( L, { type: 'foundation', x: 0, y: 10.3, z: 4, rot: 0 } );
	const dw = build( L, { type: 'doorway', x: 0, y: 10.3, z: 2, rot: 0 } );
	assert.equal( L.crosses( 0, 1, 0, 3, 10.3 ), false, 'the opening' );
	assert.equal( L.check( { type: 'door', x: 5, y: 10.3, z: 2, rot: 0 } ).ok, false, 'not without a doorway' );
	const d = build( L, L.snap( 'door', aimAt( 0, 11.3, 2.2 ) ) );
	assert.ok( Math.abs( d.z - 2 ) < 1e-9 );
	assert.equal( L.snap( 'door', aimAt( 0, 11.3, 2.2 ) ), null, 'one a doorway' );
	assert.equal( L.crosses( 0, 1, 0, 3, 10.3 ), true, 'shut' );
	const m = new Map( L.pieces ); m.set( d.id, { ...d, open: true } ); L.set( m );
	assert.equal( L.crosses( 0.2, 1, 0.2, 3, 10.3 ), false, 'open' );
	assert.deepEqual( new Set( L.fallsWithout( dw.id ) ), new Set( [ dw.id, d.id ] ) );

} );

test( 'furniture: put down where looked at, on the ground or a floor (square to it); not in a wall or another; comes down with its floor', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	// on the ground
	const t = L.snap( 'table', aimAt( 20, 10, 20, null, 0.3 ) );
	assert.ok( Math.abs( t.y - 10 ) < 1e-9 && Math.abs( t.rot - 0.3 ) < 1e-9 );
	build( L, t );
	assert.equal( L.check( { ...t, x: 20.5 } ).ok, false, 'not into another' );
	// on a foundation: its top, turned square to it
	const f = build( L, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } );
	const b = L.snap( 'bed', aimAt( 0.3, 10.3, 0.2, f, 0.3 ) );
	assert.ok( Math.abs( b.y - 10.3 ) < 1e-9 && Math.abs( b.rot ) < 1e-9 );
	const bed = build( L, b );
	build( L, { type: 'wall', x: 0, y: 10.3, z: - 2, rot: 0 } );
	assert.equal( L.check( { type: 'shelf', x: 0, y: 10.3, z: - 1.95, rot: 0 } ).ok, false, 'not in the wall' );
	assert.ok( L.check( { type: 'shelf', x: 1.2, y: 10.3, z: - 1.6, rot: 0 } ).ok, 'against it' );
	assert.equal( L.check( { type: 'chair', x: 0, y: 11.5, z: 0, rot: 0 } ).ok, false, 'not in the air' );
	assert.ok( L.fallsWithout( f.id ).includes( bed.id ) );
	assert.deepEqual( costOf( 'table', 'stone' ), { log: 4 }, 'no stone furniture' );

} );

test( 'decorations: hung on a wall\'s face, not over its window; rugs under tables; fences end to end; creatures go round', () => {

	const L = createLayout( flat() );
	L.set( new Map() );
	const f = build( L, { type: 'foundation', x: 0, y: 10.3, z: 0, rot: 0 } );
	const w = build( L, { type: 'wall', x: 0, y: 10.3, z: - 2, rot: 0 } ), win = build( L, { type: 'window', x: 2, y: 10.3, z: 0, rot: Math.PI / 2 } );
	// a painting where I look, on the side I see (inside: z > −2)
	const pic = L.snap( 'painting', aimAt( 0.4, 12, - 1.9, w ) );
	assert.ok( Math.abs( pic.z + 1.9 ) < 1e-6 && Math.abs( pic.rot ) < 1e-6, 'inside' );
	const P = build( L, pic ), out = L.snap( 'painting', aimAt( 0.4, 12, - 2.1, w ) );
	assert.ok( Math.abs( out.z + 2.1 ) < 1e-6 && Math.abs( Math.abs( out.rot ) - Math.PI ) < 1e-6, 'outside' );
	build( L, out );
	assert.equal( L.check( { ...pic, x: pic.x + 0.3 } ).ok, false, 'not over another' );
	assert.equal( L.check( L.snap( 'painting', aimAt( 1.9, 11.9, 0, win ) ) ).ok, false, 'not across the window' );
	assert.equal( L.check( { type: 'painting', x: 0, y: 11.5, z: 0.5, rot: 0 } ).ok, false, 'not in the air' );
	assert.equal( L.snap( 'painting', aimAt( 20, 10, 20 ) ), null );
	// a table, a rug under it; a second rug no
	build( L, { type: 'table', x: - 0.5, y: 10.3, z: 0.4, rot: 0 } );
	build( L, { type: 'rug', x: - 0.5, y: 10.3, z: 0.4, rot: 0 } );
	assert.equal( L.check( { type: 'rug', x: 0, y: 10.3, z: 0.4, rot: 0 } ).ok, false );
	build( L, { type: 'chair', x: - 0.5, y: 10.3, z: 1.4, rot: 0 } ); // (on the rug)
	assert.ok( L.fallsWithout( w.id ).includes( P.id ), 'down with its wall' );
	assert.ok( L.fallsWithout( f.id ).length === L.pieces.size );
	// fences: the next one from the last one's end, on in line, then round a corner
	const a = build( L, { type: 'fence', x: 20, y: 10, z: 20, rot: 0 } ), b = build( L, L.snap( 'fence', aimAt( 21.9, 10, 20, a ) ) );
	assert.ok( Math.abs( b.x - 22 ) < 1e-6 && Math.abs( b.z - 20 ) < 1e-6 );
	const c = build( L, L.snap( 'fence', aimAt( 23, 10, 21, null ) ) );
	assert.ok( Math.abs( c.x - 23 ) < 1e-6 && Math.abs( c.z - 21 ) < 1e-6, `${ c.x } ${ c.z }` );
	assert.equal( L.check( { ...a, x: 20.4 } ).ok, false, 'not one over another' );
	assert.ok( L.crosses( 20, 19, 20, 21, 10 ) && L.navAt( 20, 20, 10 ).blocked );
	assert.equal( L.crosses( 26, 19, 26, 21, 10 ), false );

} );

test( 'a foundation\'s stone base reaches the ground on a slope', () => {

	const heightAt = ( x ) => 10 + x * 0.6, L = createLayout( { ...flat(), heightAt } );
	L.set( new Map() );
	const f = L.snap( 'foundation', aimAt( 0, 10, 0 ) );
	assert.ok( L.check( f ).ok && f.b < heightAt( - 1.95 ), `${ f.b }` );

} );
