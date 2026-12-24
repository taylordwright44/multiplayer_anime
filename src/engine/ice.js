// Frozen lakes: in the cold country (terrain-gen.js) the small lakes lie under ice, whole or not at all. Not the
// rivers (nor a river's mouth in a lake's shore), nor the sea and its bays, nor a lake bigger than MOST. No three.js.
//
//   const ice = createIce( { T, half, wet } )    T: createTerrain's; wet( x, z ): a cheap height, to find water by
//   ice.at( x, z )   → is there ice there (a sheet at the sea's level: under the bank round it too, so ask the height first)
//   ice.mask, ice.N, ice.D: the same as a texture's data (N × N bytes, D m a texel from −half; > ½: ice)
//   ice.lakes: [ { x, z, area (m²) } ]

import { SEA } from './terrain-gen.js';

const STEP = 16, MOST = 250000, LEAST = 4 * STEP * STEP; // (m: the search's grid; m²)
const EDGE = 0.35; // m: water, and land up to this, the sheet spreads through

export function createIce( { T, half, wet = T.height } ) {

	const C = Math.round( 2 * half / STEP ), kind = new Uint8Array( C * C ); // 1: a lake's water in the cold; 2: other water
	const at = ( i ) => - half + ( i + 0.5 ) * STEP;
	for ( let j = 0; j < C; j ++ ) for ( let i = 0; i < C; i ++ ) {

		const x = at( i ), z = at( j );
		if ( wet( x, z ) >= SEA ) continue;
		if ( T.seawardAt( x, z ) > - 150 ) kind[ j * C + i ] = 2;
		else if ( T.still( x, z ) < SEA ) kind[ j * C + i ] = 1; // (without the rivers: theirs isn't a lake's)

	}
	const D = Math.max( 4, half / 1024 ), N = Math.round( 2 * half / D ), mask = new Uint8Array( N * N ), lakes = [];
	const seen = new Uint8Array( C * C );
	for ( let s = 0; s < C * C; s ++ ) {

		if ( kind[ s ] !== 1 || seen[ s ] ) continue;
		const cells = [ s ];
		seen[ s ] = 1;
		let sea = false, cold = 0, sx = 0, sz = 0;
		for ( let c = 0; c < cells.length; c ++ ) {

			const i = cells[ c ] % C, j = Math.floor( cells[ c ] / C );
			sx += at( i ); sz += at( j ); cold += T.cold( at( i ), at( j ) );
			for ( let b = - 1; b <= 1; b ++ ) for ( let a = - 1; a <= 1; a ++ ) {

				const x = i + a, z = j + b, k = z * C + x;
				if ( x < 0 || z < 0 || x >= C || z >= C ) continue;
				if ( kind[ k ] === 2 ) sea = true;
				if ( kind[ k ] === 1 && ! seen[ k ] ) { seen[ k ] = 1; cells.push( k ); }

			}

		}
		const n = cells.length, area = n * STEP * STEP;
		if ( sea || area > MOST || area < LEAST || cold / n < 0.42 ) continue;
		lakes.push( { x: sx / n, z: sz / n, area } );
		// its sheet, in texels: from its cells' middles out through the water joined to them (not over a strip of land into
		// the lake next door), and on under the banks, which hide it (so no open water shows along a steep one)
		const h = new Map(), sheet = new Set(), rim = new Set(), todo = [];
		const land = ( k ) => { let y = h.get( k ); if ( y === undefined ) h.set( k, y = T.still( - half + ( k % N + 0.5 ) * D, - half + ( Math.floor( k / N ) + 0.5 ) * D ) - SEA ); return y; };
		const spread = ( k ) => { if ( ! sheet.has( k ) && land( k ) < EDGE ) { sheet.add( k ); todo.push( k ); } };
		for ( const c of cells ) spread( Math.floor( ( Math.floor( c / C ) + 0.5 ) * STEP / D ) * N + Math.floor( ( c % C + 0.5 ) * STEP / D ) );
		while ( todo.length ) { const k = todo.pop(); spread( k - 1 ); spread( k + 1 ); spread( k - N ); spread( k + N ); }
		for ( const k of sheet ) for ( let b = - 2; b <= 2; b ++ ) for ( let a = - 2; a <= 2; a ++ ) rim.add( k + b * N + a );
		for ( const k of rim ) if ( sheet.has( k ) || land( k ) >= EDGE ) mask[ k ] = 255;
		if ( sheet.size * D * D > 2 * MOST ) { for ( const k of rim ) mask[ k ] = 0; lakes.pop(); } // (joined to something bigger by a strait the search stepped over)

	}
	// (as the texture is read: bilinear)
	const value = ( x, z ) => {

		const fx = Math.min( N - 1.001, Math.max( 0, ( x + half ) / D - 0.5 ) ), fz = Math.min( N - 1.001, Math.max( 0, ( z + half ) / D - 0.5 ) );
		const i = Math.floor( fx ), j = Math.floor( fz ), u = fx - i, w = fz - j, k = j * N + i;
		return ( mask[ k ] * ( 1 - u ) + mask[ k + 1 ] * u ) * ( 1 - w ) + ( mask[ k + N ] * ( 1 - u ) + mask[ k + N + 1 ] * u ) * w;

	};
	return { at: ( x, z ) => lakes.length > 0 && value( x, z ) > 127.5, lakes, mask, N, D };

}
