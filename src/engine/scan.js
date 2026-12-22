// What grows and stands in a band of the walkable world (rows z0 ≤ z < z1 of each scatter grid), worked out in a
// generation worker (gen-worker.js 'scan') from the grid there (grid.js): trees, bushes and cacti (7 m cells), rocks
// (16 m), stone lanterns (56 m) and the places a bridge could go (36 m: world.js picks them, in order, and drops what
// stands on one). Every cell draws its own random numbers (scatter.js cellRandom), so a band comes out the same
// whichever worker makes it — and every machine makes the same world.
//
// plants: 9 numbers each — type (0 broadleaf, 1 conifer, 2 bush, 3 cactus), v (variant; a bush's kind), fk (its kind
// in forest.js, 255: none), x, y, z, s, rot, hue. rocks: 6 — x, y, z, s, rot, hue. lanterns: 5 — x, y, z, s, rot.
// bridges: [ x, z, a, span, mid, y ] each (the narrowest crossing found from that cell). mid: the band's rows of
// the coarser whole-world grid (h, rgba, bio at every `mid` m).

import { cellRandom } from './scatter.js';
import { createNoise3 } from './lib/noise.js';
import { SEA } from './terrain-gen.js';

const smooth = ( x, a, b ) => x <= a ? 0 : x >= b ? 1 : ( ( x - a ) / ( b - a ) ) ** 2 * ( 3 - 2 * ( x - a ) / ( b - a ) );

export function scanBand( { G, seed, half, cell, keepOut = [], pack = null, z0, z1, mid } ) {

	const { heightAt, bioAt } = G;
	const kept = ( x, z, d ) => ! keepOut.some( ( [ x0, zz0, x1, zz1 ] ) => x > x0 - d && x < x1 + d && z > zz0 - d && z < zz1 + d );
	const cr = cellRandom( seed ), noise = createNoise3( seed + 17 );
	// the rows of a grid starting at a (m), every step m, whose start lies in the band
	const rows = ( a, step, end ) => { const j0 = Math.max( 0, Math.ceil( ( z0 - a ) / step ) ), j1 = Math.min( Math.ceil( ( end - a ) / step ), Math.ceil( ( z1 - a ) / step ) ); return [ j0, j1 ]; };

	// ---- trees, bushes, cacti
	const nb = pack ? pack.nb : 4, nbush = pack ? pack.nbush : 0;
	const fkOf = ( type, v ) => type === 0 ? v % nb : type === 1 ? nb + nbush + v % 2 : type === 2 && v < nbush ? nb + v : 255;
	const plants = [];
	const TS = 7, NTS = Math.ceil( ( 2 * half - 8 ) / TS );
	{

		const [ ja, jb ] = rows( - half + 4, TS, half - 4 );
		for ( let j = ja; j < jb; j ++ ) for ( let i = 0; i < NTS; i ++ ) {

			const gx = - half + 4 + i * TS, gz = - half + 4 + j * TS, rnd = cr.at( 17, i, j );
			const x = gx + ( rnd() - 0.5 ) * TS * 0.9, z = gz + ( rnd() - 0.5 ) * TS * 0.9, r = rnd(), r2 = rnd();
			const tree = bioAt( x, z, 1 ), dry = bioAt( x, z, 0 );
			if ( Math.hypot( x, z - 6 ) < 26 || ! kept( x, z, 4 ) ) continue;
			const s1 = rnd(), rot = rnd() * Math.PI * 2, hue = rnd(), v = Math.floor( rnd() * 256 );
			if ( r < tree * 0.92 ) {

				const y = heightAt( x, z );
				const coniferP = smooth( y, 70, 200 ) * 0.9 + ( noise( x / 260, 1.1, z / 260 ) > 0.15 ? 0.45 : 0.05 );
				const type = r2 < coniferP ? 1 : 0;
				plants.push( type, v, fkOf( type, v ), x, y, z, 0.75 + s1 * 0.6, rot, hue );

			} else if ( pack && dry < 0.4 && r < tree * 1.12 + 0.03 * bioAt( x, z, 2 ) ) {

				// bushes (the pack's): along the forests' edges and under them, a few out in the meadows
				const y = heightAt( x, z );
				if ( y < SEA + 1.5 ) continue;
				const kind = r2 < 0.55 ? 0 : 1;
				plants.push( 2, kind, fkOf( 2, kind ), x, y, z, 0.75 + s1 * 0.55, rot, hue );

			} else if ( dry > 0.5 && r > 1 - dry * 0.035 ) {

				const y = heightAt( x, z );
				if ( y < SEA + 2 ) continue;
				plants.push( 3, v, 255, x, y, z, 0.7 + s1 * 0.7, rot, hue );

			}

		}

	}

	// ---- rocks and boulders: more in the mountains and the dry country
	const rocks = [];
	{

		const NRS = Math.ceil( ( 2 * half - 8 ) / 16 ), [ ja, jb ] = rows( - half + 4, 16, half - 4 );
		for ( let j = ja; j < jb; j ++ ) for ( let i = 0; i < NRS; i ++ ) {

			const gx = - half + 4 + i * 16, gz = - half + 4 + j * 16, rnd = cr.at( 29, i, j );
			const x = gx + ( rnd() - 0.5 ) * 15, z = gz + ( rnd() - 0.5 ) * 15, r = rnd(), rocky = bioAt( x, z, 3 ), s1 = rnd(), rot = rnd() * Math.PI * 2, hue = rnd();
			if ( r > 0.05 + rocky * 0.45 || Math.hypot( x, z - 6 ) < 14 || ! kept( x, z, 3 ) ) continue;
			const s = 0.4 + Math.pow( s1, 3 ) * ( 2.4 + rocky * 5 );
			const y = heightAt( x, z );
			if ( y < SEA - 1 ) continue;
			rocks.push( x, y, z, s, rot, hue );

		}

	}

	// ---- the pack's props: stone lanterns now and then in the meadows near the forests (sometimes a pair), and the
	// places a bridge could cross the narrowest water — a lake's neck (water on both sides of the crossing), up to
	// 90 m, between banks of about one height
	const lanterns = [], bridges = [];
	if ( pack ) {

		const flat = ( x, z, d ) => Math.abs( heightAt( x + d, z ) - heightAt( x - d, z ) ) + Math.abs( heightAt( x, z + d ) - heightAt( x, z - d ) );
		{

			const NL = Math.ceil( ( 2 * half - 80 ) / 56 ), [ ja, jb ] = rows( - half + 40, 56, half - 40 );
			for ( let j = ja; j < jb; j ++ ) for ( let i = 0; i < NL; i ++ ) {

				const gx = - half + 40 + i * 56, gz = - half + 40 + j * 56, lr = cr.at( 501, i, j );
				const x = gx + ( lr() - 0.5 ) * 40, z = gz + ( lr() - 0.5 ) * 40, pick = lr(), rot = lr() * Math.PI * 2, s = 0.9 + lr() * 0.25, pair = lr(), s2 = 0.9 + lr() * 0.25;
				const tr = bioAt( x, z, 1 ), gr = bioAt( x, z, 2 );
				if ( pick > 0.07 * gr * ( tr > 0.12 && tr < 0.7 ? 1.6 : 0.3 ) ) continue;
				const y = heightAt( x, z );
				if ( y < SEA + 2 || flat( x, z, 1 ) > 0.5 || ! kept( x, z, 3 ) || Math.hypot( x, z - 6 ) < 20 ) continue;
				lanterns.push( x, y, z, s, rot );
				if ( pair < 0.4 ) {

					const x2 = x + Math.cos( rot ) * 3.2, z2 = z + Math.sin( rot ) * 3.2;
					if ( flat( x2, z2, 1 ) < 0.5 ) lanterns.push( x2, heightAt( x2, z2 ), z2, s2, rot + 0.3 );

				}

			}

		}
		{

			const NB = Math.ceil( ( 2 * half - 60 ) / 36 ), [ ja, jb ] = rows( - half + 30, 36, half - 30 );
			for ( let j = ja; j < jb; j ++ ) for ( let i = 0; i < NB; i ++ ) {

				const gx = - half + 30 + i * 36, gz = - half + 30 + j * 36, br = cr.at( 733, i, j );
				const x = gx + ( br() - 0.5 ) * 30, z = gz + ( br() - 0.5 ) * 30;
				if ( heightAt( x, z ) > SEA - 0.4 || ! kept( x, z, 10 ) ) continue;
				let best = null;
				for ( let k = 0; k < 8; k ++ ) {

					const a = k / 8 * Math.PI, dx = Math.cos( a ), dz = Math.sin( a );
					const bank = ( sg ) => { for ( let t = 0.5; t < 55; t += 0.5 ) { const h = heightAt( x + dx * t * sg, z + dz * t * sg ); if ( h > SEA + 0.35 ) return [ t, h ]; } return null; };
					const b1 = bank( 1 ), b2 = bank( - 1 );
					if ( ! b1 || ! b2 ) continue;
					const span = b1[ 0 ] + b2[ 0 ];
					if ( span < 6 || span > 90 || Math.abs( b1[ 1 ] - b2[ 1 ] ) > 3 ) continue;
					// a neck, not a shoreline or an inlet's tip: water on both sides across the crossing, land on past both banks
					const px = - dz, pz = dx, w = Math.max( 14, span * 0.6 );
					if ( heightAt( x + px * w, z + pz * w ) > SEA - 0.2 || heightAt( x - px * w, z - pz * w ) > SEA - 0.2 ) continue;
					if ( heightAt( x + dx * ( b1[ 0 ] + 8 ), z + dz * ( b1[ 0 ] + 8 ) ) < SEA + 0.3 || heightAt( x - dx * ( b2[ 0 ] + 8 ), z - dz * ( b2[ 0 ] + 8 ) ) < SEA + 0.3 ) continue;
					if ( ! best || span < best.span ) best = { span, a, mid: ( b1[ 0 ] - b2[ 0 ] ) / 2, y: Math.min( b1[ 1 ], b2[ 1 ] ) };

				}
				if ( best ) bridges.push( [ x, z, best.a, best.span, best.mid, best.y ] );

			}

		}

	}

	// ---- the coarser whole-world grid's rows in the band (its vertices are the fine grid's, every mid / cell)
	const step = Math.round( mid / cell ), NM = G.N / step, MV = NM + 1;
	const [ ma, mb ] = rows( - half, mid, half + mid / 2 );
	const mh = new Float32Array( ( mb - ma ) * MV ), mrgba = new Uint8Array( ( mb - ma ) * MV * 4 ), mbio = new Uint8Array( ( mb - ma ) * MV * 4 );
	for ( let j = ma; j < mb; j ++ ) for ( let i = 0; i < MV; i ++ ) {

		const v = G.vertex( i * step, j * step ), o = ( j - ma ) * MV + i;
		mh[ o ] = v.d.h[ v.o ];
		for ( let c = 0; c < 4; c ++ ) { mrgba[ o * 4 + c ] = v.d.rgba[ v.o * 4 + c ]; mbio[ o * 4 + c ] = v.d.bio[ v.o * 4 + c ]; }

	}

	return {
		plants: Float32Array.from( plants ), rocks: Float32Array.from( rocks ), lanterns: Float32Array.from( lanterns ), bridges,
		mid: { j0: ma, rows: mb - ma, h: mh, rgba: mrgba, bio: mbio }
	};

}
