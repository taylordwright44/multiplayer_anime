// What players change in the world, shared (part of the simulation, sim.js): the buildings (building.js's pieces)
// and the trees and rocks cut down (they grow back after a while, as the barrels come back). Whoever runs the world
// decides (a piece built where it may go, a tree's last blow); everyone gets it in the snapshots and draws it.
//
//   const ws = createWorldState( { layout, node( key ) → { kind: 'tree' | 'rock', x, z, r, hp } | null } )
//   ws.act( from, act, tick )      (the authority) build / unbuild / restyle / harvest / give: true if the world changed
//   ws.step( tick )                (the authority) trees and rocks grown back when their time comes
//   ws.hurtPiece( id, dmg, tick )  (the authority) a piece damaged (creatures): broken at 0, and what it held falls
//   ws.pack( full, tick )          into snapshots (full: everything; else only after a change, and the events)
//   ws.apply( p, takeover )        from snapshots
//   ws.save( tick ) / ws.load( data, tick )   the save file's part (save.js)
//   ws.setBase( pieces )           what stands there from the seed (houses.js: the villages), the same on every machine:
//                                  snapshots carry only what differs from it. A world saved before there were any
//                                  (or under other rules) keeps its own: ws.load, ws.apply
//   ws.pieces (Map id → piece), ws.cut (Map key → the tick it grows back), ws.version (changes when either does),
//   ws.events: [ { n, k: 'fell' | 'smash' | 'wreck' | 'refund', … } ] (everyone sees each once, by n: game.js)

import { PIECES, PIECE_TYPES, MATS, MAT_TYPES, matOf, costOf as pieceCost, hpOf } from '../game/building.js';
import { ITEMS } from '../game/inventory.js';
import { VILLAGE_ID } from '../game/houses.js';

const HZ = 60;
const BASE_V = 6; // (the villages' making, houses.js: one more whenever it changes — a world saved under another keeps its pieces as its own)
export const REGROW = { tree: 180 * HZ, rock: 240 * HZ }; // ticks: a tree back after 3 minutes, a rock after 4
const LATER = 30 * HZ; // (built over, or someone standing there: tried again this much later)
const EVENT_KEEP = 3 * HZ;
const CHANGED_KEEP = 3 * HZ; // (deltas carry the whole state this long after a change: a lost one is made good)

const r3 = ( v ) => Math.round( v * 1000 ) / 1000, r4 = ( v ) => Math.round( v * 1e4 ) / 1e4;
const packPiece = ( p ) => [ p.id, PIECE_TYPES.indexOf( p.type ), r3( p.x ), r3( p.y ), r3( p.z ), r4( p.rot ), p.b === undefined ? null : r3( p.b ), Math.round( p.hp ), MAT_TYPES.indexOf( matOf( p ) ), p.open ? 1 : 0 ];
const unpackPiece = ( a ) => {

	const [ id, t, x, y, z, rot, b, hp, m, open ] = a, type = PIECE_TYPES[ t ], mat = MAT_TYPES[ m ] ?? 'wood';
	if ( ! type || ! [ id, x, y, z, rot ].every( Number.isFinite ) ) return null;
	return { id, type, x, y, z, rot, ...( Number.isFinite( b ) ? { b } : {} ), hp: Number.isFinite( hp ) ? hp : hpOf( type, mat ), ...( mat !== 'wood' ? { mat } : {} ), ...( open ? { open: true } : {} ) };

};

export function createWorldState( { layout, node } ) {

	const ws = { pieces: new Map(), cut: new Map(), version: 0, events: [], nextId: 1 };
	let base = new Map(), baseOn = false; // (the seed's pieces, by id — an unchanged one is the very object in ws.pieces; whether this world has them)
	const NONE = new Map();
	const theBase = () => ( baseOn ? base : NONE );
	ws.setBase = ( list ) => {

		base = new Map( list.map( ( p ) => [ p.id, { ...p, hp: hpOf( p.type, matOf( p ) ) } ] ) );
		baseOn = base.size > 0;
		for ( const p of base.values() ) ws.pieces.set( p.id, p );
		ws.version ++;
		layout.set( ws.pieces );

	};
	Object.defineProperty( ws, 'hasBase', { get: () => baseOn } );
	const nextFree = () => { let n = ws.nextId; for ( const i of ws.pieces.keys() ) if ( i < VILLAGE_ID && i >= n ) n = i + 1; return n; };
	const hp = new Map(); // (the authority) trees and rocks being cut: key → hit points left
	let seq = 0, changedTick = - Infinity, tickNow = 0, dirty = false;
	const changed = ( tick ) => { ws.version ++; changedTick = tick; dirty = true; layout.set( ws.pieces ); };
	const event = ( tick, e ) => { ws.events.push( { n: ++ seq, at: tick, ...e } ); };
	/** (the authority) whether the world changed since last asked: sim.js sends it reliably then */
	ws.takeDirty = () => { const d = dirty; dirty = false; return d; };

	const removeFalling = ( id, tick ) => {

		const gone = layout.fallsWithout( id ).map( ( i ) => ws.pieces.get( i ) ).filter( Boolean );
		for ( const p of gone ) ws.pieces.delete( p.id );
		changed( tick );
		return gone;

	};
	const wreck = ( gone, tick ) => event( tick, { k: 'wreck', at3: gone.map( ( p ) => [ r3( p.x ), r3( p.y ), r3( p.z ), PIECE_TYPES.indexOf( p.type ) ] ) } );
	const costOf = ( list ) => {

		const out = {};
		for ( const p of list ) for ( const [ k, v ] of Object.entries( pieceCost( p.type, matOf( p ) ) ) ) out[ k ] = ( out[ k ] ?? 0 ) + v;
		return out;

	};

	ws.act = ( from, act, tick ) => {

		tickNow = tick;
		switch ( act?.type ) {

			case 'build': { // a piece: { p: { type, x, y, z, rot, b?, mat? } } — paid for by whoever asked; given back if it can't go there

				const q = act.p, mat = matOf( q ), p = q && { type: q.type, x: + q.x, y: + q.y, z: + q.z, rot: + q.rot, ...( Number.isFinite( q.b ) ? { b: + q.b } : {} ), ...( mat !== 'wood' ? { mat } : {} ) };
				const ok = p && PIECES[ p.type ] && layout.check( p ).ok;
				if ( ! ok ) { if ( p && PIECES[ p.type ] ) event( tick, { k: 'refund', to: from, items: pieceCost( p.type, mat ) } ); return false; }
				const piece = { ...p, x: r3( p.x ), y: r3( p.y ), z: r3( p.z ), rot: r4( p.rot ), ...( p.b !== undefined ? { b: r3( p.b ) } : {} ), id: ws.nextId ++, hp: hpOf( p.type, mat ) };
				ws.pieces.set( piece.id, piece );
				changed( tick );
				return true;

			}

			case 'unbuild': { // a piece taken down: { id } — it and what it held up come down; whoever did it gets them back

				if ( ! ws.pieces.has( act.id ) ) return false;
				const gone = removeFalling( act.id, tick );
				event( tick, { k: 'refund', to: from, items: costOf( gone ) } );
				wreck( gone, tick );
				return true;

			}

			case 'restyle': { // a piece made of something else: { id, mat } — the new paid for by whoever asked; the old given back

				const p = ws.pieces.get( act.id ), mat = MATS[ act.mat ] ? act.mat : null;
				if ( ! p || ! mat || matOf( p ) === mat ) { if ( mat && p ) event( tick, { k: 'refund', to: from, items: pieceCost( p.type, mat ) } ); return false; }
				event( tick, { k: 'refund', to: from, items: pieceCost( p.type, matOf( p ) ) } );
				// (a new object: what's drawn compares them)
				const q = { ...p, hp: Math.max( 1, Math.round( p.hp / hpOf( p.type, matOf( p ) ) * hpOf( p.type, mat ) ) ) };
				if ( mat === 'wood' ) delete q.mat; else q.mat = mat;
				ws.pieces.set( q.id, q );
				changed( tick );
				return true;

			}

			case 'door': { // a door opened or shut: { id, open? (wanted; none: the other way) }

				const p = ws.pieces.get( act.id );
				if ( ! p || p.type !== 'door' ) return false;
				const open = typeof act.open === 'boolean' ? act.open : ! p.open;
				if ( !! p.open === open ) return false;
				const q = { ...p };
				if ( open ) q.open = true; else delete q.open;
				ws.pieces.set( q.id, q );
				changed( tick );
				return true;

			}

			case 'give': { // (a cheat: sim.js checks) items for a player: { to, items: { log: n, … } }

				const items = {};
				for ( const [ k, n ] of Object.entries( act.items ?? {} ) ) if ( ITEMS[ k ] && Number.isFinite( n ) && n > 0 ) items[ k ] = Math.min( 99999, Math.floor( n ) );
				if ( typeof act.to !== 'string' || ! Object.keys( items ).length ) return false;
				event( tick, { k: 'refund', to: act.to, items } );
				return false;

			}

			case 'harvest': { // a blow on a tree or a rock: { key, dmg, dir: [ x, z ] } — down at no hit points left; fell: 1 (a
				// tree cut through or a rock broken at once: the Crescent Wave, the Fissure — game.js) — all it has left

				const n = typeof act.key === 'string' ? node( act.key ) : null;
				if ( ! n || ws.cut.has( act.key ) || ! Number.isFinite( act.dmg ) ) return false;
				const left = act.fell === 1 ? 0 : ( hp.get( act.key ) ?? n.hp ) - Math.min( 60, Math.max( 0, act.dmg ) );
				if ( left > 0 ) { hp.set( act.key, left ); return false; }
				hp.delete( act.key );
				ws.cut.set( act.key, tick + REGROW[ n.kind ] );
				const dir = Array.isArray( act.dir ) && act.dir.length === 2 && act.dir.every( Number.isFinite ) ? act.dir.map( r3 ) : [ 0, 1 ];
				event( tick, { k: n.kind === 'tree' ? 'fell' : 'smash', key: act.key, dir } );
				changed( tick );
				return true;

			}

		}
		return false;

	};

	ws.hurtPiece = ( id, dmg, tick ) => {

		const p = ws.pieces.get( id );
		if ( ! p || ! Number.isFinite( dmg ) ) return false;
		const left = p.hp - Math.max( 0, dmg );
		if ( left > 0 ) { ws.pieces.set( id, { ...p, hp: left } ); changed( tick ); return true; }
		wreck( removeFalling( id, tick ), tick );
		return true;

	};

	ws.step = ( tick ) => {

		tickNow = tick;
		if ( ws.events.length && ws.events[ 0 ].at < tick - EVENT_KEEP ) ws.events = ws.events.filter( ( e ) => e.at >= tick - EVENT_KEEP );
		if ( tick % 30 !== 0 || ! ws.cut.size ) return;
		let grew = false;
		for ( const [ key, at ] of ws.cut ) {

			if ( at > tick ) continue;
			const n = node( key );
			// (not into a building: later)
			if ( n && layout.covers( n.x, n.z, n.r ) ) { ws.cut.set( key, tick + LATER ); continue; }
			ws.cut.delete( key );
			grew = true;

		}
		if ( grew ) changed( tick );

	};

	// ---------------------------------------------------------------- snapshots
	ws.pack = ( full, tick = tickNow ) => {

		const out = { v: ws.version, next: ws.nextId, seq };
		if ( ws.events.length ) out.ev = ws.events;
		if ( full || tick - changedTick < CHANGED_KEEP ) {

			// (b: this world has the seed's pieces — those as they were aren't sent; g: the ones gone)
			const from = theBase();
			out.p = [];
			for ( const p of ws.pieces.values() ) if ( from.get( p.id ) !== p ) out.p.push( packPiece( p ) );
			if ( baseOn ) { out.b = BASE_V; out.g = [ ...from.keys() ].filter( ( id ) => ! ws.pieces.has( id ) ); }
			out.c = [ ...ws.cut ];

		} else if ( ! out.ev ) return null;
		return out;

	};

	ws.apply = ( s, takeover = false ) => {

		if ( ! s ) return;
		ws.nextId = Math.max( ws.nextId, s.next ?? 1 );
		seq = Math.max( seq, s.seq ?? 0 );
		ws.events = Array.isArray( s.ev ) ? s.ev : [];
		if ( ! Array.isArray( s.p ) || ! Array.isArray( s.c ) || ( s.v === ws.version && ! takeover ) ) return;
		baseOn = s.b === BASE_V && base.size > 0;
		ws.pieces = new Map( theBase() );
		if ( Array.isArray( s.g ) ) for ( const id of s.g ) ws.pieces.delete( id );
		for ( const a of s.p ) { const p = unpackPiece( a ); if ( p ) ws.pieces.set( p.id, p ); }
		ws.cut = new Map( s.c.filter( ( e ) => Array.isArray( e ) && typeof e[ 0 ] === 'string' && Number.isFinite( e[ 1 ] ) ) );
		ws.version = s.v ?? ws.version + 1;
		hp.clear();
		layout.set( ws.pieces );

	};

	// ---------------------------------------------------------------- the save file
	// (every piece, the seed's too: a save stands on its own, should the villages be made differently one day)
	ws.save = ( tick ) => ( { ...( baseOn ? { base: BASE_V } : {} ), pieces: [ ...ws.pieces.values() ].map( packPiece ), cut: [ ...ws.cut ].map( ( [ k, at ] ) => [ k, Math.max( 0, at - tick ) ] ), nextId: ws.nextId } );
	ws.load = ( data, tick ) => {

		if ( ! data ) return;
		baseOn = data.base === BASE_V && base.size > 0;
		const from = theBase(), same = ( p, q ) => q && JSON.stringify( packPiece( p ) ) === JSON.stringify( packPiece( q ) );
		ws.pieces = new Map();
		for ( const a of data.pieces ?? [] ) { const p = Array.isArray( a ) ? unpackPiece( a ) : null; if ( p ) ws.pieces.set( p.id, same( p, from.get( p.id ) ) ? from.get( p.id ) : p ); }
		ws.cut = new Map( ( data.cut ?? [] ).filter( ( e ) => Array.isArray( e ) && typeof e[ 0 ] === 'string' && Number.isFinite( e[ 1 ] ) ).map( ( [ k, left ] ) => [ k, tick + left ] ) );
		ws.nextId = Math.max( ws.nextId, data.nextId ?? 1 );
		ws.nextId = nextFree();
		changed( tick );

	};

	layout.set( ws.pieces );
	return ws;

}
