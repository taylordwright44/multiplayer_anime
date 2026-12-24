// The people of the villages (houses.js): who lives there, and where each one is at any hour — worked out from the
// seed and the shared clock alone, so every machine has the same people in the same places and nothing is sent. No
// drawing (villager-view.js), no talk (talk.js).
//
//   const folk = createFolk( village, { seed, max } )
//   folk.people           [ { id, name, role, age ( 'child' | 'adult' | 'elder' ), look, home, bed, shop } ]
//   folk.at( i, T )       person i at time T (hours since the world began: day · 24 + hour):
//                         { x, z, yaw, act: 'walk' | 'stand' | 'sit' | 'work' | 'home', at (the kind of place), face }
//                         ('home': indoors, not to be seen)
//   folk.places           where they go: { kind, x, z, yaw, act, … }
//
// A day: up between 6 and 8, about the yard, to work (a stall, the woodpile, the nets, the pens …), to the square at
// noon, back to work or for a stroll, the square again at dusk, home by 21. A stop's hour is when they set out for it;
// where they are on the way is how long ago that was, at a walk. The ways are the village's own: from a door down its
// path to the street, along the streets, round the well — or straight across where nothing stands between.

import { PIECES, isFurniture, toWorld } from './building.js';
import { cellRandom } from '../engine/scatter.js';

export const WALK = 1.35; // m/s (at the clock's normal pace: a game hour a minute)
const HOUR = 60; // s of a game hour at that pace
const CLEAR = 0.32; // m: a person's half width, and a little
const WELL_R = 2.1; // m: the way round the well

const pick = ( rnd, list ) => list[ Math.floor( rnd() * list.length ) % list.length ];
const segDist = ( px, pz, ax, az, bx, bz ) => { const dx = bx - ax, dz = bz - az, t = Math.max( 0, Math.min( 1, ( ( px - ax ) * dx + ( pz - az ) * dz ) / ( dx * dx + dz * dz || 1 ) ) ); return Math.hypot( px - ax - dx * t, pz - az - dz * t ); };

const NAMES = [ 'Ada', 'Alma', 'Anselm', 'Aster', 'Bastian', 'Bea', 'Bram', 'Briar', 'Cato', 'Celia', 'Clem', 'Cora', 'Dara', 'Dov', 'Edda', 'Elio', 'Emre', 'Esme', 'Farah', 'Finn', 'Flora', 'Gil', 'Greta', 'Hale', 'Hugo', 'Ida', 'Ines', 'Iris', 'Ivo', 'Jonas', 'June', 'Kaia', 'Kit', 'Lena', 'Levi', 'Lio', 'Lotta', 'Mabel', 'Marek', 'Mina', 'Nell', 'Niko', 'Noor', 'Odile', 'Olin', 'Orla', 'Otto', 'Pax', 'Perrin', 'Petra', 'Quill', 'Rafi', 'Rhea', 'Robin', 'Rosa', 'Rune', 'Sable', 'Sami', 'Selma', 'Silas', 'Suri', 'Tamsin', 'Teo', 'Thea', 'Tove', 'Umi', 'Vera', 'Wilf', 'Yara', 'Zeno' ];
// what they do, by the land, and what they wear: the clothes' colours, the hats
const LANDS = {
	meadow: { roles: [ 'farmer', 'carpenter', 'baker', 'weaver', 'shepherd', 'gardener' ], top: [ 0x5f7f4a, 0xa8553f, 0x4e6b8c, 0xc79a4b, 0x7a5a86, 0xe0d5b8 ], low: [ 0x5a4634, 0x6d5a45, 0x3f4a52, 0x7a6a50 ], hats: [ 'straw', 'straw', 'scarf', null, null, null ] },
	desert: { roles: [ 'potter', 'weaver', 'water-carrier', 'stonecutter', 'spice grower' ], top: [ 0xe8dcc0, 0xd9a648, 0xb9573a, 0x3f8c8a, 0xf0e6d2, 0x9a4a5c ], low: [ 0xcdb892, 0xe3d3b0, 0x8a6a48 ], hats: [ 'turban', 'turban', 'scarf', 'scarf', null ], long: 0.7 },
	snow: { roles: [ 'trapper', 'woodcutter', 'ice carver', 'furrier', 'sled maker' ], top: [ 0x8c3b36, 0x35506e, 0x4c6b52, 0x7b5a3c, 0x5e4a72 ], low: [ 0x3d3a40, 0x4d4138, 0x2f3b48 ], hats: [ 'fur', 'fur', 'fur', 'fur', null ], scarf: 0.8 },
	beach: { roles: [ 'fisher', 'boatwright', 'net mender', 'diver', 'crabber' ], top: [ 0xf2efe6, 0x4b9ab5, 0xe8836a, 0x3f6f9a, 0xf0c75e ], low: [ 0x3e5a78, 0xb9a27c, 0x5d6f7a ], hats: [ 'straw', 'straw', 'scarf', null, null ] }
};
LANDS.peak = LANDS.snow;
const SKIN = [ 0xf6d3b8, 0xeec09c, 0xd9a077, 0xb87a52, 0x8f5a3a, 0x6b4129 ], HAIR = [ 0x2b2024, 0x4a2f22, 0x7a4a2a, 0xb5763a, 0xe0bb6a, 0x8f3b22, 0x3a3f52 ], GREY = [ 0xd8d6d2, 0xb9b8ba ];
// what there is to do by what stands about: how far off (m from its middle, along its local x or z), doing what
const WORK = {
	woodpile: { off: [ [ 0, 0.85 ], [ 0, - 0.85 ] ], act: 'work' }, hay: { off: [ [ 0, 0.95 ], [ 0, - 0.95 ], [ 1.2, 0 ] ], act: 'work' },
	claypots: { off: [ [ 0, 0.85 ], [ 0, - 0.85 ] ], act: 'work' }, cactuspot: { off: [ [ 0, 0.75 ] ], act: 'stand' }, awning: { off: [ [ 0, 0.2 ] ], act: 'stand' },
	snowman: { off: [ [ 0, 1.05 ], [ 1.05, 0 ] ], act: 'stand', kids: true }, sled: { off: [ [ 0.8, 0 ] ], act: 'work' }, firepit: { off: [ [ 0, 1.35 ], [ 1.35, 0 ], [ - 1.35, 0 ] ], act: 'stand' },
	fishrack: { off: [ [ 0, 0.75 ], [ 0, - 0.75 ] ], act: 'work' }, rodrack: { off: [ [ 0, 0.8 ] ], act: 'work' }, crabpot: { off: [ [ 0, 0.85 ] ], act: 'work' }, rowboat: { off: [ [ 1.15, 0 ], [ - 1.15, 0 ] ], act: 'work' }
};

export function createFolk( V, { seed = 1, max = 22 } = {} ) {

	const R = cellRandom( seed ), slope = V.layout === 'slope', stream = ( a, b ) => cellRandom( Math.floor( R.at( a, Math.round( V.x ), Math.round( V.z ) )() * 0x7fffffff ) ).at( b, 0, 0 );

	// ---- what stands in the way: the houses' cells, and what's on the ground outside them
	const houses = new Map( V.houses.flatMap( ( h ) => h.pieces.map( ( p ) => [ p, h ] ) ) ), things = [], stands = [];
	for ( const p of V.pieces ) {

		const F = isFurniture( p.type ) && PIECES[ p.type ];
		if ( ! F || F.wall || F.soft && p.type !== 'awning' ) continue;
		// (a balcony's rails, a roof's: over their heads)
		if ( houses.has( p ) && p.y > houses.get( p ).pieces[ 0 ].y + 1.5 ) continue;
		// (the houses' own only by the foot of their walls outside: those are in stands too, for the wood by a wall)
		const inside = houses.has( p ) && V.houses.some( ( h ) => h.cells.some( ( [ x, z ] ) => { const c = Math.cos( h.rot ), s = Math.sin( h.rot ), dx = p.x - x, dz = p.z - z; return Math.abs( dx * c - dz * s ) < 2 && Math.abs( dx * s + dz * c ) < 2; } ) );
		if ( inside ) continue;
		if ( ! F.soft ) things.push( { p, x: p.x, z: p.z, c: Math.cos( p.rot ), s: Math.sin( p.rot ), cx: F.box[ 0 ], cz: F.box[ 2 ], hx: F.box[ 3 ], hz: F.box[ 5 ], R: Math.hypot( F.box[ 0 ], F.box[ 2 ] ) + Math.hypot( F.box[ 3 ], F.box[ 5 ] ) } );
		stands.push( p );

	}
	for ( const h of V.houses ) for ( const [ x, z ] of h.cells ) things.push( { p: h, x, z, c: Math.cos( h.rot ), s: Math.sin( h.rot ), cx: 0, cz: 0, hx: 2.1, hz: 2.1, R: 3 } );
	const inBox = ( t, x, z, m ) => { const dx = x - t.x, dz = z - t.z; return Math.abs( dx * t.c - dz * t.s - t.cx ) < t.hx + m && Math.abs( dx * t.s + dz * t.c - t.cz ) < t.hz + m; };
	const free = ( x, z, m = CLEAR, but = null ) => ! things.some( ( t ) => t.p !== but && Math.abs( t.x - x ) < t.R + m && Math.abs( t.z - z ) < t.R + m && inBox( t, x, z, m ) );
	// (a straight walk clear of everything: the segment against each thing's rectangle grown by m, in its own frame)
	const open = ( ax, az, bx, bz, m = CLEAR ) => {

		const x0 = Math.min( ax, bx ) - m, x1 = Math.max( ax, bx ) + m, z0 = Math.min( az, bz ) - m, z1 = Math.max( az, bz ) + m;
		for ( const t of things ) {

			if ( t.x + t.R < x0 || t.x - t.R > x1 || t.z + t.R < z0 || t.z - t.R > z1 ) continue;
			const ux = ax - t.x, uz = az - t.z, wx = bx - ax, wz = bz - az;
			const px = ux * t.c - uz * t.s - t.cx, pz = ux * t.s + uz * t.c - t.cz, dx = wx * t.c - wz * t.s, dz = wx * t.s + wz * t.c, hx = t.hx + m, hz = t.hz + m;
			let t0 = 0, t1 = 1;
			if ( Math.abs( dx ) < 1e-9 ) { if ( Math.abs( px ) >= hx ) continue; } else { const a = ( - hx - px ) / dx, b = ( hx - px ) / dx; t0 = Math.max( t0, Math.min( a, b ) ); t1 = Math.min( t1, Math.max( a, b ) ); }
			if ( Math.abs( dz ) < 1e-9 ) { if ( Math.abs( pz ) >= hz ) continue; } else { const a = ( - hz - pz ) / dz, b = ( hz - pz ) / dz; t0 = Math.max( t0, Math.min( a, b ) ); t1 = Math.min( t1, Math.max( a, b ) ); }
			if ( t0 < t1 ) return false;

		}
		return true;

	};

	// ---- the ways: where a place meets the lanes (a street, or the well), and from one such to another
	const lanes = V.streets, C = [ V.x, V.z ];
	const link = ( x, z ) => {

		let to = null, best = Infinity;
		for ( const [ s, [ ax, az, bx, bz ] ] of lanes.entries() ) {

			const dx = bx - ax, dz = bz - az, t = Math.max( 0, Math.min( 1, ( ( x - ax ) * dx + ( z - az ) * dz ) / ( dx * dx + dz * dz ) ) ), q = [ ax + dx * t, az + dz * t ], d = Math.hypot( q[ 0 ] - x, q[ 1 ] - z );
			if ( d < best ) { best = d; to = { s, at: q }; }

		}
		if ( Math.hypot( x - V.x, z - V.z ) < best + ( lanes.length ? 0 : 1e9 ) && ( ! to || Math.hypot( x - V.x, z - V.z ) < 9 ) ) to = { s: - 1, at: C };
		return to;

	};
	// (round the well, not through it: the part of a way within WELL_R of the middle bent out to that far)
	const round = ( pts ) => {

		const out = [];
		for ( let i = 0; i + 1 < pts.length; i ++ ) {

			const [ ax, az ] = pts[ i ], [ bx, bz ] = pts[ i + 1 ], l = Math.hypot( bx - ax, bz - az ), n = segDist( V.x, V.z, ax, az, bx, bz ) < WELL_R ? Math.max( 1, Math.ceil( l / 0.35 ) ) : 1;
			for ( let k = 0; k < n; k ++ ) out.push( [ ax + ( bx - ax ) * k / n, az + ( bz - az ) * k / n ] );

		}
		out.push( pts[ pts.length - 1 ] );
		const inside = out.map( ( [ x, z ] ) => Math.hypot( x - V.x, z - V.z ) < WELL_R - 0.05 );
		if ( ! inside.includes( true ) ) return out;
		const i0 = Math.max( 0, inside.indexOf( true ) - 1 ), i1 = Math.min( out.length - 1, inside.lastIndexOf( true ) + 1 );
		const a0 = Math.atan2( out[ i0 ][ 1 ] - V.z, out[ i0 ][ 0 ] - V.x ), a1 = Math.atan2( out[ i1 ][ 1 ] - V.z, out[ i1 ][ 0 ] - V.x ), da = Math.atan2( Math.sin( a1 - a0 ), Math.cos( a1 - a0 ) ), n = Math.max( 2, Math.ceil( Math.abs( da ) / 0.3 ) );
		const arc = Array.from( { length: n + 1 }, ( _, k ) => [ V.x + Math.cos( a0 + da * k / n ) * WELL_R, V.z + Math.sin( a0 + da * k / n ) * WELL_R ] );
		return [ ...out.slice( 0, i0 ), ...arc, ...out.slice( i1 + 1 ) ];

	};
	// (where the lanes are blocked, or there are none: the shortest way over clear points in rings round the well)
	let web = null;
	const REACH = 16;
	const around = ( a, b ) => {

		if ( ! web ) {

			const at = [];
			for ( const [ r, n ] of [ [ 2.9, 8 ], [ 5.9, 12 ], [ 10, 14 ], [ 16, 18 ], [ 24, 20 ], [ 33, 24 ], [ 43, 28 ] ] ) for ( let k = 0; k < n; k ++ ) { const u = ( k + r % 1 ) / n * Math.PI * 2, x = V.x + Math.cos( u ) * r, z = V.z + Math.sin( u ) * r; if ( free( x, z ) ) at.push( [ x, z ] ); }
			web = { at, near: at.map( () => null ) };

		}
		const { at, near } = web, n = at.length, D = ( p, q ) => Math.hypot( p[ 0 ] - q[ 0 ], p[ 1 ] - q[ 1 ] );
		const sees = ( p, q ) => D( p, q ) < REACH && open( ...p, ...q );
		const cost = new Float64Array( n ).fill( Infinity ), from = new Int32Array( n ).fill( - 1 ), done = new Uint8Array( n );
		for ( let i = 0; i < n; i ++ ) if ( sees( a, at[ i ] ) ) cost[ i ] = D( a, at[ i ] );
		for ( ;; ) {

			let i = - 1;
			for ( let k = 0; k < n; k ++ ) if ( ! done[ k ] && cost[ k ] < Infinity && ( i < 0 || cost[ k ] + D( at[ k ], b ) < cost[ i ] + D( at[ i ], b ) ) ) i = k;
			if ( i < 0 ) return null;
			if ( sees( at[ i ], b ) ) { const pts = [ b ]; for ( let k = i; k >= 0; k = from[ k ] ) pts.unshift( at[ k ] ); return [ a, ...pts ]; }
			done[ i ] = 1;
			near[ i ] ??= at.flatMap( ( q, k ) => ( k !== i && sees( at[ i ], q ) ? [ k ] : [] ) );
			for ( const k of near[ i ] ) { const c = cost[ i ] + D( at[ i ], at[ k ] ); if ( c < cost[ k ] ) { cost[ k ] = c; from[ k ] = i; } }

		}

	};
	const lengthOf = ( pts ) => { let l = 0; for ( let i = 0; i + 1 < pts.length; i ++ ) l += Math.hypot( pts[ i + 1 ][ 0 ] - pts[ i ][ 0 ], pts[ i + 1 ][ 1 ] - pts[ i ][ 1 ] ); return l; };
	/** the way from one place to another: { pts, len }, or null where there's none */
	const routes = new Map();
	const route = ( A, B ) => {

		const key = A.id * 4096 + B.id;
		if ( routes.has( key ) ) return routes.get( key );
		const a = A.out ?? [ A.x, A.z ], b = B.out ?? [ B.x, B.z ];
		let mid = null;
		if ( A === B ) mid = [ a ];
		else if ( open( ...a, ...b ) ) mid = [ a, b ];
		else {

			const la = link( ...a ), lb = link( ...b );
			const legs = la.s === lb.s || la.s < 0 || lb.s < 0 ? [ a, la.at, lb.at, b ] : [ a, la.at, C, lb.at, b ];
			const pts = round( legs );
			if ( pts.every( ( q, i ) => ! i || open( ...pts[ i - 1 ], ...q, 0.3 ) ) ) mid = pts;
			else mid = around( a, b );

		}
		// (the last step or two onto the place itself: a bench, behind a stall, through a door)
		const pts = mid && [ ...( A.out ? [ [ A.x, A.z ] ] : [] ), ...mid, ...( B.out ? [ [ B.x, B.z ] ] : [] ) ].filter( ( q, i, l ) => ! i || Math.hypot( q[ 0 ] - l[ i - 1 ][ 0 ], q[ 1 ] - l[ i - 1 ][ 1 ] ) > 0.01 );
		const r = pts && { pts, len: lengthOf( pts ) };
		routes.set( key, r );
		return r;

	};

	// ---- the places
	const places = [], place = ( o ) => { o.id = places.length; places.push( o ); return o; };
	const facing = ( x, z, tx, tz ) => Math.atan2( tx - x, tz - z );
	for ( const [ i, h ] of V.houses.entries() ) {

		// (home: a step inside the door; the yard beside it)
		const out = [ Math.sin( h.rot ), Math.cos( h.rot ) ], in1 = [ h.door.x - out[ 0 ] * 2.1, h.door.z - out[ 1 ] * 2.1 ];
		h.homeAt = place( { kind: 'home', house: i, x: in1[ 0 ], z: in1[ 1 ], out: [ h.door.x, h.door.z ], yaw: h.rot + Math.PI, act: 'home' } );
		h.yard = [];
		for ( const [ lx, lz ] of [ [ 1.4, 1.5 ], [ - 1.4, 1.5 ], [ 0.6, 2 ], [ - 0.6, 2 ] ] ) { const [ dx, dz ] = toWorld( h.rot, lx, lz - 0.6 ), x = h.door.x + dx, z = h.door.z + dz; if ( free( x, z ) && open( h.door.x, h.door.z, x, z, 0.2 ) ) h.yard.push( place( { kind: 'yard', house: i, x, z, yaw: h.rot, act: 'stand' } ) ); }

	}
	const hub = V.houses.map( ( h ) => h.homeAt );
	// (a place nobody could walk to, from most of the doors, is no place)
	const reached = ( p ) => { const from = hub.filter( ( _, i ) => i % Math.max( 1, Math.floor( hub.length / 4 ) ) === 0 ), n = from.filter( ( a ) => route( a, p ) ).length; return slope ? n > 0 : n >= from.length * 0.6; };
	const offer = ( o ) => { const p = place( o ); if ( reached( p ) ) return p; for ( const k of routes.keys() ) if ( k % 4096 === p.id ) routes.delete( k ); places.pop(); return null; };
	const shops = [], seats = [], works = [], square = [], strolls = [];
	for ( const p of stands ) {

		const at = ( lx, lz ) => { const [ dx, dz ] = toWorld( p.rot, lx, lz ); return [ p.x + dx, p.z + dz ]; };
		if ( p.type === 'stall' ) {

			// (behind the counter, looking over it at the square)
			for ( const [ ox, oz ] of [ [ 1.75, - 0.55 ], [ - 1.75, - 0.55 ], [ 0, - 1.5 ] ] ) { const [ x, z ] = at( 0, - 0.42 ), out = at( ox, oz ); if ( free( x, z, 0.1 ) && free( ...out, 0.2 ) && open( ...out, x, z, 0.1 ) ) { const s = offer( { kind: 'stall', x, z, out, yaw: p.rot, act: 'stand' } ); if ( s ) { shops.push( s ); break; } } }

		} else if ( p.type === 'bench' ) for ( const lx of [ - 0.4, 0.4 ] ) { const [ x, z ] = at( lx, 0.02 ), out = at( lx, 0.75 ); if ( free( ...out, 0.2 ) ) { const s = offer( { kind: 'bench', x, z, out, yaw: p.rot, act: 'sit' } ); if ( s ) seats.push( s ); } }
		else if ( WORK[ p.type ] && works.length < 26 ) for ( const o of WORK[ p.type ].off ) { const [ x, z ] = at( ...o ); if ( free( x, z, 0.1 ) ) { const s = offer( { kind: p.type, x, z, yaw: p.type === 'awning' ? p.rot : facing( x, z, p.x, p.z ), act: WORK[ p.type ].act, kids: WORK[ p.type ].kids } ); if ( s ) { works.push( s ); if ( p.type !== 'firepit' ) break; } } }

	}
	for ( let k = 0; k < 18; k ++ ) { const a = k * 2.4, r = 2.9 + ( k % 3 ) * 1.3, x = V.x + Math.cos( a ) * r, z = V.z + Math.sin( a ) * r; if ( square.length < 12 && free( x, z ) && square.every( ( q ) => Math.hypot( q.x - x, q.z - z ) > 1 ) ) { const s = offer( { kind: 'square', x, z, yaw: facing( x, z, V.x, V.z ), act: 'stand' } ); if ( s ) square.push( s ); } }
	for ( const [ ax, az, bx, bz ] of lanes ) for ( let k = 0; k <= 6; k ++ ) { const l = Math.hypot( bx - ax, bz - az ), sg = k % 2 ? 1 : - 1, x = ax + ( bx - ax ) * ( 0.03 + 0.94 * k / 6 ) - ( bz - az ) / l * sg * 1.2, z = az + ( bz - az ) * ( 0.03 + 0.94 * k / 6 ) + ( bx - ax ) / l * sg * 1.2; if ( free( x, z ) ) { const s = offer( { kind: 'street', x, z, yaw: facing( x, z, V.x, V.z ), act: 'stand' } ); if ( s ) strolls.push( s ); } }

	// ---- who lives here: a house's people by its size; a stall's keeper; children, a few of the old
	const rnd = stream( 9001, 1 ), L = LANDS[ V.look ] ?? LANDS.meadow, people = [], names = new Set();
	const HOLDS = { shed: 0, barn: 0, hut: 1, cabin: 1, cottage: 1, shanty: 1, longhouse: 2, house: 2, townhouse: 2, tower: 1, manor: 3 };
	const homes = [];
	for ( let k = 0; k < 3; k ++ ) for ( const h of V.houses ) if ( ( HOLDS[ h.kind ] ?? 1 ) > k ) homes.push( h );
	const beds = new Map( V.pieces.filter( ( p ) => p.type === 'bed' ).map( ( p ) => [ p.id, p ] ) ), slept = new Set();
	for ( const h of homes.slice( 0, max ) ) {

		let name;
		do name = pick( rnd, NAMES ); while ( names.has( name ) && names.size < NAMES.length );
		names.add( name );
		const i = people.length, second = people.some( ( p ) => p.house === h ), u = rnd(), age = second && u < 0.4 ? 'child' : u > 0.86 ? 'elder' : 'adult';
		const shop = age !== 'child' && people.filter( ( p ) => p.shop ).length < shops.length ? shops[ people.filter( ( p ) => p.shop ).length ] : null;
		const bed = h.beds.map( ( b ) => beds.get( b ) ).find( ( b ) => b && ! slept.has( b ) );
		if ( bed ) slept.add( bed );
		const dress = rnd() < 0.45 || rnd() < ( L.long ?? 0 ), hat = age === 'child' && rnd() < 0.6 && V.look !== 'snow' && V.look !== 'peak' ? null : pick( rnd, L.hats );
		people.push( {
			id: i, name, house: h, home: h.homeAt, bed: bed ?? null, shop, age, role: age === 'child' ? 'child' : shop ? 'trader' : age === 'elder' ? 'elder' : pick( rnd, L.roles ),
			look: { height: age === 'child' ? 0.64 + rnd() * 0.12 : 0.95 + rnd() * 0.12, girth: age === 'child' ? 1 : 0.92 + rnd() * 0.24, skin: pick( rnd, SKIN ), hair: age === 'elder' ? pick( rnd, GREY ) : pick( rnd, HAIR ),
				top: pick( rnd, L.top ), low: pick( rnd, L.low ), accent: pick( rnd, L.top ), dress, hat, style: pick( rnd, [ 'short', 'short', 'long', 'bun' ] ), beard: ! dress && age !== 'child' && rnd() < ( age === 'elder' ? 0.6 : 0.3 ), scarf: rnd() < ( L.scarf ?? 0.12 ) },
			lane: rnd() < 0.5 ? - 1 : 1, early: rnd(), seed: Math.floor( rnd() * 0x7fffffff )
		} );

	}

	// ---- a day: [ { h (when they set out for it), p (the place), r (the way there) } ], for each person and day. Two
	// don't take one place at one time: they're dealt out together, a slot of the day at a time
	// (nor is anywhere farther than FAR hours' walk, there or home from it: they're back by bedtime)
	const days = new Map(), FAR = 1.5;
	const paceOf = ( p ) => HOUR * WALK * ( p.age === 'child' ? 1.25 : p.age === 'elder' ? 0.75 : 1 ); // (m a game hour)
	const SLOTS = [ [ 0, 'home' ], [ 6.1, 'yard' ], [ 7.4, 'work' ], [ 10, 'work2' ], [ 12.1, 'noon' ], [ 13.8, 'work' ], [ 16.2, 'work2' ], [ 17.9, 'dusk' ], [ 20, 'home' ] ];
	const dayOf = ( d ) => {

		if ( days.has( d ) ) return days.get( d );
		const rnd = stream( 9100 + d, 2 ), plans = people.map( ( p ) => [ { h: 0, p: p.home, r: null } ] );
		for ( const [ h, what ] of SLOTS.slice( 1 ) ) {

			// (nor one that somebody is only just leaving)
			const taken = new Set( plans.map( ( l ) => l[ l.length - 1 ].p ).filter( ( q ) => q.kind !== 'home' ) );
			for ( const p of people ) {

				const list = plans[ p.id ], from = list[ list.length - 1 ].p, kid = p.age === 'child', pace = paceOf( p ), near = ( w ) => w && w.len / pace < FAR;
				let want;
				if ( what === 'home' ) want = [ p.home ];
				else if ( what === 'yard' ) want = p.house.yard;
				else if ( p.shop && what.startsWith( 'work' ) ) want = [ p.shop ];
				else if ( what === 'noon' || what === 'dusk' ) want = rnd() < 0.5 && ! kid ? [ ...seats, ...square ] : square.length ? square : p.house.yard;
				else if ( kid ) want = [ ...strolls, ...square, ...works.filter( ( w ) => w.kids ), ...p.house.yard ];
				else if ( what === 'work2' && rnd() < 0.45 || p.age === 'elder' && rnd() < 0.6 ) want = [ ...strolls, ...seats, ...p.house.yard ];
				else want = works.length ? works : [ ...strolls, ...p.house.yard ];
				// (one they can walk to from where they are, that nobody has; else they stay)
				let to = null, r = null;
				for ( let t = 0; t < 14 && ! to && want.length; t ++ ) {

					const q = want.length === 1 ? want[ 0 ] : pick( rnd, want );
					if ( q !== p.home && q !== from && taken.has( q ) ) continue;
					if ( q === from || ( r = route( from, q ) ) && ( q.act === 'home' || near( r ) && near( route( q, p.home ) ) ) ) to = q;

				}
				// (cut off there: straight home, however)
				if ( ! to && what === 'home' ) { to = p.home; r = { pts: [ [ from.x, from.z ], p.home.out, [ p.home.x, p.home.z ] ], len: 0 }; r.len = lengthOf( r.pts ); }
				taken.add( to ?? from );
				if ( ! to || to === from ) continue;
				// (not before they're where they were going last; home in time)
				const last = list[ list.length - 1 ], arrived = last.h + ( last.r ? last.r.len / pace : 0 );
				let start = h + ( p.early - 0.5 ) * 0.9 + rnd() * 0.5 + ( kid && what === 'home' ? - 0.8 : 0 );
				if ( what === 'home' ) start = Math.min( start, 22 - r.len / pace );
				list.push( { h: Math.max( start, arrived + 0.1 ), p: to, r } );

			}

		}
		days.set( d, plans );
		if ( days.size > 4 ) days.delete( days.keys().next().value );
		return plans;

	};

	const at = ( i, T, out = {} ) => {

		const d = Math.floor( T / 24 ), h = T - d * 24, plan = dayOf( d )[ i ], P = people[ i ];
		let k = plan.length - 1;
		while ( k > 0 && plan[ k ].h > h ) k --;
		const S = plan[ k ], gone = ( h - S.h ) * paceOf( P );
		out.at = S.p.kind; out.place = S.p;
		if ( ! S.r || gone >= S.r.len ) { out.x = S.p.x; out.z = S.p.z; out.yaw = S.p.yaw; out.act = S.p.act; return out; }
		// on the way: along it, a little to one side (they pass each other), not where it begins and ends
		let s = Math.max( 0, gone );
		const { pts, len } = S.r;
		let j = 0;
		for ( ; j < pts.length - 2; j ++ ) { const l = Math.hypot( pts[ j + 1 ][ 0 ] - pts[ j ][ 0 ], pts[ j + 1 ][ 1 ] - pts[ j ][ 1 ] ); if ( s <= l ) break; s -= l; }
		const [ ax, az ] = pts[ j ], [ bx, bz ] = pts[ j + 1 ], l = Math.hypot( bx - ax, bz - az ) || 1, dx = ( bx - ax ) / l, dz = ( bz - az ) / l, side = 0.24 * P.lane * Math.min( 1, Math.max( 0, Math.min( gone, len - gone ) - 2.5 ) / 2 );
		out.x = ax + dx * Math.min( s, l ) - dz * side; out.z = az + dz * Math.min( s, l ) + dx * side; out.yaw = Math.atan2( dx, dz );
		out.act = 'walk';
		return out;

	};
	return { village: V, people, places, at, route, free, shops, seats, works, square, strolls };

}
