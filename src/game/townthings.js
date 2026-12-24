// The things lying about a village: barrels to slash, crates to shove, stacked by the houses, and balls on the
// square — ordinary bodies of the shared world (sim.js). Where each belongs follows from the seed (thingsOf); whoever
// runs the world puts a village's there as somebody comes near and takes them away once nobody is (createTownThings),
// so a map of villages costs no more than the one or two with someone in. No three.js.
//
//   thingsOf( village, { seed, heightAt } )   → [ { desc, p: [ x, y, z ] (its middle) } ]
//   const T = createTownThings( { sim, villages, seed, heightAt } )
//   T.step( players )                         a few times a second, running the world: [ { x, z } ]

import { boxesOf, toLocal } from './building.js';
import { cellRandom } from '../engine/scatter.js';

const NEAR = 150, FAR = 230; // m from a village's edge: put there, taken away
const A_STEP = 2; // (put there at most this many at a time: each lands on ground made for it)
const CRATE = 0.7, BIG = 1.1, BARREL = [ 0.36, 0.95 ], BALL = 0.3;
const HOW_MANY = { outpost: [ 2, 0 ], hamlet: [ 3, 1 ], village: [ 5, 2 ], town: [ 7, 3 ] }; // [ piles, balls ]

const segDist = ( x, z, [ ax, az, bx, bz ] ) => { const dx = bx - ax, dz = bz - az, t = Math.max( 0, Math.min( 1, ( ( x - ax ) * dx + ( z - az ) * dz ) / ( dx * dx + dz * dz || 1 ) ) ); return Math.hypot( x - ax - dx * t, z - az - dz * t ); };

export function thingsOf( v, { seed, heightAt } ) {

	const rnd = cellRandom( seed ).at( 8101, Math.round( v.x ), Math.round( v.z ) ), out = [], used = [];
	const boxes = v.pieces.flatMap( ( p ) => boxesOf( p ) );
	// (how far it is from the nearest solid thing standing on the ground there)
	const gap = ( x, z, y ) => {

		let best = Infinity;
		for ( const b of boxes ) {

			if ( Math.abs( b.c[ 0 ] - x ) > 6 || Math.abs( b.c[ 2 ] - z ) > 6 || b.c[ 1 ] - b.h[ 1 ] > y + 1.6 || b.c[ 1 ] + b.h[ 1 ] < y - 0.2 ) continue;
			const [ lx, lz ] = toLocal( b.rot, x - b.c[ 0 ], z - b.c[ 2 ] );
			best = Math.min( best, Math.hypot( Math.max( 0, Math.abs( lx ) - b.h[ 0 ] ), Math.max( 0, Math.abs( lz ) - b.h[ 2 ] ) ) );

		}
		return best;

	};
	const level = ( x, z, r ) => { const h = heightAt( x, z ); return [ [ r, 0 ], [ - r, 0 ], [ 0, r ], [ 0, - r ] ].every( ( [ a, b ] ) => Math.abs( heightAt( x + a, z + b ) - h ) < 0.22 * r + 0.05 ); };
	// (not where people walk: the streets, the ways to the doors)
	const lanes = v.paths.filter( ( p ) => p.hx < 4 ).map( ( p ) => { const s = Math.sin( p.rot ) * p.hz, c = Math.cos( p.rot ) * p.hz; return [ [ p.x - s, p.z - c, p.x + s, p.z + c ], p.hx ]; } );
	const offLanes = ( x, z, r ) => lanes.every( ( [ l, w ] ) => segDist( x, z, l ) > w + r );
	const fits = ( x, z, r ) => used.every( ( u ) => Math.hypot( u[ 0 ] - x, u[ 1 ] - z ) > u[ 2 ] + r + 0.06 ) && gap( x, z, heightAt( x, z ) ) > r + 0.12 && level( x, z, r );
	const put = ( desc, x, z, r, y = 0 ) => { if ( ! y ) used.push( [ x, z, r ] ); out.push( { desc, p: [ x, heightAt( x, z ) + y + ( desc.shape === 'box' ? desc.size[ 0 ] / 2 : desc.shape === 'ball' ? desc.size[ 0 ] : desc.size[ 1 ] / 2 ) + 0.02, z ].map( ( n ) => Math.round( n * 1000 ) / 1000 ) } ); };
	const crate = ( s ) => ( { shape: 'box', size: [ s, s, s ], mass: Math.round( 25 * s ** 3 / 0.343 ) } );
	const barrel = () => ( { shape: 'cylinder', size: [ ...BARREL ], mass: 30, kind: 'barrel' } );

	const [ piles, balls ] = HOW_MANY[ v.size ] ?? HOW_MANY.village;
	for ( let n = 0, tries = 0; n < piles && tries < 500; tries ++ ) {

		// (by a house: a spot just off one of its walls)
		const h = v.houses[ Math.floor( rnd() * v.houses.length ) ], a = rnd() * Math.PI * 2, d = h.r * ( 0.6 + 0.6 * rnd() ), x = h.x + Math.cos( a ) * d, z = h.z + Math.sin( a ) * d;
		const g = gap( x, z, heightAt( x, z ) );
		if ( g < 0.55 || g > 1.1 || ! offLanes( x, z, 0.9 ) || used.some( ( u ) => Math.hypot( u[ 0 ] - x, u[ 1 ] - z ) < 6 ) || ! fits( x, z, 0.4 ) ) continue;
		const kind = n % 3; // barrels; crates; some of both
		const spots = [ [ x, z ] ], a1 = rnd() * Math.PI * 2;
		for ( let k = 0; k < 10 && spots.length < 3; k ++ ) { const b = a1 + k * 0.63, sx = x + Math.cos( b ) * 0.92, sz = z + Math.sin( b ) * 0.92; if ( offLanes( sx, sz, 0.4 ) && spots.every( ( [ px, pz ] ) => Math.hypot( px - sx, pz - sz ) > 0.9 ) && fits( sx, sz, 0.4 ) ) spots.push( [ sx, sz ] ); }
		if ( spots.length < 2 ) continue;
		if ( kind === 1 && g > 0.8 && rnd() < 0.4 ) put( crate( BIG ), x, z, 0.62 );
		else for ( const [ k, [ sx, sz ] ] of spots.entries() ) {

			if ( kind === 0 || ( kind === 2 && k > 0 ) ) { put( barrel(), sx, sz, 0.36 ); continue; }
			put( crate( CRATE ), sx, sz, 0.4 );
			if ( k === 0 ) put( crate( CRATE ), sx, sz, 0.4, CRATE + 0.01 );

		}
		n ++;

	}
	for ( let n = 0, tries = 0; n < balls && tries < 200; tries ++ ) {

		const a = rnd() * Math.PI * 2, d = 4 + rnd() * 9, x = v.x + Math.cos( a ) * d, z = v.z + Math.sin( a ) * d;
		if ( ! fits( x, z, BALL + 0.3 ) ) continue;
		put( { shape: 'ball', size: [ BALL ], mass: 6 }, x, z, BALL );
		n ++;

	}
	return out;

}

export function createTownThings( { sim, villages, seed, heightAt } ) {

	const made = new Map(); // village → its things, worked out when first needed
	const things = ( v, i ) => { let t = made.get( v ); if ( ! t ) made.set( v, t = thingsOf( v, { seed, heightAt } ).map( ( o, k ) => ( { p: o.p, desc: { ...o.desc, town: `${ i }:${ k }`, ...( o.desc.kind === 'barrel' ? { home: o.p } : {} ) } } ) ) ); return t; };
	return {

		things,
		step( players ) {

			const list = villages();
			const near = ( v, m ) => players.some( ( p ) => Math.hypot( p.x - v.x, p.z - v.z ) < v.r + m );
			const there = new Set();
			// (gone: nobody by its village, nor by the thing itself — carried off, say)
			for ( const b of [ ...sim.bodies.values() ] ) {

				if ( ! b.desc.town ) continue;
				const v = list[ parseInt( b.desc.town ) ];
				if ( ( ! v || ! near( v, FAR ) ) && ! players.some( ( p ) => Math.hypot( p.x - b.s[ 0 ], p.z - b.s[ 2 ] ) < NEAR ) ) sim.removeBody( b.id );
				else there.add( b.desc.town );

			}
			sim.dropRespawns( ( d ) => d.town && ! near( list[ parseInt( d.town ) ] ?? { x: Infinity, z: 0, r: 0 }, FAR ) );
			let left = A_STEP;
			for ( const [ i, v ] of list.entries() ) if ( near( v, NEAR ) ) for ( const t of things( v, i ) ) {

				if ( there.has( t.desc.town ) || sim.comesBack( ( d ) => d.town === t.desc.town ) ) continue;
				if ( left -- <= 0 ) return;
				sim.addBody( { ...t.desc }, [ ...t.p, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0 ] );

			}

		}
	};

}
