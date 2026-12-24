// Houses and villages made from the building pieces (building.js), from the seed alone: every machine makes the same,
// so nothing about them is sent (worldstate.js sends only what players changed of them). No drawing, no network.
//
//   planHouse( rnd, look, kind?, mats? ) → plan     a house on paper: its blocks (the house, maybe a wing), storeys,
//                                         roof, door, balcony, what it's made of
//   buildHouse( L, plan, { x, z, rot, rnd, id } ) → { kind, pieces, x, z, rot, r, door: { x, z }, beds, … } | null
//                                         built into the layout L (null: it can't stand there; L as it was). rot: its
//                                         front (the door) looks along its local +z. id(): the next piece's id
//   buildVillage( env, { x, z, rnd, look, size, id } ) → { x, z, r, pieces, houses, streets, paths } | null
//   findVillages( { seed, half, sea, spawn, heightAt, bioAt, coldAt, env } ) → [ village + { name, look } ]
//                                         heightAt, bioAt: rough and cheap (the whole map is looked over); env: the
//                                         real ground (createLayout's), read only where a village may stand
//
// Every piece goes through the same check as a player's (L.check): what's made here could have been built by hand,
// comes down by the same rules, and gives back what it's worth.

import { createLayout, PIECES, G, WALL_H, toWorld } from './building.js';
import { cellRandom } from '../engine/scatter.js';
import { SNOW } from '../engine/terrain-gen.js';

export const VILLAGE_ID = 1e7; // piece ids from here on: the villages' (players' own count up from 1)
const HOUSE_SPREAD = 1.9; // m: the most the ground may rise and fall under a house
const DOORSTEP = 0.62; // m: the highest a house's floor may stand over the ground before its door (she steps up 0.7)

const r3 = ( v ) => Math.round( v * 1000 ) / 1000, r4 = ( v ) => Math.round( v * 1e4 ) / 1e4;
const wrap = ( a ) => Math.atan2( Math.sin( a ), Math.cos( a ) );
const pick = ( rnd, list ) => list[ Math.floor( rnd() * list.length ) % list.length ];
const shuffled = ( rnd, list ) => { const a = [ ...list ]; for ( let i = a.length - 1; i > 0; i -- ) { const j = Math.floor( rnd() * ( i + 1 ) ); [ a[ i ], a[ j ] ] = [ a[ j ], a[ i ] ]; } return a; };

// what a place's houses are made of ([ base, ground floor, upper floors, roof ]): each village keeps to two or three
const M = ( ...a ) => a;
export const LOOKS = {
	meadow: { flat: 0.05, mats: [ M( 'stone', 'plaster', 'plaster', 'plaster' ), M( 'stone', 'plaster', 'plaster', 'brick' ), M( 'stone', 'stone', 'plaster', 'wood' ), M( 'stone', 'brick', 'plaster', 'stone' ), M( 'stone', 'wood', 'wood', 'plaster' ), M( 'wood', 'wood', 'wood', 'wood' ), M( 'stone', 'brick', 'brick', 'brick' ) ] },
	desert: { flat: 0.8, rail: 0.45, mats: [ M( 'sandstone', 'adobe', 'adobe', 'adobe' ), M( 'sandstone', 'sandstone', 'adobe', 'adobe' ), M( 'sandstone', 'sandstone', 'sandstone', 'sandstone' ), M( 'adobe', 'adobe', 'adobe', 'sandstone' ), M( 'sandstone', 'adobe', 'sandstone', 'adobe' ) ],
		inside: { rug: [ 'desertrug' ], plant: [ 'cactuspot', 'claypots' ], chair: [ 'chair', 'cushion', 'cushion' ], woodpile: [ 'claypots' ] }, outside: { plant: [ 'cactuspot', 'claypots' ], woodpile: [ 'claypots', 'claypots', 'woodpile' ] },
		posts: [ 'lamppost', 'brazier' ], around: [ 'awning', 'claypots', 'cactuspot', 'awning', 'claypots' ] },
	snow: { flat: 0, mats: [ M( 'stone', 'pine', 'pine', 'pine' ), M( 'stone', 'pine', 'pine', 'pine' ), M( 'stone', 'stone', 'pine', 'pine' ), M( 'stone', 'ice', 'ice', 'ice' ) ],
		inside: { rug: [ 'pelt' ], plant: [ 'woodpile' ], painting: [ 'skis', 'painting' ] }, outside: { plant: [ 'snowman', 'icelantern', 'icelantern', 'sled' ], hay: [ 'woodpile' ] },
		posts: [ 'icelantern' ], around: [ 'snowman', 'woodpile', 'sled', 'icelantern', 'snowman', 'icelantern' ] },
	beach: { flat: 0, dry: 0.8, mats: [ M( 'driftwood', 'driftwood', 'driftwood', 'driftwood' ), M( 'driftwood', 'seablue', 'seablue', 'seablue' ), M( 'driftwood', 'coral', 'coral', 'coral' ), M( 'driftwood', 'seablue', 'driftwood', 'driftwood' ), M( 'driftwood', 'coral', 'driftwood', 'driftwood' ) ], styles: 4,
		inside: { painting: [ 'fishnet', 'buoys', 'painting' ], woodpile: [ 'crabpot', 'rodrack' ], hay: [ 'crabpot' ] }, outside: { plant: [ 'crabpot', 'plant' ], woodpile: [ 'rodrack' ], hay: [ 'crabpot' ], banner: [ 'fishnet', 'buoys' ] }, hangs: 0.6,
		posts: [ 'tiki' ], around: [ 'fishrack', 'rodrack', 'crabpot', 'beachchair', 'fishrack', 'beachchair', 'crabpot', 'firepit' ], pens: false, sure: [ 'longhouse' ], kinds: [ 'shanty', 'shanty', 'shanty', 'cottage', 'cottage', 'house', 'longhouse' ] }
};
// (above the snow line nothing is level: a few cabins on the slope, their doors uphill)
LOOKS.peak = { ...LOOKS.snow, spread: 3.6, centre: [ 'firepit' ], sure: [], kinds: [ 'cabin', 'cabin', 'cabin', 'hut' ] };
// what a place's streets are made of (engine/streets.js): the small ones trodden, the bigger paved
const STREET_OF = { meadow: [ 'dirt', 'cobble' ], desert: [ 'sand', 'flags' ], snow: [ 'snow', 'icy' ], peak: [ 'snow', 'snow' ], beach: [ 'sand', 'sand' ] };
// the kinds of house: how wide (cells along the front) and deep, how high. Stairs take three cells in a row (the floor
// before them, theirs, the floor they come up to): nothing with an upper floor is narrower
const KINDS = {
	shed: { w: [ 1, 2 ], d: [ 1 ], n: [ 1 ] },
	cottage: { w: [ 2, 3 ], d: [ 2 ], n: [ 1 ] },
	longhouse: { w: [ 4, 5 ], d: [ 2 ], n: [ 1 ] },
	barn: { w: [ 3, 4 ], d: [ 4 ], n: [ 1 ] },
	shanty: { w: [ 2, 3 ], d: [ 1 ], n: [ 1 ], wing: 0.4 },
	cabin: { w: [ 2 ], d: [ 2 ], n: [ 1 ] },
	hut: { w: [ 2 ], d: [ 1 ], n: [ 1 ] },
	house: { w: [ 3, 4 ], d: [ 2 ], n: [ 2 ], wing: 0.7, balcony: 0.4 },
	townhouse: { w: [ 3 ], d: [ 2 ], n: [ 3 ], wing: 0.3, balcony: 0.6 },
	manor: { w: [ 4, 5 ], d: [ 4 ], n: [ 2 ], wing: 0.8, balcony: 0.7 },
	tower: { w: [ 3 ], d: [ 3 ], n: [ 3 ], flat: true }
};
export const HOUSE_KINDS = Object.keys( KINDS );

/** blocks: [ { i, j, w, d, n, axis } ] — rectangles of cells ( i along the front, j toward it ), n storeys, the ridge
 *  along x or z; the first the main one */
export function planHouse( rnd, look = 'meadow', kind = pick( rnd, HOUSE_KINDS ), mats = pick( rnd, LOOKS[ look ].mats ) ) {

	const K = KINDS[ kind ], w = pick( rnd, K.w ), d = pick( rnd, K.d ), n = pick( rnd, K.n );
	const flat = !! K.flat || rnd() < LOOKS[ look ].flat, roof = flat ? 'flat' : d === 1 ? 'lean' : 'pitched';
	const blocks = [ { i: 0, j: 0, w, d, n, axis: 'x' } ];
	if ( d === 1 && rnd() < ( K.wing ?? 0 ) ) blocks.push( { i: rnd() < 0.5 ? - 1 : w, j: 0, w: 1, d: 1, n: 1, axis: 'x' } ); // (a room on at one end)
	else if ( d > 1 && rnd() < ( K.wing ?? 0 ) ) {

		// (a wing lower than the house: out to the front, its ridge across, or on at one end)
		const low = n - 1, side = rnd() < 0.5;
		if ( rnd() < 0.6 ) blocks.push( { i: side ? 0 : w - 2, j: d, w: 2, d: pick( rnd, [ 1, 2 ] ), n: low, axis: 'z' } );
		else { const ww = pick( rnd, [ 1, 2 ] ); blocks.push( { i: side ? - ww : w, j: d > 2 && rnd() < 0.5 ? 2 : 0, w: ww, d: 2, n: low, axis: 'x' } ); }

	}
	// (the door: on the main block's front, where no wing stands before it)
	const front = Array.from( { length: w }, ( _, i ) => i ).filter( ( i ) => ! blocks.some( ( b, k ) => k && b.j === d && i >= b.i && i < b.i + b.w ) );
	return { kind, look, rail: !! K.flat || ( flat && rnd() < ( LOOKS[ look ].rail ?? 0 ) ), w, d, storeys: n, roof, blocks, mats: { base: mats[ 0 ], walls: mats[ 1 ], upper: mats[ 2 ], roof: mats[ 3 ] }, door: pick( rnd, front ), balcony: n > 1 && rnd() < ( K.balcony ?? 0 ) ? pick( rnd, front ) : null, run: rnd() < 0.5 ? 0 : w - 3 };

}

/** fits( cells ): asked, once the ground will do, whether the spot is free ( cells: [ [ x, z ], … ] ) */
export function buildHouse( L, plan, { x, z, rot, rnd, id, fits = () => true } ) {

	const { blocks, roof, mats } = plan, main = blocks[ 0 ], style = LOOKS[ plan.look ?? 'meadow' ], dry = style.dry ?? 1.2;
	// (this place's own in place of the usual: a fur for a rug, …)
	const swap = ( of, type ) => ( of?.[ type ] ? pick( rnd, of[ type ] ) : type );
	const i0 = Math.min( ...blocks.map( ( b ) => b.i ) ), i1 = Math.max( ...blocks.map( ( b ) => b.i + b.w ) ), j1 = Math.max( ...blocks.map( ( b ) => b.j + b.d ) );
	const W = ( i1 - i0 ) * G / 2, D = j1 * G / 2, X = ( i ) => ( i - i0 + 0.5 ) * G - W, Z = ( j ) => ( j + 0.5 ) * G - D;
	const at = ( lx, lz ) => { const [ dx, dz ] = toWorld( rot, lx, lz ); return [ x + dx, z + dz ]; };
	const cells = [], cellAt = new Map(), key = ( i, j ) => i * 100 + j;
	for ( const b of blocks ) for ( let i = b.i; i < b.i + b.w; i ++ ) for ( let j = b.j; j < b.j + b.d; j ++ ) { const c = { i, j, lx: X( i ), lz: Z( j ), n: b.n, b }; cells.push( c ); cellAt.set( key( i, j ), c ); }
	const cell = ( i, j, s = 0 ) => { const c = cellAt.get( key( i, j ) ); return c && c.n > s ? c : null; };
	const piece = ( type, lx, y, lz, lrot, mat = 'wood' ) => { const [ px, pz ] = at( lx, lz ); return { type, x: r3( px ), y: r3( y ), z: r3( pz ), rot: r4( wrap( rot + lrot ) ), ...( mat !== 'wood' ? { mat } : {} ) }; };

	// ---- the ground: level enough, dry, a step up to the door, nothing in the way
	let lo = Infinity, hi = - Infinity;
	for ( const c of cells ) {

		const g = L.groundUnder( piece( 'foundation', c.lx, 0, c.lz, 0 ) );
		lo = Math.min( lo, g.lo ); hi = Math.max( hi, g.hi );
		if ( hi - lo > ( style.spread ?? HOUSE_SPREAD ) || lo < L.env.sea + dry ) return null;

	}
	const y = r3( hi + 0.25 ), doorX = X( plan.door ), doorZ = Z( main.d - 1 ) + 2;
	for ( const o of [ 0.5, 1.2 ] ) for ( const s of [ - 0.6, 0, 0.6 ] ) {

		// (nor the hill standing in the doorway)
		const up = L.env.heightAt( ...at( doorX + s, doorZ + o ) ) - y;
		if ( - up > DOORSTEP || up > o * 0.6 ) return null;

	}
	const [ outX, outZ ] = at( doorX, doorZ + 0.9 ), door = { x: r3( outX ), z: r3( outZ ) }, spots = cells.map( ( c ) => at( c.lx, c.lz ) );
	if ( ! fits( spots, door ) ) return null;
	const base = cells.map( ( c ) => piece( 'foundation', c.lx, y, c.lz, 0, mats.base ) );
	for ( const p of base ) { if ( ! L.check( p ).ok ) return null; p.b = L.baseOf( p ); }

	const pieces = [], beds = [];
	const add = ( p ) => {

		if ( ! p || ! L.check( p ).ok ) return null;
		p.id = id();
		L.add( p );
		pieces.push( p );
		return p;

	};
	// (what the house can't do without: in any order, each once what holds it is there)
	let todo = [ ...base ];
	const must = ( ...a ) => todo.push( piece( ...a ) );
	const settle = () => { for ( let n = - 1; todo.length && n !== todo.length; ) { n = todo.length; todo = todo.filter( ( p ) => ! add( p ) ); } };

	// ---- the stairs: along the back, then for a third storey back again along the next row
	const stairs = [];
	for ( let s = 0; s < main.n - 1; s ++ ) stairs.push( { s, c: cell( plan.run + 1, s % 2 ), up: s % 2 ? - 1 : 1 } );
	const open = ( c, s ) => stairs.some( ( t ) => t.s === s - 1 && t.c === c ); // (no floor: they come up here)

	// ---- the walls: round the outside of each storey; inside, between the house and its wing and across a long one, each
	// with a doorway. edges: a wall as seen from a room { c, s, lx, lz, lrot, n: [ x, z ] (into the room), type, front, inner }
	const edges = [], N = Math.max( ...blocks.map( ( b ) => b.n ) );
	const cut = main.w >= 4 ? ( main.n > 1 ? ( plan.run === 0 ? 3 : plan.run ) : Math.floor( main.w / 2 ) ) : null; // (between cells cut − 1 and cut)
	const SIDES = [ [ 0, 1 ], [ 0, - 1 ], [ 1, 0 ], [ - 1, 0 ] ];
	for ( let s = 0; s < N; s ++ ) {

		if ( s ) for ( const c of cells ) if ( c.n > s && ! open( c, s ) ) must( 'floor', c.lx, y + s * WALL_H, c.lz, 0 );
		const inner = [];
		for ( const c of cells ) if ( c.n > s ) for ( const [ di, dj ] of SIDES ) {

			const o = cell( c.i + di, c.j + dj, s ), e = { c, s, lx: c.lx + di * 2, lz: c.lz + dj * 2, lrot: di ? Math.PI / 2 : 0, n: [ - di, - dj ], front: dj > 0 };
			if ( o ) {

				if ( o.b === c.b && ! ( c.b === main && di && cut !== null && Math.max( c.i, o.i ) === cut ) ) continue;
				e.inner = true;
				e.wall = o.b === c.b ? 'cut' : 'wing';
				inner.push( e );

			} else {

				const isDoor = c.b === main && dj > 0 && c.j === main.d - 1 && ( ( ! s && c.i === plan.door ) || ( s === 1 && c.i === plan.balcony ) );
				e.type = isDoor ? 'doorway' : rnd() < ( e.front ? 0.7 : 0.4 ) ? 'window' : 'wall';

			}
			edges.push( e );

		}
		// (a doorway in each inner wall: across the house, by the front; to the wing, at random — not behind the stairs)
		for ( const w of [ 'cut', 'wing' ] ) {

			const here = inner.filter( ( e ) => e.wall === w && ( w === 'cut' ? e.n[ 0 ] > 0 : e.c.b === main ) );
			if ( ! here.length ) continue;
			const free = here.filter( ( e ) => ! stairs.some( ( t ) => t.s === s && t.c === e.c ) );
			const way = w === 'cut' ? here.reduce( ( a, b ) => ( b.c.j > a.c.j ? b : a ) ) : pick( rnd, free.length ? free : here );
			for ( const e of inner ) if ( e.wall === w ) e.type = Math.hypot( e.lx - way.lx, e.lz - way.lz ) < 0.1 ? 'doorway' : 'wall';
			for ( const e of here ) must( e.type, e.lx, y + s * WALL_H, e.lz, e.lrot, s ? mats.upper : mats.walls );

		}
		for ( const e of edges ) if ( e.s === s && ! e.inner ) must( e.type, e.lx, y + s * WALL_H, e.lz, e.lrot, s ? mats.upper : mats.walls );

	}
	must( 'door', doorX, y, doorZ, 0 );
	for ( const t of stairs ) must( 'stairs', t.c.lx, y + t.s * WALL_H, t.c.lz, t.up * Math.PI / 2 );

	// ---- the roofs, a block at a time: k cells in from the eaves, k storeys up; walls and gables closing the ends
	for ( const b of blocks ) {

		const top = y + b.n * WALL_H, mine = cells.filter( ( c ) => c.b === b ), Q = Math.PI / 2;
		if ( roof === 'flat' || ( b.axis === 'z' ? b.w : b.d ) % 2 && roof !== 'lean' ) { for ( const c of mine ) must( 'flatroof', c.lx, top, c.lz, 0, mats.roof ); continue; }
		for ( const c of mine ) {

			if ( roof === 'lean' ) {

				must( 'roof', c.lx, top, c.lz, Math.PI, mats.roof );
				must( 'wall', c.lx, top, c.lz - 2, 0, mats.upper );
				for ( const sx of [ - 1, 1 ] ) if ( ! cell( c.i + sx, c.j ) ) must( 'gable', c.lx + sx * 2, top, c.lz, Q, mats.upper );
				continue;

			}
			const across = b.axis === 'x', r = across ? c.j - b.j : c.i - b.i, m = across ? b.d : b.w, k = Math.min( r, m - 1 - r ), first = r < m / 2;
			must( 'roof', c.lx, top + k * WALL_H, c.lz, across ? ( first ? 0 : Math.PI ) : first ? Q : - Q, mats.roof );
			for ( const sg of [ - 1, 1 ] ) {

				const [ di, dj ] = across ? [ sg, 0 ] : [ 0, sg ], o = cell( c.i + di, c.j + dj );
				if ( o && ( o.b === b || o.n > b.n ) ) continue; // (not an end; or against the house's own wall)
				for ( let h = 0; h < k; h ++ ) must( rnd() < 0.6 ? 'window' : 'wall', c.lx + di * 2, top + h * WALL_H, c.lz + dj * 2, across ? Q : 0, mats.upper );
				must( 'gable', c.lx + di * 2, top + k * WALL_H, c.lz + dj * 2, across ? ( first ? - Q : Q ) : first ? 0 : Math.PI, mats.upper );

			}

		}

	}
	settle();
	const missed = todo;

	// ---- a balcony over the front, railed; a tower's top railed too
	const rail = ( cx, cz, fy, sides ) => { for ( const [ di, dj ] of sides ) for ( const o of [ - 0.98, 0.98 ] ) add( piece( 'fence', cx + di * 1.94 + ( dj ? o : 0 ), fy, cz + dj * 1.94 + ( di ? o + ( cz > D ? 0.06 : 0 ) : 0 ), di ? Math.PI / 2 : 0 ) ); };
	if ( plan.balcony !== null ) {

		const bx = X( plan.balcony ), fy = y + WALL_H;
		if ( add( piece( 'floor', bx, fy, doorZ + 2, 0 ) ) ) { add( piece( 'door', bx, fy, doorZ, 0 ) ); rail( bx, doorZ + 2, fy, [ [ 0, 1 ], [ 1, 0 ], [ - 1, 0 ] ] ); }

	}
	if ( plan.rail ) for ( const c of cells ) if ( c.b === main ) rail( c.lx, c.lz, y + c.n * WALL_H + 0.2, SIDES.filter( ( [ di, dj ] ) => ! cell( c.i + di, c.j + dj ) ) );

	// ---- inside. Kept clear: both sides of every doorway, before the stairs and where they come up ({ s, lx, lz, hx, hz })
	const clear = [];
	for ( const e of edges ) if ( e.type === 'doorway' ) clear.push( { s: e.s, lx: e.lx + e.n[ 0 ] * 0.9, lz: e.lz + e.n[ 1 ] * 0.9, hx: 0.85, hz: 0.85 } );
	for ( const t of stairs ) clear.push( { s: t.s, lx: t.c.lx - t.up * 3, lz: t.c.lz, hx: 1, hz: 1.4 }, { s: t.s + 1, lx: t.c.lx + t.up * 3, lz: t.c.lz, hx: 1, hz: 1.4 }, { s: t.s + 1, lx: t.c.lx, lz: t.c.lz, hx: 2, hz: 2 } );
	const put = ( type, s, lx, lz, lrot ) => {

		type = swap( style.inside, type );
		const [ , , , hx, , hz ] = PIECES[ type ].box, c = Math.abs( Math.cos( lrot ) ), n = Math.abs( Math.sin( lrot ) ), ex = hx * c + hz * n, ez = hx * n + hz * c;
		if ( clear.some( ( k ) => k.s === s && Math.abs( lx - k.lx ) < k.hx + ex && Math.abs( lz - k.lz ) < k.hz + ez ) && ! PIECES[ type ].soft ) return null;
		return add( piece( type, lx, y + s * WALL_H, lz, lrot ) );

	};
	// the rooms: cells of a storey with no wall between them
	const rooms = [];
	for ( let s = 0; s < N; s ++ ) {

		const left = new Set( cells.filter( ( c ) => c.n > s ) );
		while ( left.size ) {

			const first = left.values().next().value, room = [ first ];
			left.delete( first );
			for ( const c of room ) for ( const [ di, dj ] of SIDES ) { const o = cell( c.i + di, c.j + dj, s ); if ( o && left.has( o ) && ! edges.some( ( e ) => e.inner && e.s === s && e.c === c && e.n[ 0 ] === - di && e.n[ 1 ] === - dj ) ) { left.delete( o ); room.push( o ); } }
			rooms.push( { s, cells: room, edges: edges.filter( ( e ) => e.s === s && room.includes( e.c ) ) } );

		}

	}
	for ( const R of rooms ) {

		const { s } = R, big = R.cells.length, walls = R.edges.filter( ( e ) => e.type === 'wall' ), any = R.edges.filter( ( e ) => e.type !== 'doorway' );
		// against a wall, its back to it, somewhere along it
		const against = ( type, list = any ) => {

			type = swap( style.inside, type );
			const hz = PIECES[ type ].box[ 5 ], k = 0.17 + hz;
			for ( const e of shuffled( rnd, list ) ) for ( const o of shuffled( rnd, [ 0, - 1.1, 1.1 ] ) ) { const [ nx, nz ] = e.n, p = put( type, s, e.lx + nx * k + Math.abs( nz ) * o, e.lz + nz * k + Math.abs( nx ) * o, Math.atan2( nx, nz ) ); if ( p ) return p; }
			return null;

		};
		const hang = ( type, up, offsets ) => {

			type = swap( style.inside, type );
			up = Math.min( up, 2.6 - 2 * PIECES[ type ].box[ 4 ] );
			for ( const e of shuffled( rnd, walls ) ) for ( const o of offsets ) { const [ nx, nz ] = e.n, p = add( piece( type, e.lx + nx * 0.1 + Math.abs( nz ) * o, y + s * WALL_H + up, e.lz + nz * 0.1 + Math.abs( nx ) * o, Math.atan2( nx, nz ) ) ); if ( p ) return p; }
			return null;

		};
		const store = plan.kind === 'barn' || plan.kind === 'shed', living = ! s && R.cells.some( ( c ) => c.b === main && c.i === plan.door );
		if ( store && ! ( living && big < 3 ) ) for ( let k = 0; k < Math.max( 2, big / 2 ); k ++ ) against( pick( rnd, [ 'hay', 'hay', 'woodpile', 'shelf' ] ) );
		if ( ( N === 1 && living ) || ( ! living && ! store && ( s || rnd() < 0.5 ) ) ) for ( let k = 0; k < Math.max( 1, big / 3 ); k ++ ) { const b = against( 'bed' ); if ( b ) beds.push( b.id ); }
		if ( living && ! store ) against( 'hearth', walls );
		if ( ! store && ( living || ! s || rnd() < 0.3 ) ) {

			// tables, each on its rug, a chair at either end
			let tables = 0;
			for ( const c of shuffled( rnd, R.cells ) ) {

				if ( tables >= Math.max( 1, big / 4 ) || stairs.some( ( t ) => t.c === c && ( t.s === s || t.s === s - 1 ) ) ) continue;
				if ( ! put( 'table', s, c.lx, c.lz, 0 ) ) continue;
				tables ++;
				put( 'rug', s, c.lx, c.lz, 0 );
				for ( const sx of [ - 1, 1 ] ) put( 'chair', s, c.lx + sx * 1.1, c.lz, - sx * Math.PI / 2 );

			}

		} else if ( ! store ) for ( const c of shuffled( rnd, R.cells ) ) if ( put( 'rug', s, c.lx, c.lz, 0 ) ) break;
		for ( let k = 0; k < Math.max( 1, big / 3 ); k ++ ) against( 'shelf', walls );
		if ( rnd() < 0.6 ) against( 'plant' );
		for ( let k = 0; k < Math.max( 1, big / 4 ); k ++ ) hang( 'walllamp', 1.7, [ 1.3, - 1.3 ] );
		if ( ! store && rnd() < 0.7 ) hang( 'painting', 1.4, [ - 0.5, 0.5 ] );

	}
	if ( ! beds.length && plan.kind !== 'barn' && plan.kind !== 'shed' ) for ( const e of edges ) { if ( beds.length || e.type === 'doorway' ) continue; for ( const o of [ 0, 1.1, - 1.1 ] ) { const [ nx, nz ] = e.n, b = beds.length ? null : put( 'bed', e.s, e.lx + nx * 1.22 + Math.abs( nz ) * o, e.lz + nz * 1.22 + Math.abs( nx ) * o, Math.atan2( nx, nz ) ); if ( b ) beds.push( b.id ); } }

	// ---- outside: a lantern by the door, plants, banners, wood by a wall
	add( piece( 'walllamp', doorX + 1.35, y + 1.8, doorZ + 0.1, 0 ) );
	for ( const e of edges ) if ( e.front && ! e.inner && e.type === 'wall' && rnd() < ( plan.kind === 'manor' || plan.kind === 'tower' ? 0.7 : style.hangs ?? 0.15 ) ) add( piece( swap( style.outside, 'banner' ), e.lx, y + e.s * WALL_H + 1.1, e.lz + 0.1, 0 ) );
	const outside = ( type, lx, lz, lrot ) => { const p = piece( swap( style.outside, type ), lx, 0, lz, lrot ); p.y = r3( L.env.heightAt( p.x, p.z ) ); return add( p ); };
	for ( const s of [ - 1, 1 ] ) if ( rnd() < 0.55 ) outside( 'plant', doorX + s * 1.35, doorZ + 0.45, 0 );
	if ( rnd() < 0.6 ) { const s = rnd() < 0.5 ? - 1 : 1; outside( rnd() < 0.7 ? 'woodpile' : 'hay', s * ( W + 0.75 ), Z( 0 ), s * Math.PI / 2 ); }
	return { kind: plan.kind, pieces, x, z, rot, r: Math.hypot( W, D ), hx: W, hz: D, cells: spots, door, beds, missed };

}

// how big a place is: how many houses, the kinds in it (the first ones there for sure), how it's laid out
const SIZES = {
	hamlet: { most: [ 6, 8 ], sure: [ 'barn' ], kinds: [ 'cottage', 'cottage', 'longhouse', 'house', 'shed' ], plans: [ 'ring', 'street' ] },
	village: { most: [ 11, 14 ], sure: [ 'manor', 'barn' ], kinds: [ 'cottage', 'longhouse', 'house', 'house', 'house', 'townhouse', 'shed' ], plans: [ 'ring', 'street', 'cross' ] },
	// (on a mountainside, above the snow line)
	outpost: { most: [ 5, 8 ], sure: [], kinds: [ 'cabin' ], plans: [ 'slope' ] },
	town: { most: [ 18, 24 ], sure: [ 'manor', 'tower', 'manor', 'barn' ], kinds: [ 'cottage', 'longhouse', 'house', 'house', 'townhouse', 'townhouse', 'manor' ], plans: [ 'street', 'cross', 'cross' ] }
};

const segDist = ( px, pz, [ ax, az, bx, bz ] ) => { const dx = bx - ax, dz = bz - az, t = Math.max( 0, Math.min( 1, ( ( px - ax ) * dx + ( pz - az ) * dz ) / ( dx * dx + dz * dz || 1 ) ) ); return Math.hypot( px - ax - dx * t, pz - az - dz * t ); };

/** a village round its well: houses in rings about it, or along a street, or two that cross; stalls, lamps, pens. null
 *  where under two thirds of its houses can stand */
export function buildVillage( env, { x, z, rnd, look = 'meadow', size = 'village', id, layout = pick( rnd, SIZES[ size ].plans ) } ) {

	const style = LOOKS[ look ], dry = style.dry ?? 1.2, slope = layout === 'slope';
	const L = createLayout( env ), Z = SIZES[ size ], most = Z.most[ 0 ] + Math.floor( rnd() * ( Z.most[ 1 ] - Z.most[ 0 ] + 1 ) );
	L.set( new Map() );
	const pieces = [], houses = [], styles = shuffled( rnd, LOOKS[ look ].mats ).slice( 0, style.styles ?? ( size === 'hamlet' ? 2 : 3 ) );
	const ground = ( type, px, pz, rot ) => {

		const p = { type, x: r3( px ), y: 0, z: r3( pz ), rot: r4( wrap( rot ) ) };
		p.y = r3( env.heightAt( p.x, p.z ) );
		// (not on a slope that would leave it in the air or in the ground)
		const [ , , bz, hx, , hz ] = PIECES[ type ].box;
		for ( const [ i, j ] of [ [ 1, 1 ], [ 1, - 1 ], [ - 1, 1 ], [ - 1, - 1 ] ] ) { const [ dx, dz ] = toWorld( p.rot, i * hx, bz + j * hz ); if ( Math.abs( env.heightAt( p.x + dx, p.z + dz ) - p.y ) > 0.3 ) return null; }
		if ( ! L.check( p ).ok ) return null;
		p.id = id();
		L.add( p );
		pieces.push( p );
		return p;

	};
	if ( env.heightAt( x, z ) < env.sea + dry || ! ground( pick( rnd, style.centre ?? [ 'well' ] ), x, z, rnd() * Math.PI ) ) return null;

	// ---- the streets ([ ax, az, bx, bz ]), and the ways from the doors to them: kept clear of houses
	const a0 = rnd() * Math.PI * 2, long = most * ( layout === 'cross' ? 3.6 : 6.5 ), streets = [], ways = [], SQUARE = slope ? 7 : 10;
	const line = ( a, l0, l1 ) => { const c = Math.cos( a ), s = Math.sin( a ); streets.push( [ x + c * l0, z + s * l0, x + c * l1, z + s * l1 ] ); };
	if ( layout === 'street' || layout === 'cross' ) line( a0, - long, long );
	if ( layout === 'cross' ) line( a0 + Math.PI / 2 + ( rnd() - 0.5 ) * 0.5, - long, long );
	const taken = [];
	const fits = ( cells, door ) => {

		if ( cells.some( ( [ cx, cz ] ) => Math.hypot( cx - x, cz - z ) < SQUARE || taken.some( ( [ tx, tz ] ) => Math.hypot( tx - cx, tz - cz ) < 7.2 ) || houses.some( ( h ) => Math.hypot( h.door.x - cx, h.door.z - cz ) < 4.5 )
			|| streets.some( ( w ) => segDist( cx, cz, w ) < 5 ) || ways.some( ( w ) => segDist( cx, cz, w ) < 3.4 ) ) ) return false;
		const way = wayFrom( door );
		return ! taken.some( ( [ tx, tz ] ) => segDist( tx, tz, way ) < 3.4 );

	};
	// from a door: to the nearest point of a street, or the well
	const wayFrom = ( door ) => {

		if ( slope ) return [ door.x, door.z, door.x, door.z ]; // (no paths in the snow)
		let to = [ x, z ], best = streets.length ? Infinity : 0;
		for ( const [ ax, az, bx, bz ] of streets ) { const dx = bx - ax, dz = bz - az, t = Math.max( 0, Math.min( 1, ( ( door.x - ax ) * dx + ( door.z - az ) * dz ) / ( dx * dx + dz * dz ) ) ), q = [ ax + dx * t, az + dz * t ], d = Math.hypot( q[ 0 ] - door.x, q[ 1 ] - door.z ); if ( d < best ) { best = d; to = q; } }
		return [ door.x, door.z, ...to ];

	};
	const build = ( plan, hx, hz, rot ) => {

		const h = buildHouse( L, plan, { x: r3( hx ), z: r3( hz ), rot: r4( wrap( rot ) ), rnd, id, fits } );
		if ( ! h ) return false;
		houses.push( h ); pieces.push( ...h.pieces ); taken.push( ...h.cells ); ways.push( wayFrom( h.door ) );
		return true;

	};
	const kinds = [ ...( style.sure ?? Z.sure ) ];
	while ( kinds.length < most * 2 ) kinds.push( pick( rnd, style.kinds ?? Z.kinds ) );
	for ( const kind of kinds ) {

		if ( houses.length >= most ) break;
		const plan = planHouse( rnd, look, kind, pick( rnd, styles ) );
		const deep = Math.max( ...plan.blocks.map( ( b ) => b.j + b.d ) ) * G / 2, wide = plan.w * G / 2;
		for ( let t = 0; t < ( slope ? 90 : 26 ); t ++ ) {

			// (nearest the middle first, farther out as it fills up)
			const out = Math.min( 1, ( houses.length + 2 + t * 0.35 ) / most );
			if ( slope ) {

				// (its front straight uphill, however the hill lies there)
				const a = rnd() * Math.PI * 2, far = SQUARE + 2 + rnd() * 44, hx = x + Math.cos( a ) * far, hz = z + Math.sin( a ) * far;
				if ( env.heightAt( hx, hz ) < SNOW - 6 ) continue;
				if ( build( plan, hx, hz, Math.atan2( env.heightAt( hx + 6, hz ) - env.heightAt( hx - 6, hz ), env.heightAt( hx, hz + 6 ) - env.heightAt( hx, hz - 6 ) ) ) ) break;

			} else if ( layout === 'ring' ) {

				const a = rnd() * Math.PI * 2, far = SQUARE + 1 + Math.max( deep, wide ) + rnd() * out * ( 14 + most * 2.2 );
				if ( build( plan, x + Math.cos( a ) * far, z + Math.sin( a ) * far, Math.atan2( - Math.cos( a ), - Math.sin( a ) ) + ( rnd() - 0.5 ) * 0.4 ) ) break;

			} else {

				const [ ax, az, bx, bz ] = pick( rnd, streets ), l = Math.hypot( bx - ax, bz - az ), dx = ( bx - ax ) / l, dz = ( bz - az ) / l, u = ( rnd() * 2 - 1 ) * out * l / 2, sg = rnd() < 0.5 ? - 1 : 1, off = deep + 3.4 + rnd() * 2.5;
				if ( build( plan, x + dx * u - dz * sg * off, z + dz * u + dx * sg * off, Math.atan2( dz * sg, - dx * sg ) + ( rnd() - 0.5 ) * 0.08 ) ) break;

			}

		}

	}
	if ( houses.length < ( slope ? 4 : Math.ceil( most * 2 / 3 ) ) ) return null;
	// (a street goes no farther than its last house)
	for ( const w of streets ) {

		const [ ax, az, bx, bz ] = w, l = Math.hypot( bx - ax, bz - az ), dx = ( bx - ax ) / l, dz = ( bz - az ) / l;
		const us = ways.filter( ( q ) => segDist( q[ 2 ], q[ 3 ], w ) < 0.1 ).map( ( q ) => ( q[ 2 ] - x ) * dx + ( q[ 3 ] - z ) * dz ), u0 = Math.min( - 6, ...us ) - 3, u1 = Math.max( 6, ...us ) + 3;
		w.splice( 0, 4, x + dx * u0, z + dz * u0, x + dx * u1, z + dz * u1 );

	}

	// ---- the square: stalls, lamp posts and benches off the ways across it; lamps down the streets
	const lanes = [ ...streets, ...ways ], off = ( px, pz, m ) => lanes.every( ( w ) => segDist( px, pz, w ) > m );
	const ring = ( type, r, count, m ) => { let n = 0; const b = rnd() * Math.PI * 2; for ( let k = 0; k < 24 && n < count; k ++ ) { const a = b + k * Math.PI / 12 * 5, px = x + Math.cos( a ) * r, pz = z + Math.sin( a ) * r; if ( off( px, pz, m ) && ground( type, px, pz, Math.atan2( - Math.cos( a ), - Math.sin( a ) ) ) ) n ++; } };
	if ( ! slope ) ring( 'stall', 7, size === 'hamlet' ? 1 : size === 'village' ? 3 : 5, 1.9 );
	ring( pick( rnd, style.posts ?? [ 'lamppost' ] ), 5.2, 3, 1.1 );
	ring( 'bench', 3.6, 2, 1.35 );
	for ( const [ ax, az, bx, bz ] of streets ) { const l = Math.hypot( bx - ax, bz - az ), dx = ( bx - ax ) / l, dz = ( bz - az ) / l; let sg = 1; for ( let u = 4; u < l; u += 13 ) { const px = ax + dx * u - dz * sg * 2, pz = az + dz * u + dx * sg * 2; if ( Math.hypot( px - x, pz - z ) > 9 && ways.every( ( w ) => segDist( px, pz, w ) > 0.9 ) ) ground( pick( rnd, style.posts ?? [ 'lamppost' ] ), px, pz, Math.atan2( - dx * sg, - dz * sg ) ); sg = - sg; } }

	// ---- the place's own things (snowmen, drying racks, shade cloths …), here and there between the houses
	const clearOf = ( px, pz, m ) => off( px, pz, 1.9 ) && houses.every( ( h ) => Math.hypot( h.door.x - px, h.door.z - pz ) > 2.6 ) && taken.every( ( [ tx, tz ] ) => Math.hypot( tx - px, tz - pz ) > m );
	if ( style.around ) for ( let k = 0, n = 0; k < most * 14 && n < most * 1.6; k ++ ) {

		const h = pick( rnd, houses ), a = rnd() * Math.PI * 2, d = 4.6 + rnd() * 5, px = h.door.x + Math.cos( a ) * d, pz = h.door.z + Math.sin( a ) * d;
		if ( clearOf( px, pz, 4.2 ) && ground( style.around[ n % style.around.length ], px, pz, rnd() * Math.PI * 2 ) ) n ++;

	}
	// ---- by the water: boats drawn up on the sand, pots, someone's chair
	if ( look === 'beach' ) {

		const R = Math.max( ...houses.map( ( h ) => Math.hypot( h.x - x, h.z - z ) ) ) + 50, left = [ 'rowboat', 'rowboat', 'beachchair', 'rowboat', 'crabpot', 'beachchair', 'rodrack', 'rowboat', 'crabpot' ];
		for ( let k = 0; k < 900 && left.length; k ++ ) {

			const a = rnd() * Math.PI * 2, d = 12 + rnd() * R, px = x + Math.cos( a ) * d, pz = z + Math.sin( a ) * d, y = env.heightAt( px, pz ) - env.sea;
			if ( y < 0.35 || y > 1.8 || ! clearOf( px, pz, 5 ) ) continue;
			// (its bow to the water: downhill)
			if ( ground( left[ 0 ], px, pz, Math.atan2( env.heightAt( px - 2, pz ) - env.heightAt( px + 2, pz ), env.heightAt( px, pz - 2 ) - env.heightAt( px, pz + 2 ) ) + ( rnd() - 0.5 ) * 0.5 ) ) left.shift();

		}

	}

	// ---- pens behind some of the houses: fences round some hay, a gap to walk in by
	let pens = 0;
	for ( const h of slope || style.pens === false ? [] : shuffled( rnd, houses ) ) {

		if ( pens >= most / 4 ) break;
		const P = ( lx, lz ) => { const [ dx, dz ] = toWorld( h.rot, lx, lz ); return [ h.x + dx, h.z + dz ]; }, cz = - h.hz - 4.5, [ mx, mz ] = P( 0, cz );
		if ( taken.some( ( [ tx, tz ] ) => Math.hypot( tx - mx, tz - mz ) < 6.4 ) || ! off( mx, mz, 5.5 ) ) continue;
		pens ++;
		for ( const lx of [ - 2, 0, 2 ] ) for ( const s of [ - 1, 1 ] ) if ( ! ( s > 0 && lx === 0 ) ) ground( 'fence', ...P( lx, cz + s * 3 ), h.rot );
		for ( const lz of [ - 2, 0, 2 ] ) for ( const s of [ - 1, 1 ] ) ground( 'fence', ...P( s * 3, cz + lz ), h.rot + Math.PI / 2 );
		ground( 'hay', ...P( - 1.6, cz - 2 ), h.rot + 0.2 );
		if ( rnd() < 0.6 ) ground( 'hay', ...P( 0.4, cz - 2.1 ), h.rot - 0.1 );

	}

	// ---- trodden ground (no grass: world.coverGrass's rectangles): the square, the streets, the ways to the doors
	const paths = slope ? [] : [ 0, 1, 2 ].map( ( k ) => ( { x, z, rot: a0 + k * Math.PI / 6, hx: 5, hz: 5 } ) );
	const street = STREET_OF[ look ][ size === 'hamlet' || size === 'outpost' ? 0 : 1 ];
	const lane = ( [ ax, az, bx, bz ], hx ) => paths.push( { x: ( ax + bx ) / 2, z: ( az + bz ) / 2, rot: Math.atan2( bx - ax, bz - az ), hx, hz: Math.hypot( bx - ax, bz - az ) / 2 } );
	for ( const w of streets ) lane( w, 1.7 );
	if ( ! slope ) for ( const w of ways ) lane( w, 0.75 );
	for ( const p of paths ) p.street = street;
	return { x, z, size, layout, r: Math.max( ...houses.map( ( h ) => Math.hypot( h.x - x, h.z - z ) + h.r ) ), pieces, houses, streets, paths, street };

}

const NAMES = {
	meadow: [ [ 'Alder', 'Amber', 'Birch', 'Bram', 'Clover', 'Elder', 'Fern', 'Hazel', 'Heather', 'Honey', 'Larch', 'Maple', 'Moss', 'Oak', 'Rowan', 'Thistle', 'Willow', 'Wren' ], [ 'brook', 'bury', 'dale', 'field', 'ford', 'ham', 'hollow', 'mead', 'stead', 'ton', 'well', 'wick' ] ],
	desert: [ [ 'Amber', 'Copper', 'Dune', 'Dust', 'Ember', 'Palm', 'Red', 'Saffron', 'Sand', 'Sun' ], [ 'gate', 'haven', 'mesa', 'rest', 'rock', 'spring', 'well', 'wind' ] ],
	snow: [ [ 'Elk', 'Fir', 'Frost', 'Hoar', 'Pine', 'Raven', 'Silver', 'Snow', 'White', 'Winter' ], [ 'cairn', 'crest', 'fell', 'hold', 'peak', 'ridge', 'watch' ] ],
	get peak() { return this.snow; },
	beach: [ [ 'Anchor', 'Coral', 'Drift', 'Gull', 'Heron', 'Pearl', 'Salt', 'Shell', 'Spray', 'Tide' ], [ 'bay', 'cove', 'haven', 'landing', 'port', 'sands', 'wharf' ] ]
};
// what's looked for, in order: where ( 'any': wherever, and it looks as its land does; 'peak': on a mountain, above the
// snow line) and how big. The first: near the spawn. Where the map has no such place (a small one has no desert), anywhere
const PLACES = [ [ 'any', 'village' ], [ 'beach', 'village' ], [ 'snow', 'town' ], [ 'desert', 'town' ], [ 'any', 'town' ], [ 'peak', 'outpost' ], [ 'beach', 'hamlet' ], [ 'snow', 'hamlet' ], [ 'desert', 'village' ], [ 'peak', 'outpost' ] ];

/** the world's villages: the first within a walk of the spawn where the land allows, the rest spread over the map, some
 *  of them in the desert, by the water and up in the snow where there is any */
export function findVillages( { seed, half, sea, spawn, heightAt, bioAt, coldAt = () => 0, env, count = Math.round( 4.6 * Math.sqrt( half / 2048 ) ) } ) {

	const R = cellRandom( seed ), out = [], names = new Set(), T = Math.PI * 2;
	const inside = ( x, z ) => Math.abs( x ) < half - 120 && Math.abs( z ) < half - 120;
	// (by the water: some of it within 140 m, the land low)
	const byWater = ( x, z, h ) => {

		if ( h > sea + 9 ) return false;
		let wet = 0;
		for ( let k = 0; k < 12; k ++ ) for ( const r of [ 60, 100, 140 ] ) if ( heightAt( x + Math.cos( k / 12 * T ) * r, z + Math.sin( k / 12 * T ) * r ) < sea - 0.5 ) wet ++;
		return wet >= 3;

	};
	const lookAt = ( x, z, h ) => ( h > SNOW || coldAt( x, z ) > 0.6 ? 'snow' : bioAt( x, z, 0 ) > 0.5 ? 'desert' : byWater( x, z, h ) ? 'beach' : 'meadow' );
	// (rough: level, dry land without too many trees, over 34 m around)
	const level = ( x, z, h ) => {

		if ( h < sea + 1.6 || bioAt( x, z, 1 ) > 0.45 ) return false;
		let trees = 0;
		for ( const [ r, n, most ] of [ [ 12, 6, 1.6 ], [ 24, 8, 3 ], [ 34, 10, 4.5 ] ] ) for ( let k = 0; k < n; k ++ ) {

			const px = x + Math.cos( k / n * T ) * r, pz = z + Math.sin( k / n * T ) * r, y = heightAt( px, pz );
			// (a shore: the far side may be under water)
			if ( Math.abs( y - h ) > most || ( r < 30 && y < sea + 1 ) ) return false;
			trees += bioAt( px, pz, 1 );

		}
		return trees / 24 < 0.45;

	};
	// (rough, up in the snow: how many cabins could stand around)
	const gentle = ( x, z, r = 5 ) => Math.hypot( heightAt( x + r, z ) - heightAt( x - r, z ), heightAt( x, z + r ) - heightAt( x, z - r ) ) / ( 2 * r );
	const ledges = ( x, z ) => {

		let n = 0;
		if ( gentle( x, z, 2 ) < 0.3 ) for ( let k = 0; k < 40; k ++ ) { const r = 10 + ( k % 4 ) * 11, a = k * 2.4, px = x + Math.cos( a ) * r, pz = z + Math.sin( a ) * r; if ( heightAt( px, pz ) > SNOW - 4 && gentle( px, pz ) < 0.36 ) n ++; }
		return n;

	};
	let v = 0;
	const tryAt = ( x, z, size, look ) => {

		const n = out.length, rnd = R.at( 7001 + v ++, Math.round( x ), Math.round( z ) );
		// (the generator is one stream at a time: this village's own copy)
		const own = cellRandom( Math.floor( rnd() * 0x7fffffff ) ).at( 1, 0, 0 );
		let next = VILLAGE_ID + n * 10000;
		const V = buildVillage( env, { x: r3( x ), z: r3( z ), rnd: own, look, size, id: () => next ++ } );
		if ( ! V ) return false;
		let name;
		do name = pick( own, NAMES[ look ][ 0 ] ) + pick( own, NAMES[ look ][ 1 ] ); while ( names.has( name ) );
		names.add( name );
		out.push( { ...V, name, look } );
		return true;

	};
	const far = ( x, z ) => out.every( ( o ) => Math.hypot( o.x - x, o.z - z ) >= 700 );
	const spots = ( salt, n, at ) => { const r = R.at( salt, 0, 0 ); return Array.from( { length: n }, () => at( r ) ); };
	const anywhere = ( r ) => [ ( r() * 2 - 1 ) * half, ( r() * 2 - 1 ) * half ];
	// (bigger places want more level ground: after a third of the tries, one size down)
	const DOWN = { town: 'village', village: 'hamlet', hamlet: 'hamlet', outpost: 'outpost' };
	const one = ( list, where, size, tries ) => {

		let t = 0;
		for ( const [ x, z ] of list ) {

			if ( t >= tries * 3 ) break;
			if ( ! inside( x, z ) || ! far( x, z ) ) continue;
			const h = heightAt( x, z );
			if ( where === 'peak' ? h < SNOW : h > SNOW || ! level( x, z, h ) ) continue;
			const look = where === 'peak' ? 'peak' : lookAt( x, z, h );
			if ( where !== 'any' && look !== where ) continue;
			let s = size;
			for ( let k = 0; k < Math.floor( t / tries ); k ++ ) s = DOWN[ s ];
			t ++;
			if ( tryAt( x, z, s, look ) ) return true;

		}
		return false;

	};
	// (the snow's: the best of many, by how much gentle slope is around)
	let peaks = null;
	const snowy = () => peaks ??= spots( 7300, 40000, anywhere ).filter( ( [ x, z ] ) => inside( x, z ) && heightAt( x, z ) > SNOW + 3 ).map( ( [ x, z ] ) => [ x, z, ledges( x, z ) ] ).filter( ( s ) => s[ 2 ] >= 6 ).sort( ( a, b ) => b[ 2 ] - a[ 2 ] || a[ 0 ] - b[ 0 ] );
	// (the cold country's: enough of the map's spots looked at to find it, on the biggest maps too)
	const cold = () => spots( 7400, 24000, anywhere ).filter( ( [ x, z ] ) => coldAt( x, z ) > 0.6 );
	const near = spots( 7100, 1500, ( r ) => { const a = r() * T, d = 160 + r() * 640; return [ spawn.x + Math.cos( a ) * d, spawn.z + Math.sin( a ) * d ]; } ), all = spots( 7200, 9000, anywhere );
	if ( count > 0 ) one( near, 'any', 'village', 10 );
	for ( let k = out.length ? 1 : 0; k < count; k ++ ) {

		const [ where, size ] = PLACES[ k % PLACES.length ];
		if ( ! one( where === 'peak' ? snowy() : where === 'snow' ? cold() : all, where, size, 10 ) && where !== 'any' ) one( all, 'any', size === 'outpost' ? 'hamlet' : size, 8 );

	}
	return out;

}

/** the village ( findVillages' ) at a point, or null (m: that much further out counts too) */
export const villageAt = ( villages, x, z, m = 0 ) => villages.find( ( v ) => Math.hypot( v.x - x, v.z - z ) < v.r + m ) ?? null;
