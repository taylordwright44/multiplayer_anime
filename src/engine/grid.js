// The walkable world's grid (heights, ground colours, biome weights at every `cell` m), in 64-cell tiles made when
// asked for and kept while used — not one whole-world grid: its memory doesn't grow with the world. The same code
// runs on the page and in the generation workers (gen-worker.js), so a value is the same wherever it was worked out.
//
//   gridBlock( T, x0, z0, spacing, cols, rows )   → { h, rgba, bio } of a block of vertices (slopes from their
//                                                  neighbours, one vertex out: the colours and biomes depend on them)
//   const G = createGridCache( T, { half, cell } )
//   G.heightAt( x, z )   the ground as the terrain's tiles triangulate it (inside the walkable world)
//   G.bioAt( x, z, c )   biome weight c (0 dry, 1 tree, 2 grass, 3 rocky) at the nearest vertex, 0 … 1
//   G.vertex( i, j )     { h, rgba offset, bio offset, tile } of vertex ( i, j ) (i, j: 0 … N)
//   G.put( ti, tj, d ), G.has( ti, tj ), G.missing( ti, tj ) — a tile from a worker; whether it's here
//
// A tile missing when a value is asked for is worked out on the spot (~12 ms on the page): the page asks the workers
// for those near the camera and the players ahead of time (world.js), so that's rare.

export const GT = 64; // cells per tile

export function gridBlock( T, x0, z0, spacing, cols, rows ) {

	// heights with a one-vertex border (slopes by central differences)
	const W = cols + 2, Hh = new Float32Array( W * ( rows + 2 ) );
	const F = new Array( rows * cols );
	for ( let j = - 1; j <= rows; j ++ ) for ( let i = - 1; i <= cols; i ++ ) {

		const x = x0 + i * spacing, z = z0 + j * spacing;
		const f = T.fields( x, z );
		Hh[ ( j + 1 ) * W + i + 1 ] = T.height( x, z, f );
		if ( j >= 0 && j < rows && i >= 0 && i < cols ) F[ j * cols + i ] = f;

	}

	const h = new Float32Array( rows * cols ), rgba = new Uint8Array( rows * cols * 4 ), bio = new Uint8Array( rows * cols * 4 );
	for ( let j = 0; j < rows; j ++ ) for ( let i = 0; i < cols; i ++ ) {

		const k = ( j + 1 ) * W + i + 1;
		const y = Hh[ k ];
		const gx = ( Hh[ k + 1 ] - Hh[ k - 1 ] ) / ( 2 * spacing ), gz = ( Hh[ k + W ] - Hh[ k - W ] ) / ( 2 * spacing );
		const o = j * cols + i;
		h[ o ] = y;
		const b = T.biome( x0 + i * spacing, z0 + j * spacing, y, Math.hypot( gx, gz ), F[ o ] );
		for ( let c = 0; c < 3; c ++ ) rgba[ o * 4 + c ] = Math.max( 0, Math.min( 255, Math.round( b.c[ c ] * 255 ) ) );
		rgba[ o * 4 + 3 ] = Math.round( 127.5 * ( 1 + b.sand - b.rock ) ); // (detail textures: > ½ sand, < ½ rock)
		bio[ o * 4 ] = Math.round( b.dry * 255 ); bio[ o * 4 + 1 ] = Math.round( b.tree * 255 );
		bio[ o * 4 + 2 ] = Math.round( b.grass * 255 ); bio[ o * 4 + 3 ] = Math.round( b.rocky * 255 );

	}

	return { h, rgba, bio };

}

export function createGridCache( T, { half, cell, max = 900 } ) {

	const N = Math.round( 2 * half / cell ), TI = N / GT, TV = GT + 1; // (a tile's vertices a side: its edges shared)
	const tiles = new Map(); // ti * TI + tj → { h, rgba, bio } (Map order: the least recently used first)
	const stats = { made: 0, put: 0, dropped: 0, get cached() { return tiles.size; } };
	const keyOf = ( ti, tj ) => tj * TI + ti;
	const make = ( ti, tj ) => { stats.made ++; return gridBlock( T, - half + ti * GT * cell, - half + tj * GT * cell, cell, TV, TV ); };
	const keep = ( k, d ) => {

		tiles.set( k, d );
		if ( tiles.size > max ) for ( const old of tiles.keys() ) { tiles.delete( old ); stats.dropped ++; if ( tiles.size <= max ) break; }

	};
	let lastK = - 1, lastD = null;
	const tile = ( ti, tj ) => {

		const k = keyOf( ti, tj );
		if ( k === lastK ) return lastD;
		let d = tiles.get( k );
		if ( d ) { tiles.delete( k ); tiles.set( k, d ); } else keep( k, d = make( ti, tj ) );
		lastK = k; lastD = d;
		return d;

	};
	// vertex ( i, j ): its tile and its place in it (a vertex on a tile's edge: the tile before, unless it's the last)
	const at = { d: null, o: 0 };
	const vertex = ( i, j ) => {

		const ti = Math.min( TI - 1, Math.floor( i / GT ) ), tj = Math.min( TI - 1, Math.floor( j / GT ) );
		at.d = tile( ti, tj ); at.o = ( j - tj * GT ) * TV + i - ti * GT;
		return at;

	};
	const H = ( i, j ) => { const v = vertex( i, j ); return v.d.h[ v.o ]; };
	const heightAt = ( x, z ) => {

		const fx = ( x + half ) / cell, fz = ( z + half ) / cell;
		const i = Math.max( 0, Math.min( N - 1, Math.floor( fx ) ) ), j = Math.max( 0, Math.min( N - 1, Math.floor( fz ) ) ), u = fx - i, w = fz - j;
		const h00 = H( i, j ), h10 = H( i + 1, j ), h01 = H( i, j + 1 ), h11 = H( i + 1, j + 1 );
		return w >= u ? h00 + ( h11 - h01 ) * u + ( h01 - h00 ) * w : h00 + ( h10 - h00 ) * u + ( h11 - h10 ) * w;

	};
	const bioAt = ( x, z, c ) => {

		const i = Math.round( ( x + half ) / cell ), j = Math.round( ( z + half ) / cell );
		if ( i < 0 || j < 0 || i > N || j > N ) return 0;
		const v = vertex( i, j );
		return v.d.bio[ v.o * 4 + c ] / 255;

	};
	return {
		N, TI, TV, heightAt, bioAt, vertex, tile, stats,
		put: ( ti, tj, d ) => { const k = keyOf( ti, tj ); if ( ! tiles.has( k ) ) { keep( k, d ); stats.put ++; } },
		has: ( ti, tj ) => tiles.has( keyOf( ti, tj ) ),
		clear: () => { tiles.clear(); lastK = - 1; lastD = null; }
	};

}
