// Ground pathfinding for creatures (npcs.js): A* over a 1 m grid of the terrain, built lazily.
//
//   const pf = createPathfinder( { heightAt, colliders, sea, maxSlope, clearance } )
//   pf.walkable( x, z )                 can a creature stand here (dry, not too steep, not in a trunk or rock)
//   pf.clear( x0, z0, x1, z1 )          a straight walk between the two, every cell on the way walkable
//   pf.find( x0, z0, x1, z1, budget )   [ x0, z0, x1, z1, … ] (corner points, smoothed), or null: no way at all;
//                                       when the goal can't be reached in budget expansions, the way to the nearest
//                                       place to it that was found
//
// Speed: what's walkable is worked out per 16 × 16 m chunk the first time a search touches it (heights, slope, the
// trunks and rocks from a bucket grid) and kept (a few hundred chunks; the oldest dropped). The search runs over flat
// typed arrays in a window around the start (no objects per node), a binary heap, octile distance, no corner cutting,
// a cap on expansions; the corners are then pulled tight (a straight walk wherever one is clear). Callers try clear()
// first: in the open, most chases need no search at all.

const CHUNK = 16, WIN = 96; // (m: a chunk; the search window's side, around the start)
const SQ2 = Math.SQRT2;

export function createPathfinder( { heightAt, colliders = [], sea = 0, maxSlope = 0.75, clearance = 0.45, maxChunks = 600 } ) {

	// the trunks and rocks, bucketed (8 m)
	const B = 8, buckets = new Map();
	for ( const c of colliders ) {

		const r = c[ 2 ] + clearance;
		for ( let bx = Math.floor( ( c[ 0 ] - r ) / B ); bx <= Math.floor( ( c[ 0 ] + r ) / B ); bx ++ )
			for ( let bz = Math.floor( ( c[ 1 ] - r ) / B ); bz <= Math.floor( ( c[ 1 ] + r ) / B ); bz ++ ) {

				const k = bx * 73856093 ^ bz * 19349663;
				let l = buckets.get( k );
				if ( ! l ) buckets.set( k, l = [] );
				l.push( c );

			}

	}
	const blockedByThing = ( x, z ) => {

		const l = buckets.get( Math.floor( x / B ) * 73856093 ^ Math.floor( z / B ) * 19349663 );
		if ( l ) for ( const c of l ) { const r = c[ 2 ] + clearance; if ( ( c[ 0 ] - x ) ** 2 + ( c[ 1 ] - z ) ** 2 < r * r ) return true; }
		return false;

	};

	// chunks: 1 = walkable, 0 = not; Map keeps insertion order (the oldest dropped first)
	const chunks = new Map();
	const chunk = ( cx, cz ) => {

		const key = cx * 100003 + cz;
		let c = chunks.get( key );
		if ( c ) return c;
		c = new Uint8Array( CHUNK * CHUNK );
		const x0 = cx * CHUNK, z0 = cz * CHUNK;
		// heights on the cell corners (17 × 17), once
		const H = new Float32Array( ( CHUNK + 1 ) ** 2 );
		for ( let j = 0; j <= CHUNK; j ++ ) for ( let i = 0; i <= CHUNK; i ++ ) H[ j * ( CHUNK + 1 ) + i ] = heightAt( x0 + i, z0 + j );
		for ( let j = 0; j < CHUNK; j ++ ) for ( let i = 0; i < CHUNK; i ++ ) {

			const k = j * ( CHUNK + 1 ) + i, h00 = H[ k ], h10 = H[ k + 1 ], h01 = H[ k + CHUNK + 1 ], h11 = H[ k + CHUNK + 2 ];
			const gx = ( h10 + h11 - h00 - h01 ) / 2, gz = ( h01 + h11 - h00 - h10 ) / 2;
			const dry = Math.min( h00, h10, h01, h11 ) > sea + 0.15;
			c[ j * CHUNK + i ] = dry && Math.hypot( gx, gz ) < maxSlope && ! blockedByThing( x0 + i + 0.5, z0 + j + 0.5 ) ? 1 : 0;

		}

		chunks.set( key, c );
		if ( chunks.size > maxChunks ) chunks.delete( chunks.keys().next().value );
		return c;

	};
	// a cell (integer metres: the cell [i, i+1) × [j, j+1))
	const cell = ( i, j ) => {

		const cx = Math.floor( i / CHUNK ), cz = Math.floor( j / CHUNK );
		return chunk( cx, cz )[ ( j - cz * CHUNK ) * CHUNK + ( i - cx * CHUNK ) ];

	};
	const walkable = ( x, z ) => cell( Math.floor( x ), Math.floor( z ) ) === 1;

	// a straight walk: the cells the line passes through (a grid walk, Amanatides & Woo), all walkable
	const clear = ( x0, z0, x1, z1 ) => {

		let i = Math.floor( x0 ), j = Math.floor( z0 );
		const ie = Math.floor( x1 ), je = Math.floor( z1 ), dx = x1 - x0, dz = z1 - z0;
		const si = Math.sign( dx ), sj = Math.sign( dz );
		const tdx = si ? Math.abs( 1 / dx ) : Infinity, tdz = sj ? Math.abs( 1 / dz ) : Infinity;
		let tx = si ? ( si > 0 ? i + 1 - x0 : x0 - i ) * tdx : Infinity, tz = sj ? ( sj > 0 ? j + 1 - z0 : z0 - j ) * tdz : Infinity;
		for ( let n = 0; n < 400; n ++ ) {

			if ( cell( i, j ) !== 1 ) return false;
			if ( i === ie && j === je ) return true;
			if ( tx < tz ) { tx += tdx; i += si; } else { tz += tdz; j += sj; }

		}
		return false;

	};

	// the search's arrays, reused: the window's cells
	const N = WIN * WIN;
	const g = new Float32Array( N ), from = new Int32Array( N ), stamp = new Uint32Array( N ), closed = new Uint32Array( N );
	const heap = new Int32Array( N ), hf = new Float32Array( N );
	let gen = 0;
	const DI = [ 1, - 1, 0, 0, 1, 1, - 1, - 1 ], DJ = [ 0, 0, 1, - 1, 1, - 1, 1, - 1 ];

	const find = ( x0, z0, x1, z1, budget = 1500 ) => {

		const si = Math.floor( x0 ), sj = Math.floor( z0 );
		let gi = Math.floor( x1 ), gj = Math.floor( z1 );
		const oi = si - WIN / 2, oj = sj - WIN / 2; // (the window's corner)
		// (a goal outside the window: aimed at its edge, the way to it)
		gi = Math.min( Math.max( gi, oi + 1 ), oi + WIN - 2 ); gj = Math.min( Math.max( gj, oj + 1 ), oj + WIN - 2 );
		if ( cell( si, sj ) !== 1 ) return null;
		if ( ++ gen === 0xffffffff ) { gen = 1; stamp.fill( 0 ); closed.fill( 0 ); }
		const h = ( i, j ) => { const a = Math.abs( i - gi ), b = Math.abs( j - gj ); return a + b + ( SQ2 - 2 ) * Math.min( a, b ); };
		let n = 0;
		const push = ( k, f ) => {

			let p = n ++;
			while ( p > 0 ) { const q = ( p - 1 ) >> 1; if ( hf[ q ] <= f ) break; heap[ p ] = heap[ q ]; hf[ p ] = hf[ q ]; p = q; }
			heap[ p ] = k; hf[ p ] = f;

		};
		const pop = () => {

			const top = heap[ 0 ], lk = heap[ -- n ], lf = hf[ n ];
			let p = 0;
			for ( ;; ) {

				let c = 2 * p + 1;
				if ( c >= n ) break;
				if ( c + 1 < n && hf[ c + 1 ] < hf[ c ] ) c ++;
				if ( hf[ c ] >= lf ) break;
				heap[ p ] = heap[ c ]; hf[ p ] = hf[ c ]; p = c;

			}
			heap[ p ] = lk; hf[ p ] = lf;
			return top;

		};
		const start = ( sj - oj ) * WIN + ( si - oi ), goal = ( gj - oj ) * WIN + ( gi - oi );
		g[ start ] = 0; from[ start ] = - 1; stamp[ start ] = gen;
		push( start, h( si, sj ) );
		let best = start, bestH = h( si, sj ), found = false;
		while ( n && budget -- > 0 ) {

			const k = pop();
			if ( closed[ k ] === gen ) continue;
			closed[ k ] = gen;
			if ( k === goal ) { found = true; best = k; break; }
			const li = k % WIN, lj = ( k - li ) / WIN, ci = li + oi, cj = lj + oj;
			const hk = h( ci, cj );
			if ( hk < bestH ) { bestH = hk; best = k; }
			for ( let d = 0; d < 8; d ++ ) {

				const ni = li + DI[ d ], nj = lj + DJ[ d ];
				if ( ni < 0 || nj < 0 || ni >= WIN || nj >= WIN ) continue;
				const nk = nj * WIN + ni;
				if ( closed[ nk ] === gen || cell( ni + oi, nj + oj ) !== 1 ) continue;
				// (diagonals: both sides open — no cutting a trunk's corner)
				if ( d >= 4 && ( cell( ci + DI[ d ], cj ) !== 1 || cell( ci, cj + DJ[ d ] ) !== 1 ) ) continue;
				const ng = g[ k ] + ( d >= 4 ? SQ2 : 1 );
				if ( stamp[ nk ] === gen && ng >= g[ nk ] ) continue;
				stamp[ nk ] = gen; g[ nk ] = ng; from[ nk ] = k;
				push( nk, ng + h( ni + oi, nj + oj ) );

			}

		}

		// the cells back from the end, then pulled tight: from each corner, the furthest one a straight walk reaches
		const cells = [];
		for ( let k = best; k !== - 1; k = from[ k ] ) cells.push( k );
		cells.reverse();
		const pts = [ x0, z0 ];
		const cx = ( k ) => ( k % WIN ) + oi + 0.5, cz = ( k ) => Math.floor( k / WIN ) + oj + 0.5;
		let at = 0, px = x0, pz = z0;
		while ( at < cells.length - 1 ) {

			let next = at + 1;
			for ( let t = cells.length - 1; t > at + 1; t -- ) if ( clear( px, pz, cx( cells[ t ] ), cz( cells[ t ] ) ) ) { next = t; break; }
			px = cx( cells[ next ] ); pz = cz( cells[ next ] );
			pts.push( px, pz );
			at = next;

		}
		// (reached: the exact goal, if a straight walk gets there from the last corner)
		if ( found && clear( px, pz, x1, z1 ) ) { if ( pts.length > 2 ) { pts[ pts.length - 2 ] = x1; pts[ pts.length - 1 ] = z1; } else pts.push( x1, z1 ); }
		pts.reached = found;
		return pts;

	};

	return { walkable, clear, find, get chunks() { return chunks.size; } };

}
